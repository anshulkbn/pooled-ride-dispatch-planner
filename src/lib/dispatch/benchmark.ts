/**
 * Single-window benchmark: the exact solver against the greedy heuristic on
 * identical RTV graphs. On one window the exact answer can never be worse
 * (more riders first, then lower cost), so every gap here is value the
 * optimization adds; rolling replays cannot show that because the fleets
 * diverge after the first different decision.
 */
import { buildRtvGraph } from "./graph";
import { solveExact, solveGreedy, type MipEngine } from "./solver";
import { generateRequests, generateVehicles } from "./synthetic";
import { TravelTimeModel } from "./travel";
import { DEFAULTS, nowMs, type PoolSize, type RtvGraph } from "./types";

export interface BenchmarkScenario {
  requests: number;
  vehicles: number;
}

export interface BenchmarkParams {
  scenarios: BenchmarkScenario[];
  /** Instances per scenario, seeded `seed`, `seed + 1`, … */
  instances: number;
  seed: number;
  maxWaitS: number;
  maxDetourRatio: number;
  timeLimitS: number;
  /** Largest number of requests one vehicle may carry together. */
  maxPoolSize: PoolSize;
}

export interface BenchmarkRow extends BenchmarkScenario {
  instances: number;
  provenOptimal: number;
  exactServed: number;
  greedyServed: number;
  /** Riders the exact solver serves when pools are capped at two requests. */
  pairOnlyServed: number;
  /** Trips in the exact plan that carry three or four requests. */
  largePoolTrips: number;
  /** Mean number of feasible request sets of three or four per instance. */
  meanLargerPools: number;
  /** Instances where exact served more riders than greedy. */
  exactServedMore: number;
  /** Instances with equal riders served but a strictly lower exact cost. */
  exactCheaper: number;
  /** Instances where both solvers returned the same service and cost. */
  ties: number;
  /** Mean greedy cost overrun on instances with equal riders served; null if none. */
  meanCostGapAtEqualService: number | null;
  meanCandidates: number;
  meanPooledOptions: number;
  /** Share of pair orderings rejected by the wait bound before any vehicle scan. */
  waitPrunedShare: number;
  graphMsP50: number;
  exactMsP50: number;
  exactMsP95: number;
  greedyMsP50: number;
}

export interface BenchmarkResult {
  params: BenchmarkParams;
  rows: BenchmarkRow[];
}

/** Dense demand with relaxed limits: the setting where pooling choices matter. */
export const DEFAULT_BENCHMARK: BenchmarkParams = {
  scenarios: [
    { requests: 20, vehicles: 6 },
    { requests: 40, vehicles: 12 },
    { requests: 60, vehicles: 18 },
    { requests: 80, vehicles: 24 },
  ],
  instances: 10,
  seed: 1,
  maxWaitS: 600,
  maxDetourRatio: 1.6,
  timeLimitS: 10,
  maxPoolSize: DEFAULTS.maxPoolSize,
};

export function benchmarkGraph(
  scenario: BenchmarkScenario,
  seed: number,
  limits: Pick<BenchmarkParams, "maxWaitS" | "maxDetourRatio" | "maxPoolSize">,
): RtvGraph {
  const requests = generateRequests(scenario.requests, {
    seed,
    horizonS: DEFAULTS.batchHorizonS,
    maxWaitS: limits.maxWaitS,
    maxDetourRatio: limits.maxDetourRatio,
    maxDetourS: DEFAULTS.maxDetourS,
  });
  const vehicles = generateVehicles(scenario.vehicles, seed + 4, DEFAULTS.vehicleCapacity);
  return buildRtvGraph(
    requests,
    vehicles,
    new TravelTimeModel({
      averageSpeedMps: DEFAULTS.averageSpeedMps,
      roadCircuity: DEFAULTS.roadCircuity,
    }),
    { maxPoolSize: limits.maxPoolSize },
  );
}

