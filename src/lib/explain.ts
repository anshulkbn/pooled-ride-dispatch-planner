/**
 * What the AI explanation is allowed to see: bounded numbers and fixed labels
 * taken from a finished run. No free text, so the endpoint cannot be used as a
 * general-purpose prompt.
 */
import { z } from "zod";

import type { BatchResult, ReplayJobResult } from "./dispatch/jobs";
import { DEFAULTS } from "./dispatch/types";

const count = z.number().int().min(0).max(1_000_000);
const amount = z.number().min(0).max(1e12);
const optionalAmount = amount.nullable();
const rate = z.number().min(0).max(1);

const batchFacts = z.object({
  kind: z.literal("batch"),
  requests: count,
  vehicles: count,
  vehicleCapacity: count,
  maxWaitS: amount,
  maxDetourRatio: amount,
  served: count,
  unserved: count,
  largestPoolAllowed: count,
  soloTrips: count,
  pooledTrips: count,
  tripsWithThreeOrFourRequests: count,
  meanWaitS: optionalAmount,
  longestWaitS: optionalAmount,
  meanDetourS: optionalAmount,
  totalDeadheadS: amount,
  totalCostUnits: amount,
  solverStatus: z.enum(["OPTIMAL", "FEASIBLE", "NO_PENDING"]),
  optimalityProven: z.boolean(),
  solverMs: amount,
  graphBuildMs: amount,
  tripOptions: count,
  feasibleVehicleTripEdges: count,
  feasiblePooledOptions: count,
  feasibleSetsOfThreeRequests: count,
  feasibleSetsOfFourRequests: count,
  pairOrdersConsidered: count,
  pairOrdersPrunedByWaitBound: count,
  pairOrdersWithoutFeasibleRoute: count,
});

const replayRunFacts = z.object({
  solver: z.enum(["exact", "greedy"]),
  served: count,
  serviceRate: rate,
  expired: count,
  pooledTrips: count,
  tripsWithThreeOrFourRequests: count,
  pooledRequestRate: rate,
  meanWaitS: optionalAmount,
  p95WaitS: optionalAmount,
  meanDetourS: optionalAmount,
  totalCostUnits: amount,
  solverMs: amount,
  graphBuildMs: amount,
  dispatchWindows: count,
  windowsThatHitTimeLimit: count.nullable(),
  windowsWithFeasiblePools: count,
  windowsWithPoolsButNoneSelected: count,
});

const replayFacts = z.object({
  kind: z.literal("replay"),
  requests: count,
  vehicles: count,
  demandHorizonS: amount,
  dispatchIntervalS: amount,
  maxWaitS: amount,
  maxDetourRatio: amount,
  solverTimeLimitS: amount,
  largestPoolAllowed: count,
  runs: z.array(replayRunFacts).min(1).max(2),
});

const fleetFacts = z.object({
  kind: z.literal("fleet"),
  demand: z.enum(["synthetic", "tlc"]),
  requests: count,
  vehicleCapacity: count,
  dispatchIntervalS: amount,
  maxWaitS: amount,
  maxDetourRatio: amount,
  scenarios: z
    .array(
      z.object({
        vehicles: count,
        served: count,
        serviceRate: rate,
        expired: count,
        pooledTrips: count,
        meanWaitS: optionalAmount,
        totalCostUnits: amount,
        solverMs: amount,
        feasiblePoolOptions: count.nullable(),
      }),
    )
    .min(1)
    .max(12),
});

export const explainInputSchema = z.discriminatedUnion("kind", [
  batchFacts,
  replayFacts,
  fleetFacts,
]);

export type ExplainInput = z.infer<typeof explainInputSchema>;
export type FleetFacts = z.infer<typeof fleetFacts>;

export interface Explanation {
  headline: string;
  points: string[];
  takeaway: string;
}

export type ExplainResult = { ok: true; explanation: Explanation } | { ok: false; error: string };

/** One decimal is plenty for seconds, milliseconds and cost units in prose. */
const r1 = (value: number) => Math.round(value * 10) / 10;
const r1OrNull = (value: number | null) => (value === null ? null : r1(value));
const r3 = (value: number) => Math.round(value * 1000) / 1000;

const meanOrNull = (values: number[]) =>
  values.length > 0 ? r1(values.reduce((sum, v) => sum + v, 0) / values.length) : null;

