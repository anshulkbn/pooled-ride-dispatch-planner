import { GatewayError, streamResponse } from "@lovable.dev/ai-gateway";
import { z } from "zod";

import type { ExplainInput, ExplainResult } from "./explain";

const INSTRUCTIONS = `You explain results from a ride-pooling dispatch optimizer to an operations analyst.

How the optimizer works:
- It builds a request-trip-vehicle graph. A trip option is one request alone or a pool of two, three or four requests that ride together (everyone is picked up before the first drop-off, up to the largest pool allowed and the seats in the vehicle); a vehicle-trip edge exists only if the vehicle can reach every pickup within the maximum wait and each rider's detour stays within the detour limit.
- The exact solver first maximizes served requests, then minimizes generalized cost (deadhead, waiting and detour). The greedy heuristic picks the cheapest edges one at a time and proves nothing.
- In a rolling replay each dispatch window is solved on its own, chosen routes are committed, vehicles become free at their last drop-off, and requests expire once their wait limit passes.
- A fleet sweep replays the same requests with different vehicle counts.
- Demand is synthetic or sampled from NYC taxi records, travel times are approximate, and fleet counts are scenarios rather than real fleets.

Rules:
- Use only the numbers in the data you are given. Never invent a figure, and quote the figures you rely on.
- Say why the outcome looks the way it does: what limited service, why pooling was or was not chosen, what the solver status means.
- For kind "replay" with two runs, compare the solvers and note that their vehicle paths diverge, so a cost difference is not an optimality gap.
- For kind "fleet", describe the trade-off: service gained per added vehicles, where returns diminish, and what it costs in wait, cost units and solve time.
- Name settings and measures in plain words ("maximum wait", "solver time"), never by their field names, and give units as "seconds" or "milliseconds".
- A null value means the measure does not apply or was not recorded: leave it out and do not remark on missing data.
- Plain sentences for a reader who knows operations but not optimization jargon. No markdown, no lists inside a string.
- headline: at most 14 words. points: 3 or 4 items of one or two sentences. takeaway: one sentence naming the setting to change next and why.`;

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" },
    points: { type: "array", items: { type: "string" } },
    takeaway: { type: "string" },
  },
  required: ["headline", "points", "takeaway"],
  additionalProperties: false,
} as const;

const explanationSchema = z.object({
  headline: z.string().min(1),
  points: z.array(z.string().min(1)).min(1).max(6),
  takeaway: z.string().min(1),
});

function userMessage(error: GatewayError): string {
  if (error.code === "payment_required") {
    return "AI explanations are paused because the workspace is out of AI credits.";
  }
  if (error.code === "rate_limited") {
    return "Too many AI requests right now. Wait a moment and try again.";
  }
  return "The AI explanation could not be generated. Try again.";
}

export async function explainFacts(facts: ExplainInput): Promise<ExplainResult> {
  try {
    const stream = await streamResponse({
      model: "openai/gpt-6-astra",
      instructions: INSTRUCTIONS,
      input: [{ role: "user", content: `Explain this result.\n${JSON.stringify(facts)}` }],
      reasoning: { effort: "low" },
      text: {
        format: {
          type: "json_schema",
          name: "dispatch_explanation",
          schema: OUTPUT_SCHEMA,
          strict: true,
        },
      },
    });
    let text = "";
    let completed = false;
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") text += event.delta;
      else if (event.type === "response.completed") completed = true;
    }
    if (!completed) {
      console.error("AI explanation ended before completion");
      return { ok: false, error: "The AI explanation was cut short. Try again." };
    }
    const parsed = explanationSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      console.error("AI explanation had an unexpected shape");
      return { ok: false, error: "The AI explanation could not be read. Try again." };
    }
    return { ok: true, explanation: parsed.data };
  } catch (error) {
    if (error instanceof GatewayError) {
      console.error("AI explanation failed", JSON.stringify(error.toJSON()));
      return { ok: false, error: userMessage(error) };
    }
    console.error("AI explanation failed", error);
    return { ok: false, error: "The AI explanation could not be generated. Try again." };
  }
}