function percentile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? 0;
}

export function runBenchmark(
  params: BenchmarkParams,
  engine: MipEngine,
  progress?: (done: number, total: number, label: string) => void,
): BenchmarkResult {
  const total = params.scenarios.length * params.instances;
  let done = 0;
  const rows = params.scenarios.map((scenario): BenchmarkRow => {
    const graphMs: number[] = [];
    const exactMs: number[] = [];
    const greedyMs: number[] = [];
    const costGaps: number[] = [];
    const row: BenchmarkRow = {
      ...scenario,
      instances: params.instances,
      provenOptimal: 0,
      exactServed: 0,
      greedyServed: 0,
      pairOnlyServed: 0,
      largePoolTrips: 0,
      meanLargerPools: 0,
      exactServedMore: 0,
      exactCheaper: 0,
      ties: 0,
      meanCostGapAtEqualService: null,
      meanCandidates: 0,
      meanPooledOptions: 0,
      waitPrunedShare: 0,
      graphMsP50: 0,
      exactMsP50: 0,
      exactMsP95: 0,
      greedyMsP50: 0,
    };
    let pairOrders = 0;
    let waitPruned = 0;
    for (let i = 0; i < params.instances; i += 1) {
      progress?.(done, total, `${scenario.requests} requests, ${scenario.vehicles} vehicles`);
      const started = nowMs();
      const graph = benchmarkGraph(scenario, params.seed + i, params);
      graphMs.push(nowMs() - started);
      const exact = solveExact(graph, engine, { timeLimitS: params.timeLimitS });
      const greedy = solveGreedy(graph);
      exactMs.push(exact.runtimeMs);
      greedyMs.push(greedy.runtimeMs);
      if (exact.optimalityProven) row.provenOptimal += 1;
      row.exactServed += exact.servedRequests;
      row.greedyServed += greedy.servedRequests;
      row.pairOnlyServed +=
        params.maxPoolSize > 2
          ? solveExact(benchmarkGraph(scenario, params.seed + i, { ...params, maxPoolSize: 2 }), engine, {
              timeLimitS: params.timeLimitS,
            }).servedRequests
          : exact.servedRequests;
      const sizeOf = new Map(graph.tripOptions.map((o) => [o.id, o.requestIds.length]));
      row.largePoolTrips += exact.assignments.filter((a) => (sizeOf.get(a.tripOptionId) ?? 0) > 2).length;
      row.meanLargerPools +=
        (graph.stats.feasiblePoolsOfThree + graph.stats.feasiblePoolsOfFour) / params.instances;
      if (exact.servedRequests > greedy.servedRequests) row.exactServedMore += 1;
      else if (exact.servedRequests === greedy.servedRequests) {
        if (exact.totalCostUnits < greedy.totalCostUnits) row.exactCheaper += 1;
        else row.ties += 1;
        if (exact.totalCostUnits > 0) {
          costGaps.push(greedy.totalCostUnits / exact.totalCostUnits - 1);
        }
      }
      row.meanCandidates += graph.candidates.length / params.instances;
      row.meanPooledOptions += graph.stats.feasiblePooledOptions / params.instances;
      pairOrders += graph.stats.pairOrderCount;
      waitPruned += graph.stats.waitBoundPruned;
      done += 1;
    }
    row.meanCostGapAtEqualService =
      costGaps.length > 0 ? costGaps.reduce((sum, gap) => sum + gap, 0) / costGaps.length : null;
    row.waitPrunedShare = pairOrders > 0 ? waitPruned / pairOrders : 0;
    row.graphMsP50 = percentile(graphMs, 0.5);
    row.exactMsP50 = percentile(exactMs, 0.5);
    row.exactMsP95 = percentile(exactMs, 0.95);
    row.greedyMsP50 = percentile(greedyMs, 0.5);
    return row;
  });
  progress?.(total, total, "Done");
  return { params, rows };
}
