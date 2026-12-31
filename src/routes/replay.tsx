import { createFileRoute } from "@tanstack/react-router";
import { Play, Square } from "lucide-react";
import { useMemo, useState } from "react";

import { AiExplanation } from "@/components/dispatch/ai-explanation";
import { TrendChart } from "@/components/dispatch/charts";
import { RouteMap, type MapRoute } from "@/components/dispatch/route-map";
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
  SwitchField,
} from "@/components/dispatch/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDispatchRunner } from "@/hooks/use-dispatch-runner";
import type { ReplayJobResult, ReplayParams, ReplayRun } from "@/lib/dispatch/jobs";
import { DEFAULTS, type SolverBackend } from "@/lib/dispatch/types";
import { replayFactsFrom } from "@/lib/explain";

const DESCRIPTION =
  "Replay synthetic NYC-style ride requests through rolling dispatch windows and compare the exact solver with the greedy heuristic.";

export const Route = createFileRoute("/replay")({
  head: () => ({
    meta: [
      { title: "Rolling replay — Ride-Pooling Dispatch Optimizer" },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: "Rolling replay — Ride-Pooling Dispatch Optimizer" },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: RollingReplayPage,
});

const INITIAL: ReplayParams = {
  requestCount: 40,
  vehicleCount: 8,
  horizonS: DEFAULTS.replayHorizonS,
  intervalS: DEFAULTS.dispatchIntervalS,
  maxWaitS: DEFAULTS.maxWaitS,
  maxDetourRatio: DEFAULTS.maxDetourRatio,
  seed: DEFAULTS.seed,
  backend: "exact",
  compareSolvers: false,
  timeLimitS: DEFAULTS.timeLimitS,
  waitBoundPruning: true,
  cacheTravelTimes: true,
  maxPoolSize: DEFAULTS.maxPoolSize,
};

const SOLVER_LABEL: Record<SolverBackend, string> = {
  exact: "Exact solver",
  greedy: "Greedy heuristic",
};

function RollingReplayPage() {
  const [params, setParams] = useState<ReplayParams>(INITIAL);
  const [timeLimitText, setTimeLimitText] = useState(String(INITIAL.timeLimitS));
  const [formError, setFormError] = useState<string | null>(null);
  const runner = useDispatchRunner<ReplayJobResult>();
  const set = <K extends keyof ReplayParams>(key: K, value: ReplayParams[K]) =>
    setParams((prev) => ({ ...prev, [key]: value }));
  const running = runner.status === "running";
  const result = runner.result;
  const primary = result?.runs[0];

  return (
    <>
      <PageHeader title="Rolling dispatch replay">
        Replay requests in chronological dispatch windows. Assigned routes are committed, vehicles
        return at their predicted drop-off, and unresolved requests remain pending until their
        wait deadline. The exact solver optimizes each window independently.
      </PageHeader>

      <div className="grid gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <Panel title="Replay scenario" className="h-fit lg:sticky lg:top-20">
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              const timeLimitS = Number(timeLimitText);
              if (!Number.isFinite(timeLimitS) || timeLimitS < 0.1 || timeLimitS > 120) {
                setFormError("Solver time limit must be between 0.1 and 120 seconds.");
                return;
              }
              setFormError(null);
              runner.run({ kind: "replay", params: { ...params, timeLimitS } });
            }}
          >
            <SliderField id="r-requests" label="Synthetic requests" value={params.requestCount} min={8} max={200} step={4} onChange={(v) => set("requestCount", v)} />
            <SliderField id="r-vehicles" label="Vehicles" value={params.vehicleCount} min={2} max={80} onChange={(v) => set("vehicleCount", v)} />
            <SliderField id="r-horizon" label="Demand horizon" value={params.horizonS} min={300} max={7200} step={300} format={(v) => `${v} s`} onChange={(v) => set("horizonS", v)} />
            <SliderField id="r-interval" label="Dispatch interval" value={params.intervalS} min={10} max={120} step={10} format={(v) => `${v} s`} onChange={(v) => set("intervalS", v)} />
            <SliderField id="r-wait" label="Maximum wait" value={params.maxWaitS} min={60} max={600} step={30} format={(v) => `${v} s`} onChange={(v) => set("maxWaitS", v)} />
            <SliderField id="r-detour" label="Maximum detour ratio" value={params.maxDetourRatio} min={1.05} max={1.6} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => set("maxDetourRatio", Math.round(v * 100) / 100)} />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="r-seed">Random seed</Label>
                <Input
                  id="r-seed"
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
              <div className="space-y-2">
                <Label htmlFor="r-limit">Time limit (s)</Label>
                <Input
                  id="r-limit"
                  type="number"
                  min={0.1}
                  max={120}
                  step="any"
                  className="num"
                  value={timeLimitText}
                  onChange={(event) => setTimeLimitText(event.target.value)}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="r-solver">Solver</Label>
              <Select value={params.backend} onValueChange={(v) => set("backend", v as SolverBackend)}>
                <SelectTrigger id="r-solver">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="exact">Exact solver (per window)</SelectItem>
                  <SelectItem value="greedy">Greedy heuristic</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <PoolSizeField id="r-pool" value={params.maxPoolSize} onChange={(v) => set("maxPoolSize", v)} />
            <div className="space-y-3">
              <SwitchField id="r-compare" label="Also run the other solver and compare" checked={params.compareSolvers} onChange={(v) => set("compareSolvers", v)} />
              <SwitchField id="r-prune" label="Prune pair orders with impossible minimum wait" checked={params.waitBoundPruning} onChange={(v) => set("waitBoundPruning", v)} />
              <SwitchField id="r-cache" label="Cache repeated travel-time estimates" checked={params.cacheTravelTimes} onChange={(v) => set("cacheTravelTimes", v)} />
            </div>
            <div className="flex gap-2">
              <Button type="submit" className="flex-1" disabled={running}>
                <Play className="size-4" aria-hidden="true" />
                Run replay
              </Button>
              {running ? (
                <Button type="button" variant="outline" onClick={runner.cancel}>
                  <Square className="size-3.5" aria-hidden="true" />
                  Stop
                </Button>
              ) : null}
            </div>
            <RunProgress progress={runner.progress} />
            <ErrorNote message={formError ?? runner.error} />
          </form>
        </Panel>

        {!result || !primary ? (
          <EmptyState>
            {running ? "Replaying dispatch windows…" : "Choose a scenario and run a replay."}
          </EmptyState>
        ) : (
          <ReplayResults result={result} primary={primary} busy={running} />
        )}
      </div>
    </>
  );
}

