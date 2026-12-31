/** Fixed-window dispatch replay with vehicle state carried across cycles. */
import { buildRtvGraph } from "./graph";
import type { TravelTimeModel } from "./travel";
import {
  byId,
  emptyStats,
  nowMs,
  type GraphStats,
  type Point,
  type PoolSize,
  type RideRequest,
  type RiderMetrics,
  type RtvGraph,
  type SolveResult,
  type SolverStatus,
  type Stop,
  type Vehicle,
} from "./types";

export interface AssignmentRecord {
  dispatchTimeS: number;
  tripOptionId: string;
  vehicleId: string;
  vehicleStart: Point;
  requestIds: string[];
  stops: Stop[];
  metrics: Record<string, RiderMetrics>;
  costUnits: number;
  deadheadS: number;
  routeDriveS: number;
  vehicleFreeAtS: number;
}

export interface CycleRecord {
  dispatchTimeS: number;
  newRequests: number;
  expiredRequests: number;
  pendingRequests: number;
  assignedRequests: number;
  assignedTrips: number;
  selectedPooledTrips: number;
  tripOptions: number;
  feasibleEdges: number;
  solverStatus: SolverStatus;
  solverMs: number;
  graphBuildMs: number;
  stats: GraphStats;
}

export interface ReplayResult {
  requestCount: number;
  assignments: AssignmentRecord[];
  expiredRequestIds: string[];
  pendingRequestIds: string[];
  cycles: CycleRecord[];
  runtimeMs: number;
}

export interface ReplayOptions {
  dispatchIntervalS: number;
  model: TravelTimeModel;
  solve: (graph: RtvGraph) => SolveResult;
  waitBoundPruning?: boolean;
  cacheTravelTimes?: boolean;
  maxPoolSize?: PoolSize;
  onProgress?: (done: number, total: number) => void;
}

/**
 * New requests are batched until each dispatch tick. Requests not selected
 * stay pending until their wait deadline. Assigned routes are committed: the
 * vehicle is unavailable until its predicted final drop-off and then
 * reappears at that destination.
 */
export function simulateRollingDispatch(
  requests: readonly RideRequest[],
  vehicles: readonly Vehicle[],
  options: ReplayOptions,
): ReplayResult {
  const intervalS = options.dispatchIntervalS;
  if (intervalS <= 0) throw new Error("Dispatch interval must be positive");
  const ordered = [...requests].sort(
    (a, b) => a.requestTimeS - b.requestTimeS || byId(a.id, b.id),
  );
  const firstRequest = ordered[0];
  if (!firstRequest) {
    return {
      requestCount: 0,
      assignments: [],
      expiredRequestIds: [],
      pendingRequestIds: [],
      cycles: [],
      runtimeMs: 0,
    };
  }

  const started = nowMs();
  const fleet = new Map(vehicles.map((v) => [v.id, v]));
  const pending = new Map<string, RideRequest>();
  const expiredIds: string[] = [];
  const assignments: AssignmentRecord[] = [];
  const cycles: CycleRecord[] = [];
  let requestIndex = 0;

  const finalDeadlineS = ordered.reduce((max, r) => Math.max(max, r.requestTimeS + r.maxWaitS), 0);
  const firstDispatchS = firstRequest.requestTimeS + intervalS;
  const finalDispatchS = finalDeadlineS + intervalS;
  const totalTicks = Math.max(1, Math.floor((finalDispatchS - firstDispatchS) / intervalS) + 1);

  for (let tick = 0; ; tick += 1) {
    const dispatchTimeS = firstDispatchS + tick * intervalS;
    if (dispatchTimeS > finalDispatchS + 1e-9) break;
    if (options.onProgress && tick % 8 === 0) options.onProgress(tick, totalTicks);

    let newRequests = 0;
    for (;;) {
      const next = ordered[requestIndex];
      if (!next || next.requestTimeS > dispatchTimeS) break;
      pending.set(next.id, next);
      newRequests += 1;
      requestIndex += 1;
    }

    const wasPending = pending.size > 0;
    let expiredRequests = 0;
    for (const [id, request] of [...pending]) {
      if (dispatchTimeS > request.requestTimeS + request.maxWaitS) {
        pending.delete(id);
        expiredIds.push(id);
        expiredRequests += 1;
      }
    }
    if (newRequests === 0 && !wasPending) continue;

    const active = [...pending.values()];
    const graphStarted = nowMs();
    const graph = buildRtvGraph(active, [...fleet.values()], options.model, {
      dispatchTimeS,
      waitBoundPruning: options.waitBoundPruning ?? true,
      cacheTravelTimes: options.cacheTravelTimes ?? true,
      ...(options.maxPoolSize ? { maxPoolSize: options.maxPoolSize } : {}),
    });
    const graphBuildMs = nowMs() - graphStarted;

    if (active.length === 0) {
      cycles.push({
        dispatchTimeS,
        newRequests,
        expiredRequests,
        pendingRequests: 0,
        assignedRequests: 0,
        assignedTrips: 0,
        selectedPooledTrips: 0,
        tripOptions: 0,
        feasibleEdges: 0,
        solverStatus: "NO_PENDING",
        solverMs: 0,
        graphBuildMs,
        stats: graph.stats,
      });
      continue;
    }

    const result = options.solve(graph);
    const optionById = new Map(graph.tripOptions.map((o) => [o.id, o]));
    const candidateByEdge = new Map(
      graph.candidates.map((c) => [`${c.tripOptionId}|${c.vehicleId}`, c]),
    );
    let assignedRequests = 0;
    let selectedPooledTrips = 0;
    for (const selected of result.assignments) {
      const option = optionById.get(selected.tripOptionId);
      const candidate = candidateByEdge.get(`${selected.tripOptionId}|${selected.vehicleId}`);
      const vehicle = fleet.get(selected.vehicleId);
      const finalStop = option?.stops[option.stops.length - 1];
      if (!option || !candidate || !vehicle || !finalStop) {
        throw new Error("Solver returned an assignment outside the candidate graph");
      }
      if (option.requestIds.length > 1) selectedPooledTrips += 1;
      assignedRequests += option.requestIds.length;
      for (const id of option.requestIds) pending.delete(id);
      const vehicleFreeAtS = Math.max(...Object.values(candidate.metrics).map((m) => m.dropoffTimeS));
      fleet.set(vehicle.id, { ...vehicle, location: finalStop.location, availableAtS: vehicleFreeAtS });
      assignments.push({
        dispatchTimeS,
        tripOptionId: option.id,
        vehicleId: vehicle.id,
        vehicleStart: vehicle.location,
        requestIds: option.requestIds,
        stops: option.stops,
        metrics: candidate.metrics,
        costUnits: candidate.costUnits,
        deadheadS: candidate.deadheadS,
        routeDriveS: candidate.routeDriveS,
        vehicleFreeAtS,
      });
    }
    cycles.push({
      dispatchTimeS,
      newRequests,
      expiredRequests,
      pendingRequests: pending.size,
      assignedRequests,
      assignedTrips: result.assignments.length,
      selectedPooledTrips,
      tripOptions: graph.tripOptions.length,
      feasibleEdges: graph.candidates.length,
      solverStatus: result.status,
      solverMs: result.runtimeMs,
      graphBuildMs,
      stats: graph.stats,
    });
  }

  return {
    requestCount: ordered.length,
    assignments,
    expiredRequestIds: expiredIds.sort(byId),
    pendingRequestIds: [...pending.keys()].sort(byId),
    cycles,
    runtimeMs: nowMs() - started,
  };
}

