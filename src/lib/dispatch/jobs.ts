/** The three jobs the dashboard runs, kept free of worker plumbing. */
import type { BenchmarkParams } from "./benchmark";
import { buildRtvGraph } from "./graph";
import {
  simulateRollingDispatch,
  summarizeReplay,
  type AssignmentRecord,
  type CycleRecord,
  type ReplaySummary,
} from "./replay";
import { solveExact, solveGreedy, type MipEngine } from "./solver";
import { generateRequests, generateVehicles } from "./synthetic";
import { TravelTimeModel } from "./travel";
import {
  DEFAULTS,
  nowMs,
  type GraphStats,
  type PoolSize,
  type RideRequest,
  type RiderMetrics,
  type RtvGraph,
  type SolveResult,
  type SolverBackend,
  type SolverStatus,
  type Stop,
  type Vehicle,
} from "./types";

export type Progress = (done: number, total: number, label: string) => void;

const defaultModel = () =>
  new TravelTimeModel({
    averageSpeedMps: DEFAULTS.averageSpeedMps,
    roadCircuity: DEFAULTS.roadCircuity,
  });

function makeSolver(backend: SolverBackend, engine: MipEngine, timeLimitS: number) {
  return (graph: RtvGraph): SolveResult =>
    backend === "greedy" ? solveGreedy(graph) : solveExact(graph, engine, { timeLimitS });
}

/* ---------- Batch dispatch ---------- */

export interface BatchParams {
  requestCount: number;
  vehicleCount: number;
  maxWaitS: number;
  maxDetourRatio: number;
  seed: number;
  maxPoolSize: PoolSize;
}

export interface BatchAssignment {
  tripOptionId: string;
  vehicleId: string;
  requestIds: string[];
  stops: Stop[];
  costUnits: number;
  deadheadS: number;
  routeDriveS: number;
  metrics: Record<string, RiderMetrics>;
}

export interface BatchResult {
  requests: RideRequest[];
  vehicles: Vehicle[];
  assignments: BatchAssignment[];
  maxPoolSize: PoolSize;
  status: SolverStatus;
  optimalityProven: boolean;
  servedRequests: number;
  unservedRequestIds: string[];
  totalCostUnits: number;
  solverMs: number;
  graphBuildMs: number;
  tripOptionCount: number;
  feasibleEdgeCount: number;
  stats: GraphStats;
}

export function runBatch(params: BatchParams, engine: MipEngine): BatchResult {
  const requests = generateRequests(params.requestCount, {
    seed: params.seed,
    horizonS: DEFAULTS.batchHorizonS,
    maxWaitS: params.maxWaitS,
    maxDetourRatio: params.maxDetourRatio,
    maxDetourS: DEFAULTS.maxDetourS,
  });
  const vehicles = generateVehicles(params.vehicleCount, params.seed + 4, DEFAULTS.vehicleCapacity);
  const graphStarted = nowMs();
  const graph = buildRtvGraph(requests, vehicles, defaultModel(), {
    maxPoolSize: params.maxPoolSize,
  });
  const graphBuildMs = nowMs() - graphStarted;
  const result = solveExact(graph, engine, { timeLimitS: DEFAULTS.timeLimitS });

  const options = new Map(graph.tripOptions.map((o) => [o.id, o]));
  const candidates = new Map(graph.candidates.map((c) => [`${c.tripOptionId}|${c.vehicleId}`, c]));
  const assignments: BatchAssignment[] = [];
  for (const selected of result.assignments) {
    const option = options.get(selected.tripOptionId);
    const candidate = candidates.get(`${selected.tripOptionId}|${selected.vehicleId}`);
    if (!option || !candidate) continue;
    assignments.push({
      tripOptionId: option.id,
      vehicleId: selected.vehicleId,
      requestIds: option.requestIds,
      stops: option.stops,
      costUnits: candidate.costUnits,
      deadheadS: candidate.deadheadS,
      routeDriveS: candidate.routeDriveS,
      metrics: candidate.metrics,
    });
  }
  return {
    requests: graph.requests,
    vehicles: graph.vehicles,
    assignments,
    maxPoolSize: params.maxPoolSize,
    status: result.status,
    optimalityProven: result.optimalityProven,
    servedRequests: result.servedRequests,
    unservedRequestIds: result.unservedRequestIds,
    totalCostUnits: result.totalCostUnits,
    solverMs: result.runtimeMs,
    graphBuildMs,
    tripOptionCount: graph.tripOptions.length,
    feasibleEdgeCount: graph.candidates.length,
    stats: graph.stats,
  };
}

/* ---------- Rolling replay ---------- */

