import { createFileRoute } from "@tanstack/react-router";
import { Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { AiExplanation } from "@/components/dispatch/ai-explanation";
import { RouteMap, type MapRoute } from "@/components/dispatch/route-map";
import {
  EmptyState,
  ErrorNote,
  fmt,
  PageHeader,
  Panel,
  RunProgress,
  PoolSizeField,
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
import type { BatchParams, BatchResult } from "@/lib/dispatch/jobs";
import { DEFAULTS } from "@/lib/dispatch/types";
import { batchFactsFrom } from "@/lib/explain";

const DESCRIPTION =
  "Build a request-trip-vehicle shareability graph for a synthetic NYC-style batch and solve the exact pooled assignment in your browser.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Batch dispatch — Ride-Pooling Dispatch Optimizer" },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: "Batch dispatch — Ride-Pooling Dispatch Optimizer" },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: BatchDispatchPage,
});

const INITIAL: BatchParams = {
  requestCount: 16,
  vehicleCount: 8,
  maxWaitS: DEFAULTS.maxWaitS,
  maxDetourRatio: DEFAULTS.maxDetourRatio,
  seed: DEFAULTS.seed,
  maxPoolSize: DEFAULTS.maxPoolSize,
};

const ROUTE_COLORS = Array.from({ length: 8 }, (_, i) => `var(--route-${i + 1})`);