export function batchFactsFrom(result: BatchResult): ExplainInput {
  const metrics = result.assignments.flatMap((a) => Object.values(a.metrics));
  const first = result.requests[0];
  return {
    kind: "batch",
    requests: result.requests.length,
    vehicles: result.vehicles.length,
    vehicleCapacity: result.vehicles[0]?.capacity ?? DEFAULTS.vehicleCapacity,
    maxWaitS: first?.maxWaitS ?? DEFAULTS.maxWaitS,
    maxDetourRatio: first?.maxDetourRatio ?? DEFAULTS.maxDetourRatio,
    served: result.servedRequests,
    unserved: result.unservedRequestIds.length,
    largestPoolAllowed: result.maxPoolSize,
    soloTrips: result.assignments.filter((a) => a.requestIds.length === 1).length,
    pooledTrips: result.assignments.filter((a) => a.requestIds.length > 1).length,
    tripsWithThreeOrFourRequests: result.assignments.filter((a) => a.requestIds.length > 2).length,
    meanWaitS: meanOrNull(metrics.map((m) => m.waitS)),
    longestWaitS: metrics.length > 0 ? r1(Math.max(...metrics.map((m) => m.waitS))) : null,
    meanDetourS: meanOrNull(metrics.map((m) => m.detourS)),
    totalDeadheadS: r1(result.assignments.reduce((sum, a) => sum + a.deadheadS, 0)),
    totalCostUnits: r1(result.totalCostUnits),
    solverStatus: result.status,
    optimalityProven: result.optimalityProven,
    solverMs: r1(result.solverMs),
    graphBuildMs: r1(result.graphBuildMs),
    tripOptions: result.tripOptionCount,
    feasibleVehicleTripEdges: result.feasibleEdgeCount,
    feasiblePooledOptions: result.stats.feasiblePooledOptions,
    feasibleSetsOfThreeRequests: result.stats.feasiblePoolsOfThree,
    feasibleSetsOfFourRequests: result.stats.feasiblePoolsOfFour,
    pairOrdersConsidered: result.stats.pairOrderCount,
    pairOrdersPrunedByWaitBound: result.stats.waitBoundPruned,
    pairOrdersWithoutFeasibleRoute: result.stats.withoutFeasibleRoute,
  };
}

export function replayFactsFrom(result: ReplayJobResult): ExplainInput {
  const p = result.params;
  return {
    kind: "replay",
    requests: result.requests.length,
    vehicles: result.vehicles.length,
    demandHorizonS: p.horizonS,
    dispatchIntervalS: p.intervalS,
    maxWaitS: p.maxWaitS,
    maxDetourRatio: p.maxDetourRatio,
    solverTimeLimitS: p.timeLimitS,
    largestPoolAllowed: p.maxPoolSize,
    runs: result.runs.slice(0, 2).map(({ backend, summary: s }) => ({
      solver: backend,
      served: s.servedRequests,
      serviceRate: r3(s.serviceRate),
      expired: s.expiredRequests,
      pooledTrips: s.pooledTrips,
      tripsWithThreeOrFourRequests: s.largePoolTrips,
      pooledRequestRate: r3(s.pooledRequestRate),
      meanWaitS: r1OrNull(s.meanWaitS),
      p95WaitS: r1OrNull(s.p95WaitS),
      meanDetourS: r1OrNull(s.meanDetourS),
      totalCostUnits: r1(s.totalCostUnits),
      solverMs: r1(s.solverMs),
      graphBuildMs: r1(s.graphBuildMs),
      dispatchWindows: s.dispatchCycles,
      // The greedy heuristic never proves optimality, so the count means nothing for it.
      windowsThatHitTimeLimit: backend === "exact" ? s.unprovenCycles : null,
      windowsWithFeasiblePools: s.cyclesWithFeasiblePools,
      windowsWithPoolsButNoneSelected: s.cyclesWithPoolsButNoneSelected,
    })),
  };
}

export type FleetContext = Omit<FleetFacts, "kind" | "scenarios">;

export interface FleetScenario {
  vehicles: number;
  servedRequests: number;
  serviceRate: number;
  expiredRequests: number;
  pooledTrips: number;
  meanWaitS: number | null;
  totalCostUnits: number;
  solverMs: number;
  pooling?: { feasibleOptions: number };
}

export function fleetFactsFrom(context: FleetContext, rows: FleetScenario[]): ExplainInput {
  return {
    kind: "fleet",
    ...context,
    scenarios: rows.slice(0, 12).map((row) => ({
      vehicles: row.vehicles,
      served: row.servedRequests,
      serviceRate: r3(row.serviceRate),
      expired: row.expiredRequests,
      pooledTrips: row.pooledTrips,
      meanWaitS: r1OrNull(row.meanWaitS),
      totalCostUnits: r1(row.totalCostUnits),
      solverMs: r1(row.solverMs),
      feasiblePoolOptions: row.pooling?.feasibleOptions ?? null,
    })),
  };
}
