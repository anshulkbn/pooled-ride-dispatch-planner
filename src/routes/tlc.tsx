import { createFileRoute, Link } from "@tanstack/react-router";
import { Play, Square } from "lucide-react";
import { useMemo, useState } from "react";

import { TrendChart } from "@/components/dispatch/charts";
import { FleetResults, type FleetRow } from "@/components/dispatch/fleet-results";
import {
  EmptyState,
  ErrorNote,
  fmt,
  PageHeader,
  Panel,
  RunProgress,
  SliderField,
  Stat,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDispatchRunner } from "@/hooks/use-dispatch-runner";
import { parseFleetSizes, type SweepResult } from "@/lib/dispatch/jobs";
import { DEFAULTS } from "@/lib/dispatch/types";
import {
  savedFleetRuns,
  savedRunRows,
  tlcComparisons,
  tlcHoldout,
  tlcProfile,
  windowLabel,
} from "@/lib/tlc-data";

const DESCRIPTION =
  "NYC Yellow Taxi demand profile for October 2026, fleet-size sweeps, travel-time validation and solver comparisons from the ride-pooling dispatch study.";

export const Route = createFileRoute("/tlc")({
  head: () => ({
    meta: [
      { title: "TLC demand & fleet — Ride-Pooling Dispatch Optimizer" },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: "TLC demand & fleet — Ride-Pooling Dispatch Optimizer" },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: TlcPage,
});

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function DemandHeatmap() {
  const rates = tlcProfile.hour_of_week_rate_per_observed_day;
  const max = Math.max(...rates);
  return (
    <div
      role="img"
      aria-label="TLC pickup volumes by New York local weekday and hour"
      className="overflow-x-auto"
    >
      <div className="grid min-w-[560px] grid-cols-[2.5rem_repeat(24,minmax(0,1fr))] gap-0.5 text-[10px]">
        {WEEKDAYS.map((day, d) => (
          <div key={day} className="contents">
            <div className="flex items-center text-muted-foreground">{day}</div>
            {Array.from({ length: 24 }, (_, h) => {
              const rate = rates[d * 24 + h] ?? 0;
              const share = max > 0 ? rate / max : 0;
              return (
                <div
                  key={h}
                  title={`${day} ${String(h).padStart(2, "0")}:00 — ${rate.toFixed(1)} trips/day`}
                  className="aspect-square rounded-[2px]"
                  style={{
                    background: `color-mix(in oklab, var(--primary) ${Math.round(share * 100)}%, var(--muted))`,
                  }}
                />
              );
            })}
          </div>
        ))}
        <div />
        {Array.from({ length: 24 }, (_, h) => (
          <div key={h} className="num pt-1 text-center text-muted-foreground">
            {h % 3 === 0 ? h : ""}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
        <span>0</span>
        <span
          className="h-2 w-32 rounded-full"
          style={{ background: "linear-gradient(to right, var(--muted), var(--primary))" }}
        />
        <span className="num">{fmt.int(Math.round(max))} trips / day</span>
        <span className="ml-auto">Local hour of day</span>
      </div>
    </div>
  );
}

function AuditList({ audit }: { audit: Record<string, number> }) {
  return (
    <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
      {Object.entries(audit).map(([key, value]) => (
        <div key={key} className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1">
          <dt className="text-muted-foreground">{key.replaceAll("_", " ")}</dt>
          <dd className="num">{fmt.int(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Where candidate shared rides were lost, summed over the saved runs that recorded it. */
function poolingFunnel() {
  const total = { orders: 0, wait: 0, capacity: 0, noVehicle: 0, noRoute: 0, feasible: 0, runs: 0 };
  for (const run of savedFleetRuns) {
    for (const row of savedRunRows(run)) {
      if (!row.pooling) continue;
      total.runs += 1;
      total.orders += row.pooling.pairOrders;
      total.wait += row.pooling.waitPruned;
      total.capacity += row.pooling.capacityPruned;
      total.noVehicle += row.pooling.noFirstPickupVehicle;
      total.noRoute += row.pooling.noFeasibleRoute + row.pooling.noCombinedCapacityVehicle;
      total.feasible += row.pooling.feasibleRoute;
    }
  }
  return total;
}

function ZeroPoolingNote() {
  const f = useMemo(poolingFunnel, []);
  if (f.orders === 0) return null;
  const share = (count: number) => fmt.pct(count / f.orders);
  const steps = [
    {
      label: "Pickups too far apart",
      count: f.wait,
      detail: "Even an ideally placed vehicle could not reach the second pickup inside the wait limit.",
    },
    {
      label: "No vehicle close enough",
      count: f.noVehicle,
      detail: "No free vehicle could reach the first pickup in time.",
    },
    {
      label: "Party sizes over capacity",
      count: f.capacity,
      detail: "The two parties together exceed the seats in a vehicle.",
    },
    {
      label: "Route broke a wait or detour limit",
      count: f.noRoute,
      detail: "A vehicle could start the route, but a rider waited or detoured too long.",
    },
    {
      label: "Feasible shared routes",
      count: f.feasible,
      detail: "Candidate shared rides the solver could have chosen.",
    },
  ];
  return (
    <Panel title="Why the TLC replays pooled no trips">
      <p className="max-w-4xl text-sm leading-relaxed text-muted-foreground">
        Every saved TLC replay served solo trips only. That is a property of the sampled demand,
        not a solver miss: across the {f.runs} saved scenarios that recorded pooling diagnostics,{" "}
        <span className="num text-foreground">{fmt.int(f.orders)}</span> candidate shared-ride
        orderings were examined and{" "}
        <span className="num text-foreground">{fmt.int(f.feasible)}</span> were feasible, so the
        exact solver and the greedy heuristic had identical choices.
      </p>
      <div className="mt-4 overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>What ruled the pair out</TableHead>
              <TableHead className="text-right">Orderings</TableHead>
              <TableHead className="text-right">Share</TableHead>
              <TableHead className="hidden md:table-cell">Meaning</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {steps.map((step) => (
              <TableRow key={step.label}>
                <TableCell>{step.label}</TableCell>
                <TableCell className="num text-right">{fmt.int(step.count)}</TableCell>
                <TableCell className="num text-right">{share(step.count)}</TableCell>
                <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                  {step.detail}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="mt-3 max-w-4xl text-xs leading-relaxed text-muted-foreground">
        The replays sample 50 to 250 trips from a two-hour, city-wide window, so two riders
        rarely start near each other within the same few minutes. The full month averages{" "}
        {fmt.int(Math.round(tlcProfile.valid_trip_count / tlcProfile.observed_date_count))} trips
        a day, far denser than these samples. The{" "}
        <Link to="/benchmark" className="text-primary underline underline-offset-2">
          solver benchmark
        </Link>{" "}
        uses dense demand, where shared rides exist and the two solvers do differ.
      </p>
    </Panel>
  );
}

function SavedRuns() {
  const [runId, setRunId] = useState(savedFleetRuns[0]?.id ?? "");
  const run = savedFleetRuns.find((r) => r.id === runId) ?? savedFleetRuns[0];
  const rows = useMemo(() => (run ? savedRunRows(run) : []), [run]);
  if (!run) return null;
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="saved-run">Saved TLC run</Label>
        <Select value={run.id} onValueChange={setRunId}>
          <SelectTrigger id="saved-run" className="max-w-xl">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {savedFleetRuns.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {windowLabel(r)} · {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {run.request_count} requests replayed · New York window {run.window.start_inclusive_local}{" "}
        to {run.window.end_exclusive_local} (end exclusive) · seeded uniform sample, replayed
        chronologically · historical zone-to-zone travel times calibrated on September 2026 ·{" "}
        {run.max_wait_s.toFixed(0)} s maximum wait · {run.max_detour_ratio} detour ratio ·{" "}
        {run.vehicle_capacity} seats · {run.dispatch_interval_s.toFixed(0)} s dispatch interval ·{" "}
        {run.solver}, {run.time_limit_s_per_window} s limit per window
      </p>
      <FleetResults
        rows={rows}
        context={{
          demand: "tlc",
          requests: run.request_count,
          vehicleCapacity: run.vehicle_capacity,
          dispatchIntervalS: run.dispatch_interval_s,
          maxWaitS: run.max_wait_s,
          maxDetourRatio: run.max_detour_ratio,
        }}
      />
      <details className="rounded-md border px-3 py-2 text-sm">
        <summary className="cursor-pointer select-none font-medium">
          Replay sample preprocessing audit
        </summary>
        <AuditList audit={run.preprocessing_audit} />
      </details>
    </div>
  );
}

function LiveSweep() {
  const [requestCount, setRequestCount] = useState(100);
  const [capacity, setCapacity] = useState<number>(DEFAULTS.vehicleCapacity);
  const [intervalS, setIntervalS] = useState<number>(DEFAULTS.dispatchIntervalS);
  const [maxWaitS, setMaxWaitS] = useState<number>(DEFAULTS.maxWaitS);
  const [fleetText, setFleetText] = useState("8,16,24,32");
  const [seed, setSeed] = useState<number>(DEFAULTS.seed);
  const [formError, setFormError] = useState<string | null>(null);
  const runner = useDispatchRunner<SweepResult>();
  const running = runner.status === "running";
  const sweep = runner.result?.params;

  const rows = useMemo<FleetRow[]>(
    () =>
      (runner.result?.rows ?? []).map((r) => ({
        vehicles: r.vehicles,
        servedRequests: r.servedRequests,
        serviceRate: r.serviceRate,
        expiredRequests: r.expiredRequests,
        pooledTrips: r.pooledTrips,
        meanWaitS: r.meanWaitS,
        totalCostUnits: r.totalCostUnits,
        graphBuildMs: r.graphBuildMs,
        solverMs: r.solverMs,
        pooling: {
          feasibleOptions: r.feasiblePoolOptionsObserved,
          feasibleEdges: r.feasiblePoolEdgesObserved,
          cyclesWithOptions: r.cyclesWithFeasiblePools,
          cyclesWithOptionsNoneSelected: r.cyclesWithPoolsButNoneSelected,
          pairOrders: r.stats.pairOrderCount,
          evaluated: r.stats.pairOrdersEvaluated,
          waitPruned: r.stats.waitBoundPruned,
          capacityPruned: r.stats.capacityPruned,
          noFirstPickupVehicle: r.stats.withoutFirstPickupVehicle,
          noCombinedCapacityVehicle: r.stats.withoutCombinedCapacityVehicle,
          noFeasibleRoute: r.stats.withoutFeasibleRoute,
          feasibleRoute: r.stats.withFeasibleRoute,
        },
      })),
    [runner.result],
  );

  return (
    <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <form
        className="h-fit space-y-5 rounded-lg border bg-background/40 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            const fleetSizes = parseFleetSizes(fleetText);
            setFormError(null);
            runner.run({
              kind: "sweep",
              params: {
                requestCount,
                horizonS: DEFAULTS.replayHorizonS,
                intervalS,
                maxWaitS,
                maxDetourRatio: DEFAULTS.maxDetourRatio,
                capacity,
                fleetSizes,
                seed,
                timeLimitS: 5,
              },
            });
          } catch (error) {
            setFormError(error instanceof Error ? error.message : "Check the vehicle counts.");
          }
        }}
      >
        <SliderField id="s-requests" label="Requests to replay" value={requestCount} min={25} max={300} step={25} onChange={setRequestCount} />
        <SliderField id="s-capacity" label="Vehicle capacity" value={capacity} min={1} max={8} onChange={setCapacity} />
        <SliderField id="s-interval" label="Dispatch interval" value={intervalS} min={10} max={120} step={10} format={(v) => `${v} s`} onChange={setIntervalS} />
        <SliderField id="s-wait" label="Maximum wait" value={maxWaitS} min={60} max={600} step={30} format={(v) => `${v} s`} onChange={setMaxWaitS} />
        <div className="space-y-2">
          <Label htmlFor="s-fleets">Vehicle-count scenarios</Label>
          <Input id="s-fleets" className="num" value={fleetText} onChange={(e) => setFleetText(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="s-seed">Seed</Label>
          <Input
            id="s-seed"
            type="number"
            min={0}
            step={1}
            className="num"
            value={seed}
            onChange={(e) => {
              const next = Math.floor(Number(e.target.value));
              setSeed(Number.isFinite(next) && next >= 0 ? next : 0);
            }}
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit" className="flex-1" disabled={running}>
            <Play className="size-4" aria-hidden="true" />
            Run fleet sweep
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
      <div className="min-w-0">
        {rows.length === 0 ? (
          <EmptyState>
            {running
              ? "Simulating fleets…"
              : "Sweeps the exact rolling dispatcher over one fixed synthetic request stream (30-minute demand horizon). Enter vehicle counts and run."}
          </EmptyState>
        ) : !sweep ? null : (
          <div aria-busy={running}>
            <FleetResults
              rows={rows}
              context={{
                demand: "synthetic",
                requests: sweep.requestCount,
                vehicleCapacity: sweep.capacity,
                dispatchIntervalS: sweep.intervalS,
                maxWaitS: sweep.maxWaitS,
                maxDetourRatio: sweep.maxDetourRatio,
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function TlcPage() {
  const p = tlcProfile;
  const quality = p.data_quality as Record<string, number>;
  const models = [
    { name: "Coordinate distance / speed", m: tlcHoldout.coordinate_model },
    { name: "Historical OD, calibrated on September", m: tlcHoldout.historical_od_model },
  ];
  return (
    <>
      <PageHeader title="TLC demand profile and fleet sizing">
        Pickup timing and zone flows for NYC Yellow Taxi trips in October 2026, with fleet-size
        sweeps over TLC-derived request streams. TLC trip records do not identify the available or
        idle fleet; fleet counts here are scenarios. TLC results on this page are saved runs from
        the original study.
      </PageHeader>

      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <Stat label="Rows read" value={fmt.int(p.rows_read)} />
          <Stat label="Valid trips" value={fmt.int(p.valid_trip_count)} tone="primary" />
          <Stat label="Observed days" value={p.observed_date_count} />
          <Stat label="Peak local hour" value={`${String(p.peak_hour_local).padStart(2, "0")}:00`} hint={p.peak_weekday_local} />
          <Stat label="Busy-vehicle proxy" value={fmt.int(Math.round(p.busy_vehicle_proxy_at_peak))} />
          <Stat label="Hourly OD buckets" value={fmt.int(tlcHoldout.hourly_od_pair_count)} />
        </div>

        <p className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-sm leading-relaxed">
          The busy-vehicle figure is a workload proxy from average trips in the peak hour × median
          trip duration ({fmt.seconds(p.median_trip_duration_s, 0)}). It is not TLC-reported fleet
          size. The replay fleet counts below are selected scenarios.
        </p>

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <Panel title="Average trip pickups by local day and hour" className="h-fit">
            <DemandHeatmap />
          </Panel>
          <Panel title="Most common TLC zone pairs">
            <div className="max-h-[22rem] overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Pickup zone</TableHead>
                    <TableHead>Drop-off zone</TableHead>
                    <TableHead className="text-right">Trips</TableHead>
                    <TableHead className="text-right">Share</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {p.top_od_pairs.map((pair) => (
                    <TableRow key={`${pair.pickup_zone_id}-${pair.dropoff_zone_id}`}>
                      <TableCell>
                        {pair.pickup_zone}
                        <span className="num ml-1.5 text-xs text-muted-foreground">#{pair.pickup_zone_id}</span>
                      </TableCell>
                      <TableCell>
                        {pair.dropoff_zone}
                        <span className="num ml-1.5 text-xs text-muted-foreground">#{pair.dropoff_zone_id}</span>
                      </TableCell>
                      <TableCell className="num text-right">{fmt.int(pair.trip_count)}</TableCell>
                      <TableCell className="num text-right">{fmt.pct(pair.share, 2)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Panel>
        </div>

        <Panel title="Fleet-size scenarios">
          <Tabs defaultValue="saved">
            <TabsList>
              <TabsTrigger value="saved">Saved TLC runs</TabsTrigger>
              <TabsTrigger value="live">Live synthetic sweep</TabsTrigger>
            </TabsList>
            <TabsContent value="saved" className="pt-4">
              <SavedRuns />
            </TabsContent>
            <TabsContent value="live" className="pt-4">
              <LiveSweep />
            </TabsContent>
          </Tabs>
        </Panel>

        <ZeroPoolingNote />

        <div className="grid gap-5 xl:grid-cols-2">
          <Panel title="Travel-time holdout">
            <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
              September 2026 calibrated the historical zone-to-zone model; a seeded sample of{" "}
              {fmt.int(tlcHoldout.sample_count)} October trips was held out. All-day zone pairs
              covered {fmt.pct(tlcHoldout.coverage.all_day_pair_fraction)} of trips and matching
              weekday/hour pairs {fmt.pct(tlcHoldout.coverage.hourly_pair_fraction)}.
            </p>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Model</TableHead>
                    {["MAE", "Median abs. error", "RMSE", "MAPE", "Mean bias"].map((h) => (
                      <TableHead key={h} className="text-right">
                        {h}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {models.map(({ name, m }) => (
                    <TableRow key={name}>
                      <TableCell>{name}</TableCell>
                      <TableCell className="num text-right">{fmt.seconds(m.mae_s)}</TableCell>
                      <TableCell className="num text-right">{fmt.seconds(m.median_absolute_error_s)}</TableCell>
                      <TableCell className="num text-right">{fmt.seconds(m.rmse_s)}</TableCell>
                      <TableCell className="num text-right">{fmt.pct(m.mean_absolute_percentage_error)}</TableCell>
                      <TableCell className="num text-right">{fmt.seconds(m.mean_bias_s)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="mt-4">
              <TrendChart
                description="Mean absolute travel-time error by local hour for both models"
                data={tlcHoldout.hourly_metrics}
                xKey="hour_local"
                xLabel="Local hour"
                yFormat={(v) => `${v.toFixed(0)}`}
                series={[
                  { key: "coordinate_mae_s", label: "Coordinate MAE (s)", color: "var(--chart-3)" },
                  { key: "historical_od_mae_s", label: "Historical OD MAE (s)", color: "var(--chart-1)" },
                ]}
              />
            </div>
          </Panel>

          <Panel title="Exact solver vs greedy heuristic on TLC replays">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Window</TableHead>
                    <TableHead>Solver</TableHead>
                    {["Served", "Mean wait", "Total cost", "Solver time"].map((h) => (
                      <TableHead key={h} className="text-right">
                        {h}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tlcComparisons.flatMap((c) =>
                    (
                      [
                        ["Exact (OR-Tools)", c.ortools],
                        ["Greedy (C++17)", c.cpp],
                      ] as const
                    ).map(([name, run], index) => (
                      <TableRow key={`${c.id}-${name}`}>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {index === 0 ? (
                            <>
                              {c.input.pickup_window_local.start_inclusive.slice(5, 16)}
                              <br />
                              {c.input.request_count} requests · {c.input.vehicle_count} vehicles
                            </>
                          ) : null}
                        </TableCell>
                        <TableCell>{name}</TableCell>
                        <TableCell className="num text-right">
                          {run.served_request_count} / {run.request_count}
                        </TableCell>
                        <TableCell className="num text-right">{fmt.seconds(run.mean_wait_s)}</TableCell>
                        <TableCell className="num text-right">{fmt.int(run.total_cost_units)}</TableCell>
                        <TableCell className="num text-right">{fmt.ms(run.solver_runtime_total_ms)}</TableCell>
                      </TableRow>
                    )),
                  )}
                </TableBody>
              </Table>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              Both solvers start with identical requests and vehicles. All sampled TLC windows
              selected only solo trips, so the two solvers agree here; the low service rates
              reflect window sampling, proxy request times, fleet placement and hard wait/detour
              limits, and are not a production service-level estimate.
            </p>
          </Panel>
        </div>

        <Panel title="Full month data-quality profile">
          <p className="text-xs text-muted-foreground">
            {p.source_file} · pickups in {p.pickup_timezone} · rows excluded during preprocessing
          </p>
          <AuditList audit={quality} />
        </Panel>
      </div>
    </>
  );
}