function BatchDispatchPage() {
  const [params, setParams] = useState<BatchParams>(INITIAL);
  const [highlight, setHighlight] = useState<string | null>(null);
  const runner = useDispatchRunner<BatchResult>();
  const { run, result } = runner;
  const set = <K extends keyof BatchParams>(key: K, value: BatchParams[K]) =>
    setParams((prev) => ({ ...prev, [key]: value }));

  // Like the original dashboard, solve the default scenario on first load.
  useEffect(() => {
    run({ kind: "batch", params: INITIAL });
  }, [run]);

  const view = useMemo(() => {
    if (!result) return null;
    const metrics = result.assignments.flatMap((a) => Object.values(a.metrics));
    const mean = (pick: (m: (typeof metrics)[number]) => number) =>
      metrics.length > 0 ? metrics.reduce((sum, m) => sum + pick(m), 0) / metrics.length : 0;
    const vehicleStart = new Map(result.vehicles.map((v) => [v.id, v.location]));
    const routes: MapRoute[] = result.assignments.map((a, index) => {
      const start = vehicleStart.get(a.vehicleId);
      return {
        id: a.tripOptionId,
        label: `${a.vehicleId} · ${a.requestIds.join(" + ")}`,
        ...(start ? { start } : {}),
        stops: a.stops.map((s) => ({ point: s.location, action: s.action, requestId: s.requestId })),
        pooled: a.requestIds.length > 1,
        color: ROUTE_COLORS[index % ROUTE_COLORS.length] ?? "var(--solo)",
      };
    });
    return {
      meanWait: mean((m) => m.waitS),
      meanDetour: mean((m) => m.detourS),
      pooledTrips: result.assignments.filter((a) => a.requestIds.length > 1).length,
      largePoolTrips: result.assignments.filter((a) => a.requestIds.length > 2).length,
      routes,
    };
  }, [result]);

  const facts = useMemo(() => (result ? batchFactsFrom(result) : null), [result]);
  const running = runner.status === "running";

  return (
    <>
      <PageHeader title="NYC ride-pooling dispatch">
        Synthetic zone-like demand, approximate travel times, and exact batch assignment. The
        solver first maximizes served requests, then minimizes generalized cost. Route lines
        connect representative points; they are not road paths.
      </PageHeader>

      <div className="grid gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <Panel title="Scenario" className="h-fit lg:sticky lg:top-20">
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              setHighlight(null);
              run({ kind: "batch", params });
            }}
          >
            <SliderField id="requests" label="Requests" value={params.requestCount} min={4} max={40} step={2} onChange={(v) => set("requestCount", v)} />
            <SliderField id="vehicles" label="Vehicles" value={params.vehicleCount} min={2} max={20} onChange={(v) => set("vehicleCount", v)} />
            <SliderField id="max-wait" label="Maximum wait" value={params.maxWaitS} min={60} max={600} step={30} format={(v) => `${v} s`} onChange={(v) => set("maxWaitS", v)} />
            <SliderField id="max-detour" label="Maximum detour ratio" value={params.maxDetourRatio} min={1.05} max={1.6} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => set("maxDetourRatio", Math.round(v * 100) / 100)} />
            <PoolSizeField id="max-pool" value={params.maxPoolSize} onChange={(v) => set("maxPoolSize", v)} />
            <div className="space-y-2">
              <Label htmlFor="seed">Random seed</Label>
              <Input
                id="seed"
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
            <Button type="submit" className="w-full" disabled={running}>
              <Play className="size-4" aria-hidden="true" />
              Build graph and solve
            </Button>
            <RunProgress progress={runner.progress} />
            <ErrorNote message={runner.error} />
            <p className="text-xs leading-relaxed text-muted-foreground">
              Vehicles seat {DEFAULTS.vehicleCapacity}. A pooled trip picks everyone up before the
              first drop-off, and every stop order is searched for the cheapest feasible route.
            </p>
          </form>
        </Panel>

        {!result || !view ? (
          <EmptyState>
            {runner.status === "error" ? "The solve did not finish." : "Building the graph and solving…"}
          </EmptyState>
        ) : (
          <div className="min-w-0 space-y-5" aria-busy={running}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 2xl:grid-cols-7">
              <Stat label="Served" value={result.servedRequests} tone="primary" />
              <Stat label="Unserved" value={result.unservedRequestIds.length} />
              <Stat label="Pooled trips" value={view.pooledTrips} tone="pool" hint={`${view.largePoolTrips} with 3–4 requests`} />
              <Stat label="Mean wait" value={fmt.seconds(view.meanWait)} />
              <Stat label="Mean detour" value={fmt.seconds(view.meanDetour)} />
              <Stat label="Solver status" value={result.status} hint={result.optimalityProven ? "optimality proven" : "not proven"} />
              <Stat label="Runtime" value={fmt.ms(result.solverMs)} hint={`graph ${fmt.ms(result.graphBuildMs)}`} />
            </div>

            <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <Panel title="Selected routes" className="h-fit">
                <RouteMap
                  description="Selected synthetic pickup, drop-off, and pooled routes by location"
                  pickups={result.requests.map((r) => ({ id: r.id, point: r.origin }))}
                  dropoffs={result.requests.map((r) => ({ id: r.id, point: r.destination }))}
                  vehicles={result.vehicles.map((v) => ({ id: v.id, point: v.location }))}
                  routes={view.routes}
                  highlightId={highlight}
                />
              </Panel>

              <div className="min-w-0 space-y-5">
                {facts ? <AiExplanation title="Why this outcome" facts={facts} /> : null}
                <Panel title="Assignments" aside={<span className="num text-xs text-muted-foreground">{fmt.int(result.totalCostUnits)} cost units</span>}>
                  {result.assignments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No vehicle can reach a pickup within the wait limit. Try more vehicles or a
                      longer maximum wait.
                    </p>
                  ) : (
                    <div className="max-h-[30rem] overflow-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Vehicle</TableHead>
                            <TableHead>Requests</TableHead>
                            <TableHead className="text-right">Wait</TableHead>
                            <TableHead className="text-right">Cost</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {result.assignments.map((a, index) => {
                            const waits = Object.values(a.metrics).map((m) => m.waitS);
                            return (
                              <TableRow
                                key={a.tripOptionId}
                                onMouseEnter={() => setHighlight(a.tripOptionId)}
                                onMouseLeave={() => setHighlight(null)}
                                title={a.tripOptionId}
                              >
                                <TableCell className="num whitespace-nowrap">
                                  <span
                                    className="mr-2 inline-block size-2.5 rounded-full align-middle"
                                    style={{ background: ROUTE_COLORS[index % ROUTE_COLORS.length] }}
                                  />
                                  {a.vehicleId}
                                </TableCell>
                                <TableCell className="num">
                                  {a.requestIds.join(", ")}
                                  {a.requestIds.length > 1 ? (
                                    <span className="ml-2 inline-block whitespace-nowrap rounded bg-pool/15 px-1.5 py-0.5 font-sans text-[10px] font-medium uppercase tracking-wide text-pool">
                                      pool of {a.requestIds.length}
                                    </span>
                                  ) : null}
                                </TableCell>
                                <TableCell className="num whitespace-nowrap text-right">
                                  {fmt.seconds(Math.max(...waits), 0)}
                                </TableCell>
                                <TableCell className="num text-right">{fmt.int(a.costUnits)}</TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </Panel>

                <Panel title="Graph size">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    {[
                      ["Requests", result.requests.length],
                      ["Vehicles", result.vehicles.length],
                      ["Trip options", result.tripOptionCount],
                      ["Feasible vehicle–trip edges", result.feasibleEdgeCount],
                      ["Feasible pooled options", result.stats.feasiblePooledOptions],
                      ["Feasible sets of three requests", result.stats.feasiblePoolsOfThree],
                      ["Feasible sets of four requests", result.stats.feasiblePoolsOfFour],
                      ["Pair orders pruned by wait bound", result.stats.waitBoundPruned],
                    ].map(([label, value]) => (
                      <div key={label} className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1.5">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="num">{fmt.int(Number(value))}</dd>
                      </div>
                    ))}
                  </dl>
                </Panel>

                <Panel title="Unserved requests">
                  {result.unservedRequestIds.length === 0 ? (
                    <p className="text-sm text-muted-foreground">None</p>
                  ) : (
                    <ul className="flex flex-wrap gap-1.5">
                      {result.unservedRequestIds.map((id) => (
                        <li key={id} className="num rounded border px-1.5 py-0.5 text-xs text-muted-foreground">
                          {id}
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
