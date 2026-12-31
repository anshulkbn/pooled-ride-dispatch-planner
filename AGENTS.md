<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- The dispatch engine (RTV graph, solvers, rolling replay) lives in `src/lib/dispatch/` as pure TypeScript with no DOM or React imports, so it runs in both the web worker and vitest. Why: it is a port of the original Python package and must stay testable.
- Solves run client-side in `src/lib/dispatch/worker.ts` via `useDispatchRunner`; never call the solver on the main thread or on the server. Why: the exact solver is HiGHS WebAssembly (4 MB) and long runs must not block the UI or the Worker runtime.
- TLC results are read-only saved JSON in `src/data/`, typed through `src/lib/tlc-data.ts`. Why: the raw TLC Parquet files and the Python loaders are not part of this app.
- AI text comes from server functions in `src/lib/*.functions.ts` that call `@lovable.dev/ai-gateway` from a sibling `*.server.ts`, and their input is a zod schema of bounded numbers and enums built from a finished run (`src/lib/explain.ts`), never free text. Why: the app has no sign-in, so the endpoint must not work as a general AI prompt.
- Solver performance figures quoted in `README.md` or shown on `/benchmark` come from `runBenchmark` in `src/lib/dispatch/benchmark.ts` (`bun run benchmark`), never typed by hand. Why: the numbers must be reproducible from a seed.
- Pooled routes in `src/lib/dispatch/graph.ts` pick up every rider before the first drop-off, and pools of three or four are grown only from feasible smaller pools per vehicle. Why: that sub-pool rule is exact only under this route shape; allowing interleaved pickups and drop-offs needs a different enumeration, and the exhaustive-search test must stay green.
