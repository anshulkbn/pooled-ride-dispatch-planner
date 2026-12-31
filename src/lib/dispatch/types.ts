/** Shared models for the dispatch engine (ported from the Python project). */

export type Point = readonly [lon: number, lat: number];
export type StopAction = "pickup" | "dropoff";

export interface RideRequest {
  id: string;
  requestTimeS: number;
  origin: Point;
  destination: Point;
  partySize: number;
  maxWaitS: number;
  maxDetourRatio: number;
  maxDetourS: number;
}

export interface Vehicle {
  id: string;
  location: Point;
  capacity: number;
  availableAtS: number;
}

export interface Stop {
  requestId: string;
  action: StopAction;
  location: Point;
}

export interface TripOption {
  id: string;
  requestIds: string[];
  stops: Stop[];
}

export interface RiderMetrics {
  waitS: number;
  soloTimeS: number;
  pooledTimeS: number;
  detourS: number;
  detourRatio: number;
  pickupTimeS: number;
  dropoffTimeS: number;
}

export interface Candidate {
  tripOptionId: string;
  vehicleId: string;
  costUnits: number;
  deadheadS: number;
  routeDriveS: number;
  metrics: Record<string, RiderMetrics>;
}

export interface GraphStats {
  pairOrderCount: number;
  pairOrdersEvaluated: number;
  waitBoundPruned: number;
  capacityPruned: number;
  withoutFirstPickupVehicle: number;
  withoutCombinedCapacityVehicle: number;
  withoutFeasibleRoute: number;
  withFeasibleRoute: number;
  feasiblePooledOptions: number;
  feasiblePooledEdges: number;
  /** Request sets of three or four whose every smaller sub-pool was feasible, so routes were searched. */
  largerPoolSetsEvaluated: number;
  /** Sets of three / four requests with at least one vehicle that can carry them together. */
  feasiblePoolsOfThree: number;
  feasiblePoolsOfFour: number;
  travelCacheHits: number;
  travelCacheMisses: number;
}

export interface RtvGraph {
  requests: RideRequest[];
  vehicles: Vehicle[];
  tripOptions: TripOption[];
  candidates: Candidate[];
  stats: GraphStats;
}

export type SolverStatus = "OPTIMAL" | "FEASIBLE" | "NO_PENDING";
/** Most requests one vehicle may carry together. */
export type PoolSize = 2 | 3 | 4;
export type SolverBackend = "exact" | "greedy";

export interface SelectedAssignment {
  tripOptionId: string;
  vehicleId: string;
}

export interface SolveResult {
  status: SolverStatus;
  assignments: SelectedAssignment[];
  unservedRequestIds: string[];
  servedRequests: number;
  totalCostUnits: number;
  runtimeMs: number;
  optimalityProven: boolean;
}

export interface TravelModelConfig {
  averageSpeedMps: number;
  roadCircuity: number;
}

export const DEFAULTS = {
  vehicleCapacity: 4,
  maxPoolSize: 4,
  maxWaitS: 300,
  maxDetourRatio: 1.2,
  maxDetourS: 300,
  averageSpeedMps: 6.5,
  roadCircuity: 1.3,
  batchHorizonS: 30,
  replayHorizonS: 1800,
  dispatchIntervalS: 30,
  seed: 7,
  timeLimitS: 30,
} as const;

export function emptyStats(): GraphStats {
  return {
    pairOrderCount: 0,
    pairOrdersEvaluated: 0,
    waitBoundPruned: 0,
    capacityPruned: 0,
    withoutFirstPickupVehicle: 0,
    withoutCombinedCapacityVehicle: 0,
    withoutFeasibleRoute: 0,
    withFeasibleRoute: 0,
    feasiblePooledOptions: 0,
    feasiblePooledEdges: 0,
    largerPoolSetsEvaluated: 0,
    feasiblePoolsOfThree: 0,
    feasiblePoolsOfFour: 0,
    travelCacheHits: 0,
    travelCacheMisses: 0,
  };
}

export const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const nowMs = (): number =>
  typeof performance !== "undefined" ? performance.now() : Date.now();
