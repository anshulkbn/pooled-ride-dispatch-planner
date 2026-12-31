/** Prints the exact-vs-greedy benchmark as a Markdown table: `bun run benchmark`. */
import loadHighs from "highs";

import { DEFAULT_BENCHMARK, runBenchmark } from "../src/lib/dispatch/benchmark";
import type { MipEngine } from "../src/lib/dispatch/solver";

const engine = (await loadHighs()) as unknown as MipEngine;
const { params, rows } = runBenchmark(DEFAULT_BENCHMARK, engine);
const pct = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`;

console.log(
  `Single dispatch window, ${params.instances} seeded instances per row, ` +
    `${params.maxWaitS} s maximum wait, ${params.maxDetourRatio}x detour ratio, pools of up to ${params.maxPoolSize} requests.\n`,
);
console.log(
  "| Requests | Vehicles | Exact served | Greedy served | Pairs-only served | Trips of 3–4 | Exact serves more | Exact cheaper | Tie | Greedy cost overrun | Feasible edges | Wait-pruned | Graph p50 | Exact p50 / p95 | Greedy p50 |",
);
console.log("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const r of rows) {
  const offered = r.requests * r.instances;
  console.log(
    `| ${r.requests} | ${r.vehicles} | ${pct(r.exactServed / offered)} | ${pct(r.greedyServed / offered)} | ${pct(r.pairOnlyServed / offered)} | ${r.largePoolTrips} | ` +
      `${r.exactServedMore}/${r.instances} | ${r.exactCheaper}/${r.instances} | ${r.ties}/${r.instances} | ` +
      `${r.meanCostGapAtEqualService === null ? "n/a" : pct(r.meanCostGapAtEqualService, 2)} | ` +
      `${Math.round(r.meanCandidates)} | ${pct(r.waitPrunedShare)} | ${r.graphMsP50.toFixed(1)} ms | ` +
      `${r.exactMsP50.toFixed(1)} / ${r.exactMsP95.toFixed(1)} ms | ${r.greedyMsP50.toFixed(2)} ms |`,
  );
}
console.log(`\nProven optimal: ${rows.reduce((s, r) => s + r.provenOptimal, 0)} of ${rows.length * params.instances} instances.`);
