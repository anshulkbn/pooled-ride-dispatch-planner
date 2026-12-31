import { createFileRoute } from "@tanstack/react-router";
import { Play, Square } from "lucide-react";
import { useEffect, useState } from "react";

import { TrendChart } from "@/components/dispatch/charts";
import {
  EmptyState,
  ErrorNote,
  fmt,
  PageHeader,
  Panel,
  PoolSizeField,
  RunProgress,
  SliderField,
  Stat,
} from "@/components/dispatch/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDispatchRunner } from "@/hooks/use-dispatch-runner";
import {
  DEFAULT_BENCHMARK,
  type BenchmarkParams,
  type BenchmarkResult,
} from "@/lib/dispatch/benchmark";

const DESCRIPTION =
  "Exact integer-programming dispatch against a greedy heuristic on identical ride-pooling instances: riders served, cost, runtime and pruning as demand grows.";

export const Route = createFileRoute("/benchmark")({
  head: () => ({
    meta: [
      { title: "Solver benchmark — Ride-Pooling Dispatch Optimizer" },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: "Solver benchmark — Ride-Pooling Dispatch Optimizer" },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: BenchmarkPage,
});

function Num({ children }: { children: React.ReactNode }) {
  return <TableCell className="num text-right">{children}</TableCell>;
}

function BenchmarkPage() {
  const [params, setParams] = useState<BenchmarkParams>(DEFAULT_BENCHMARK);
  const runner = useDispatchRunner<BenchmarkResult>();
  const { run, result } = runner;
  const running = runner.status === "running";
  const set = <K extends keyof BenchmarkParams>(key: K, value: BenchmarkParams[K]) =>
    setParams((prev) => ({ ...prev, [key]: value }));

  useEffect(() => {
    run({ kind: "benchmark", params: DEFAULT_BENCHMARK });
  }, [run]);

  const rows = result?.rows ?? [];
  const sum = (pick: (row: (typeof rows)[number]) => number) =>
    rows.reduce((total, row) => total + pick(row), 0);
  const instances = sum((r) => r.instances);
  const offered = sum((r) => r.requests * r.instances);
  const gaps = rows.flatMap((r) =>
    r.meanCostGapAtEqualService === null ? [] : [r.meanCostGapAtEqualService],
  );
  const meanGap = gaps.length > 0 ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;

  return (
    <>
      <PageHeader title="Exact solver vs greedy heuristic">
        Both solvers receive the same shareability graph for one dispatch window, so the exact
        answer can never be worse: it serves at least as many riders, and among those plans it
        costs the least. Every gap below is what optimization adds over the heuristic. Demand
        is synthetic and dense, with relaxed limits, so that shared rides exist.
      </PageHeader>

      <div className="grid gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <Panel title="Benchmark" className="h-fit lg:sticky lg:top-20">
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              run({ kind: "benchmark", params });
            }}
          >
            <SliderField id="b-instances" label="Instances per size" value={params.instances} min={4} max={20} step={2} onChange={(v) => set("instances", v)} />
            <SliderField id="b-wait" label="Maximum wait" value={params.maxWaitS} min={120} max={600} step={60} format={(v) => `${v} s`} onChange={(v) => set("maxWaitS", v)} />
            <SliderField id="b-detour" label="Maximum detour ratio" value={params.maxDetourRatio} min={1.1} max={1.6} step={0.1} format={(v) => v.toFixed(1)} onChange={(v) => set("maxDetourRatio", Math.round(v * 10) / 10)} />
            <PoolSizeField id="b-pool" value={params.maxPoolSize} onChange={(v) => set("maxPoolSize", v)} />
            <div className="space-y-2">
              <Label htmlFor="b-seed">First seed</Label>
              <Input
                id="b-seed"
                type="number"
                min={0}
                step={1}
                className="num"
                value={params.seed}
                onChange={(event) => {
                  const next = Math.floor(Number(event.target.value));
                  set("seed", Number.isFinite(next) && next >= 0 ? next : 0);
                }}
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" className="flex-1" disabled={running}>
                <Play className="size-4" aria-hidden="true" />
                Run benchmark
              </Button>
              {running ? (
                <Button type="button" variant="outline" onClick={runner.cancel}>
                  <Square className="size-3.5" aria-hidden="true" />
                  Stop
                </Button>
              ) : null}
            </div>
            <RunProgress progress={runner.progress} />
            <ErrorNote message={runner.error} />
            <p className="text-xs leading-relaxed text-muted-foreground">
              Sizes are fixed at 20, 40, 60 and 80 requests with 3 vehicles per 10 requests.
              Instances use consecutive seeds, so a run can be repeated exactly.
            </p>
          </form>
        </Panel>

        <div className="min-w-0 space-y-5" aria-busy={running}>
          {rows.length === 0 ? (
            <EmptyState>{running ? "Solving instances…" : "Run the benchmark to see results."}</EmptyState>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
                <Stat label="Instances solved" value={instances} hint={`${sum((r) => r.provenOptimal)} proven optimal`} />
                <Stat label="Exact served more" value={`${sum((r) => r.exactServedMore)} / ${instances}`} tone="primary" hint="more riders than greedy" />
                <Stat label="Exact cheaper" value={`${sum((r) => r.exactCheaper)} / ${instances}`} tone="pool" hint="same riders, lower cost" />
                <Stat label="Greedy cost overrun" value={fmt.pct(meanGap, 2)} hint="at equal riders served" />
                <Stat label="Extra riders served" value={sum((r) => r.exactServed - r.greedyServed)} hint={`over greedy, of ${fmt.int(offered)} requests`} />
                <Stat label="Riders added by larger pools" value={sum((r) => r.exactServed - r.pairOnlyServed)} tone="pool" hint={`over pairs only · ${sum((r) => r.largePoolTrips)} trips with 3–4 requests`} />
              </div>

              <Panel title="Results by problem size">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {[
                          "Requests",
                          "Vehicles",
                          "Exact served",
                          "Greedy served",
                          "Pairs-only served",
                          "Trips of 3–4",
                          "Served more",
                          "Cheaper",
                          "Tie",
                          "Greedy overrun",
                          "Feasible edges",
                          "Shared options",
                          "Wait-pruned",
                        ].map((h) => (
                          <TableHead key={h} className="whitespace-nowrap text-right">
                            {h}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((r) => (
                        <TableRow key={r.requests}>
                          <Num>{r.requests}</Num>
                          <Num>{r.vehicles}</Num>
                          <Num>{fmt.pct(r.exactServed / (r.requests * r.instances))}</Num>
                          <Num>{fmt.pct(r.greedyServed / (r.requests * r.instances))}</Num>
                          <Num>{fmt.pct(r.pairOnlyServed / (r.requests * r.instances))}</Num>
                          <Num>{r.largePoolTrips}</Num>
                          <Num>{r.exactServedMore}</Num>
                          <Num>{r.exactCheaper}</Num>
                          <Num>{r.ties}</Num>
                          <Num>{fmt.pct(r.meanCostGapAtEqualService, 2)}</Num>
                          <Num>{fmt.int(Math.round(r.meanCandidates))}</Num>
                          <Num>{fmt.int(Math.round(r.meanPooledOptions))}</Num>
                          <Num>{fmt.pct(r.waitPrunedShare)}</Num>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                  Served more, Cheaper and Tie count instances. Greedy overrun is the heuristic's
                  average extra cost on instances where both served the same number of riders.
                  Pairs-only served is the exact solver on the same instances with pools capped
                  at two requests, so the gap to Exact served is what pools of three and four
                  add. Wait-pruned is the share of candidate pair orderings rejected by the wait
                  bound before any vehicle was checked.
                </p>
              </Panel>

              <Panel title="Runtime as demand grows">
                <TrendChart
                  description="Median graph build, exact solve and greedy solve time by number of requests"
                  data={rows}
                  xKey="requests"
                  xLabel="Requests"
                  yFormat={(v) => v.toFixed(0)}
                  dots
                  series={[
                    { key: "exactMsP50", label: "Exact, median (ms)", color: "var(--chart-1)" },
                    { key: "exactMsP95", label: "Exact, 95th percentile (ms)", color: "var(--chart-3)" },
                    { key: "graphMsP50", label: "Graph build, median (ms)", color: "var(--chart-2)" },
                    { key: "greedyMsP50", label: "Greedy, median (ms)", color: "var(--chart-5)" },
                  ]}
                />
                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                  Times are measured in this browser and vary by device. The exact solver's cost
                  grows fastest because the number of feasible vehicle-trip edges grows roughly
                  with the square of demand, and faster still once pools of three and four are feasible.
                </p>
              </Panel>
            </>
          )}
        </div>
      </div>
    </>
  );
}