function ReplayResults({
  result,
  primary,
  busy,
}: {
  result: ReplayJobResult;
  primary: ReplayRun;
  busy: boolean;
}) {
  const { summary, cycles, assignments } = primary;
  const routes = useMemo<MapRoute[]>(
    () =>
      assignments.map((a, index) => ({
        id: `${index}`,
        label: `${a.vehicleId} · ${a.dispatchTimeS.toFixed(0)} s · ${a.requestIds.join(" + ")}`,
        start: a.vehicleStart,
        stops: a.stops.map((s) => ({ point: s.location, action: s.action, requestId: s.requestId })),
        pooled: a.requestIds.length > 1,
      })),
    [assignments],
  );
  const facts = useMemo(() => replayFactsFrom(result), [result]);
  const p = result.params;

  return (
    <div className="min-w-0 space-y-5" aria-busy={busy}>
      <p className="text-xs text-muted-foreground">
        Last run: synthetic NYC-like demand · coordinate travel model ·{" "}
        {SOLVER_LABEL[primary.backend].toLowerCase()} ·{" "}
        {p.waitBoundPruning ? "wait-bound pruning" : "no wait-bound pruning"} ·{" "}
        {p.cacheTravelTimes ? "travel-time cache" : "no travel-time cache"}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 2xl:grid-cols-8">
        <Stat label="Requests" value={summary.requestCount} />
        <Stat label="Served" value={summary.servedRequests} tone="primary" />
        <Stat label="Service rate" value={fmt.pct(summary.serviceRate)} tone="primary" />
        <Stat label="Expired" value={summary.expiredRequests} />
        <Stat label="Pooled trips" value={summary.pooledTrips} tone="pool" hint={`${summary.largePoolTrips} with 3–4 requests`} />
        <Stat label="P95 wait" value={fmt.seconds(summary.p95WaitS)} />
        <Stat label="Graph build" value={fmt.ms(summary.graphBuildMs)} />
        <Stat
          label="Solver"
          value={fmt.ms(summary.solverMs)}
          {...(summary.unprovenCycles > 0
            ? { hint: `${summary.unprovenCycles} windows hit the time limit` }
            : {})}
        />
      </div>

      {result.runs.length > 1 ? (
        <Panel title="Solver comparison">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Solver</TableHead>
                  <TableHead className="text-right">Served</TableHead>
                  <TableHead className="text-right">Service rate</TableHead>
                  <TableHead className="text-right">Pooled trips</TableHead>
                  <TableHead className="text-right">Mean wait</TableHead>
                  <TableHead className="text-right">Total cost</TableHead>
                  <TableHead className="text-right">Solver time</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.runs.map((run) => (
                  <TableRow key={run.backend}>
                    <TableCell>{SOLVER_LABEL[run.backend]}</TableCell>
                    <TableCell className="num text-right">{run.summary.servedRequests}</TableCell>
                    <TableCell className="num text-right">{fmt.pct(run.summary.serviceRate)}</TableCell>
                    <TableCell className="num text-right">{run.summary.pooledTrips}</TableCell>
                    <TableCell className="num text-right">{fmt.seconds(run.summary.meanWaitS)}</TableCell>
                    <TableCell className="num text-right">{fmt.int(run.summary.totalCostUnits)}</TableCell>
                    <TableCell className="num text-right">{fmt.ms(run.summary.solverMs)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Both solvers start from the same requests and vehicles. Vehicle trajectories diverge
            after different route choices, so the cost difference describes the replay outcomes
            rather than a global optimality gap. Details below show the{" "}
            {SOLVER_LABEL[primary.backend].toLowerCase()}.
          </p>
        </Panel>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title="Committed routes" className="h-fit">
          <RouteMap
            description="Simulated pickup, drop-off, and dispatched vehicle routes"
            pickups={result.requests.map((r) => ({ id: r.id, point: r.origin }))}
            dropoffs={result.requests.map((r) => ({ id: r.id, point: r.destination }))}
            routes={routes}
            dense
          />
        </Panel>
        <div className="min-w-0 space-y-5">
          <AiExplanation
            title={result.runs.length > 1 ? "Why the solvers differ" : "Why this outcome"}
            facts={facts}
          />
          <Panel title="Runtime per dispatch cycle">
            <TrendChart
              description="Graph construction and solver runtime across dispatch cycles"
              data={cycles}
              xKey="dispatchTimeS"
              xLabel="Dispatch time (s)"
              xFormat={(v) => v.toFixed(0)}
              yFormat={(v) => `${v.toFixed(1)}`}
              series={[
                { key: "graphBuildMs", label: "Graph build (ms)", color: "var(--chart-2)" },
                { key: "solverMs", label: "Solver (ms)", color: "var(--chart-1)" },
              ]}
            />
          </Panel>
          <Panel title="Workload per dispatch cycle">
            <TrendChart
              description="New, served, and pending requests across dispatch cycles"
              data={cycles}
              xKey="dispatchTimeS"
              xLabel="Dispatch time (s)"
              xFormat={(v) => v.toFixed(0)}
              yFormat={(v) => v.toFixed(0)}
              series={[
                { key: "newRequests", label: "New", color: "var(--chart-3)" },
                { key: "assignedRequests", label: "Served", color: "var(--chart-1)" },
                { key: "pendingRequests", label: "Pending", color: "var(--chart-4)" },
              ]}
            />
          </Panel>
        </div>
      </div>

      <Panel title="Dispatch cycles" aside={<span className="num text-xs text-muted-foreground">{cycles.length} cycles</span>}>
        <div className="max-h-80 overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {["Dispatch (s)", "New", "Expired", "Pending", "Served", "Trips", "Pooled", "Options", "Edges", "Status", "Graph (ms)", "Solver (ms)"].map((h, i) => (
                  <TableHead key={h} className={i === 9 ? "" : "text-right"}>
                    {h}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {cycles.map((c) => (
                <TableRow key={c.dispatchTimeS}>
                  <TableCell className="num text-right">{c.dispatchTimeS.toFixed(0)}</TableCell>
                  <TableCell className="num text-right">{c.newRequests}</TableCell>
                  <TableCell className="num text-right">{c.expiredRequests}</TableCell>
                  <TableCell className="num text-right">{c.pendingRequests}</TableCell>
                  <TableCell className="num text-right">{c.assignedRequests}</TableCell>
                  <TableCell className="num text-right">{c.assignedTrips}</TableCell>
                  <TableCell className="num text-right">{c.selectedPooledTrips}</TableCell>
                  <TableCell className="num text-right">{c.tripOptions}</TableCell>
                  <TableCell className="num text-right">{c.feasibleEdges}</TableCell>
                  <TableCell className="num text-xs">{c.solverStatus}</TableCell>
                  <TableCell className="num text-right">{c.graphBuildMs.toFixed(2)}</TableCell>
                  <TableCell className="num text-right">{c.solverMs.toFixed(2)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Panel>

      <Panel title="Assignments" aside={<span className="num text-xs text-muted-foreground">{assignments.length} trips</span>}>
        {assignments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No request could be reached within its wait limit. Try more vehicles or a longer
            maximum wait.
          </p>
        ) : (
          <div className="max-h-96 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">Dispatch (s)</TableHead>
                  <TableHead>Trip</TableHead>
                  <TableHead>Vehicle</TableHead>
                  <TableHead>Requests</TableHead>
                  <TableHead className="text-right">Cost units</TableHead>
                  <TableHead className="text-right">Vehicle free (s)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {assignments.map((a) => (
                  <TableRow key={`${a.dispatchTimeS}-${a.tripOptionId}`}>
                    <TableCell className="num text-right">{a.dispatchTimeS.toFixed(0)}</TableCell>
                    <TableCell className="num text-xs">{a.tripOptionId}</TableCell>
                    <TableCell className="num">{a.vehicleId}</TableCell>
                    <TableCell className="num">{a.requestIds.join(", ")}</TableCell>
                    <TableCell className="num text-right">{fmt.int(a.costUnits)}</TableCell>
                    <TableCell className="num text-right">{a.vehicleFreeAtS.toFixed(0)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>
    </div>
  );
}