export interface ReplaySummary {
  requestCount: number;
  servedRequests: number;
  serviceRate: number;
  expiredRequests: number;
  pooledTrips: number;
  /** Pooled trips that carry three or four requests. */
  largePoolTrips: number;
  pooledRequestRate: number;
  meanWaitS: number | null;
  p95WaitS: number | null;
  meanDetourS: number | null;
  totalCostUnits: number;
  graphBuildMs: number;
  solverMs: number;
  runtimeMs: number;
  dispatchCycles: number;
  unprovenCycles: number;
  feasiblePoolOptionsObserved: number;
  feasiblePoolEdgesObserved: number;
  cyclesWithFeasiblePools: number;
  cyclesWithPoolsButNoneSelected: number;
  stats: GraphStats;
}

const mean = (values: number[]) =>
  values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null;

export function p95(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(0.95 * (sorted.length - 1))] ?? null;
}

export function summarizeReplay(result: ReplayResult): ReplaySummary {
  const waits: number[] = [];
  const detours: number[] = [];
  let served = 0;
  let pooledRequests = 0;
  let pooledTrips = 0;
  let largePoolTrips = 0;
  let totalCostUnits = 0;
  for (const assignment of result.assignments) {
    served += assignment.requestIds.length;
    totalCostUnits += assignment.costUnits;
    if (assignment.requestIds.length > 1) {
      pooledTrips += 1;
      if (assignment.requestIds.length > 2) largePoolTrips += 1;
      pooledRequests += assignment.requestIds.length;
    }
    for (const metrics of Object.values(assignment.metrics)) {
      waits.push(metrics.waitS);
      detours.push(metrics.detourS);
    }
  }
  const stats: GraphStats = emptyStats();
  let graphBuildMs = 0;
  let solverMs = 0;
  let unprovenCycles = 0;
  let cyclesWithFeasiblePools = 0;
  let cyclesWithPoolsButNoneSelected = 0;
  for (const cycle of result.cycles) {
    graphBuildMs += cycle.graphBuildMs;
    solverMs += cycle.solverMs;
    if (cycle.solverStatus === "FEASIBLE") unprovenCycles += 1;
    if (cycle.stats.feasiblePooledOptions > 0) {
      cyclesWithFeasiblePools += 1;
      if (cycle.selectedPooledTrips === 0) cyclesWithPoolsButNoneSelected += 1;
    }
    for (const key of Object.keys(stats) as (keyof GraphStats)[]) {
      stats[key] += cycle.stats[key];
    }
  }
  return {
    requestCount: result.requestCount,
    servedRequests: served,
    serviceRate: result.requestCount > 0 ? served / result.requestCount : 1,
    expiredRequests: result.expiredRequestIds.length,
    pooledTrips,
    largePoolTrips,
    pooledRequestRate: served > 0 ? pooledRequests / served : 0,
    meanWaitS: mean(waits),
    p95WaitS: p95(waits),
    meanDetourS: mean(detours),
    totalCostUnits,
    graphBuildMs,
    solverMs,
    runtimeMs: result.runtimeMs,
    dispatchCycles: result.cycles.length,
    unprovenCycles,
    feasiblePoolOptionsObserved: stats.feasiblePooledOptions,
    feasiblePoolEdgesObserved: stats.feasiblePooledEdges,
    cyclesWithFeasiblePools,
    cyclesWithPoolsButNoneSelected,
    stats,
  };
}