export interface ReplayParams {
  requestCount: number;
  vehicleCount: number;
  horizonS: number;
  intervalS: number;
  maxWaitS: number;
  maxDetourRatio: number;
  seed: number;
  backend: SolverBackend;
  compareSolvers: boolean;
  timeLimitS: number;
  waitBoundPruning: boolean;
  cacheTravelTimes: boolean;
  maxPoolSize: PoolSize;
}

export interface ReplayRun {
  backend: SolverBackend;
  summary: ReplaySummary;
  cycles: CycleRecord[];
  assignments: AssignmentRecord[];
}

export interface ReplayJobResult {
  params: ReplayParams;
  requests: RideRequest[];
  vehicles: Vehicle[];
  runs: ReplayRun[];
}

export function runReplay(
  params: ReplayParams,
  engine: MipEngine,
  progress: Progress,
): ReplayJobResult {
  const requests = generateRequests(params.requestCount, {
    seed: params.seed,
    horizonS: params.horizonS,
    maxWaitS: params.maxWaitS,
    maxDetourRatio: params.maxDetourRatio,
    maxDetourS: DEFAULTS.maxDetourS,
  });
  const vehicles = generateVehicles(params.vehicleCount, params.seed + 4, DEFAULTS.vehicleCapacity);
  const other: SolverBackend = params.backend === "exact" ? "greedy" : "exact";
  const backends = params.compareSolvers ? [params.backend, other] : [params.backend];
  const runs = backends.map((backend, index): ReplayRun => {
    const label = backend === "exact" ? "Exact solver" : "Greedy heuristic";
    const replay = simulateRollingDispatch(requests, vehicles, {
      dispatchIntervalS: params.intervalS,
      model: defaultModel(),
      solve: makeSolver(backend, engine, params.timeLimitS),
      waitBoundPruning: params.waitBoundPruning,
      cacheTravelTimes: params.cacheTravelTimes,
      maxPoolSize: params.maxPoolSize,
      onProgress: (done, total) =>
        progress(index * total + done, backends.length * total, `${label}: dispatch windows`),
    });
    return {
      backend,
      summary: summarizeReplay(replay),
      cycles: replay.cycles,
      assignments: replay.assignments,
    };
  });
  return { params, requests, vehicles, runs };
}

/* ---------- Fleet-size sweep ---------- */

export interface SweepParams {
  requestCount: number;
  horizonS: number;
  intervalS: number;
  maxWaitS: number;
  maxDetourRatio: number;
  capacity: number;
  fleetSizes: number[];
  seed: number;
  timeLimitS: number;
}

export interface SweepRow extends ReplaySummary {
  vehicles: number;
}

export interface SweepResult {
  params: SweepParams;
  rows: SweepRow[];
}

export function parseFleetSizes(text: string): number[] {
  const parts = text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const sizes = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  if (sizes.some((size) => Number.isNaN(size))) {
    throw new Error("Vehicle counts must be comma-separated whole numbers");
  }
  const unique = [...new Set(sizes)].sort((a, b) => a - b);
  if (unique.length === 0 || (unique[0] ?? 0) < 1) {
    throw new Error("Enter at least one positive vehicle count");
  }
  if ((unique[unique.length - 1] ?? 0) > 200) {
    throw new Error("Vehicle counts above 200 are not supported in the browser");
  }
  if (unique.length > 8) throw new Error("Enter at most 8 vehicle counts");
  return unique;
}

export function runSweep(params: SweepParams, engine: MipEngine, progress: Progress): SweepResult {
  const requests = generateRequests(params.requestCount, {
    seed: params.seed,
    horizonS: params.horizonS,
    maxWaitS: params.maxWaitS,
    maxDetourRatio: params.maxDetourRatio,
    maxDetourS: DEFAULTS.maxDetourS,
  }).filter((request) => request.partySize <= params.capacity);
  const rows = params.fleetSizes.map((count, index): SweepRow => {
    const replay = simulateRollingDispatch(
      requests,
      generateVehicles(count, params.seed + 4, params.capacity),
      {
        dispatchIntervalS: params.intervalS,
        model: defaultModel(),
        solve: makeSolver("exact", engine, params.timeLimitS),
        onProgress: (done, total) =>
          progress(
            index * total + done,
            params.fleetSizes.length * total,
            `Fleet of ${count} vehicles`,
          ),
      },
    );
    return { vehicles: count, ...summarizeReplay(replay) };
  });
  return { params, rows };
}

export type Job =
  | { kind: "batch"; params: BatchParams }
  | { kind: "replay"; params: ReplayParams }
  | { kind: "sweep"; params: SweepParams }
  | { kind: "benchmark"; params: BenchmarkParams };

export type WorkerMessage =
  | { id: number; type: "progress"; done: number; total: number; label: string }
  | { id: number; type: "result"; result: unknown }
  | { id: number; type: "error"; message: string };
