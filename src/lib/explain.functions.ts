import { createServerFn } from "@tanstack/react-start";

import { explainInputSchema } from "./explain";
import { explainFacts } from "./explain.server";

/** Public: takes only bounded run figures (see explainInputSchema), never free text. */
export const explainDispatch = createServerFn({ method: "POST" })
  .inputValidator((data) => explainInputSchema.parse(data))
  .handler(async ({ data }) => explainFacts(data));
