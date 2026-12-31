/** Enumerate feasible solo and two-request trip options (the RTV graph). */
import { TravelTimeModel } from "./travel";
import {
  byId,
  emptyStats,
  type Candidate,
  type Point,
  type RideRequest,
  type RiderMetrics,
  type RtvGraph,
  type Stop,
  type StopAction,
  type TripOption,
  type Vehicle,
} from "./types";

type Label = "a" | "b";
type PairOrder = readonly (readonly [Label, StopAction])[];

const PAIR_ORDERS: readonly PairOrder[] = [
  [["a", "pickup"], ["b", "pickup"], ["a", "dropoff"], ["b", "dropoff"]],
  [["a", "pickup"], ["b", "pickup"], ["b", "dropoff"], ["a", "dropoff"]],
  [["b", "pickup"], ["a", "pickup"], ["a", "dropoff"], ["b", "dropoff"]],
  [["b", "pickup"], ["a", "pickup"], ["b", "dropoff"], ["a", "dropoff"]],
];

const EPS = 1e-9;

interface FirstPickupState {
  firstLegS: number;
  pickupTimeS: number;
  waitS: number;
}

export interface BuildGraphOptions {
  dispatchTimeS?: number;
  waitCostWeight?: number;
  detourCostWeight?: number;
  waitBoundPruning?: boolean;
  cacheTravelTimes?: boolean;
}

const pointKey = (p: Point) => `${p[0]},${p[1]}`;

function soloOption(request: RideRequest): TripOption {
  return {
    id: `solo-${request.id}`,
    requestIds: [request.id],
    stops: [
      { requestId: request.id, action: "pickup", location: request.origin },
      { requestId: request.id, action: "dropoff", location: request.destination },
    ],
  };
}

function pairOption(
  first: RideRequest,
  second: RideRequest,
  orderIndex: number,
  order: PairOrder,
): TripOption {
  const stops: Stop[] = order.map(([label, action]) => {
    const request = label === "a" ? first : second;
    return {
      requestId: request.id,
      action,
      location: action === "pickup" ? request.origin : request.destination,
    };
  });
  return {
    id: `pool-${first.id}-${second.id}-order-${orderIndex}`,
    requestIds: [first.id, second.id],
    stops,
  };
}

export function buildRtvGraph(
  requests: readonly RideRequest[],
  vehicles: readonly Vehicle[],
  model: TravelTimeModel,
  options: BuildGraphOptions = {},
): RtvGraph {
  const waitCostWeight = options.waitCostWeight ?? 1;
  const detourCostWeight = options.detourCostWeight ?? 1;
  const waitBoundPruning = options.waitBoundPruning ?? true;
  const cacheTravelTimes = options.cacheTravelTimes ?? true;
  const dispatchTimeS =
    options.dispatchTimeS ?? requests.reduce((max, r) => Math.max(max, r.requestTimeS), 0);

  const activeRequests = requests
    .filter((r) => r.requestTimeS <= dispatchTimeS)
    .sort((a, b) => a.requestTimeS - b.requestTimeS || byId(a.id, b.id));
  const activeVehicles = vehicles
    .filter((v) => v.availableAtS <= dispatchTimeS)
    .sort((a, b) => byId(a.id, b.id));

  if (new Set(activeRequests.map((r) => r.id)).size !== activeRequests.length) {
    throw new Error("Request IDs must be unique");
  }
  if (new Set(activeVehicles.map((v) => v.id)).size !== activeVehicles.length) {
    throw new Error("Vehicle IDs must be unique");
  }

  const stats = emptyStats();
  const base = { requests: activeRequests, vehicles: activeVehicles };
  if (activeRequests.length === 0) {
    return { ...base, tripOptions: [], candidates: [], stats };
  }
  stats.pairOrderCount =
    (PAIR_ORDERS.length * activeRequests.length * (activeRequests.length - 1)) / 2;
  if (activeVehicles.length === 0) {
    stats.pairOrdersEvaluated = stats.pairOrderCount;
    stats.withoutFirstPickupVehicle = stats.pairOrderCount;
    return { ...base, tripOptions: [], candidates: [], stats };
  }

  const requestById = new Map(activeRequests.map((r) => [r.id, r]));
  const maxCapacity = Math.max(...activeVehicles.map((v) => v.capacity));
  const optionById = new Map<string, TripOption>();
  const candidates: Candidate[] = [];
  const travelCache = new Map<string, number>();
  const lowerBoundCache = new Map<string, number>();
  const firstPickupCache = new Map<string, { vehicle: Vehicle; state: FirstPickupState }[]>();

  const travelTime = (origin: Point, destination: Point): number => {
    if (!cacheTravelTimes) {
      stats.travelCacheMisses += 1;
      return model.travelTimeS(origin, destination);
    }
    const key = `${pointKey(origin)}|${pointKey(destination)}`;
    const cached = travelCache.get(key);
    if (cached !== undefined) {
      stats.travelCacheHits += 1;
      return cached;
    }
    const value = model.travelTimeS(origin, destination);
    travelCache.set(key, value);
    stats.travelCacheMisses += 1;
    return value;
  };

  const minimumLegTime = (origin: Point, destination: Point): number => {
    const key = `${pointKey(origin)}|${pointKey(destination)}`;
    let value = lowerBoundCache.get(key);
    if (value === undefined) {
      value = model.minimumTravelTimeS(origin, destination);
      lowerBoundCache.set(key, value);
    }
    return value;
  };

  const firstPickupVehicles = (request: RideRequest) => {
    const cached = firstPickupCache.get(request.id);
    if (cached) return cached;
    const eligible: { vehicle: Vehicle; state: FirstPickupState }[] = [];
    for (const vehicle of activeVehicles) {
      if (request.partySize > vehicle.capacity) continue;
      const startTimeS = Math.max(dispatchTimeS, vehicle.availableAtS);
      const firstLegS = travelTime(vehicle.location, request.origin);
      const pickupTimeS = Math.max(startTimeS + firstLegS, request.requestTimeS);
      const waitS = pickupTimeS - request.requestTimeS;
      if (waitS > request.maxWaitS + EPS) continue;
      eligible.push({ vehicle, state: { firstLegS, pickupTimeS, waitS } });
    }
    firstPickupCache.set(request.id, eligible);
    return eligible;
  };

  const evaluate = (
    option: TripOption,
    vehicle: Vehicle,
    first: FirstPickupState,
  ): Candidate | null => {
    const firstStop = option.stops[0];
    if (!firstStop) return null;
    const firstRequest = requestById.get(firstStop.requestId);
    if (!firstRequest) return null;

    let location = firstStop.location;
    let clockS = first.pickupTimeS;
    let driveS = first.firstLegS;
    const deadheadS = first.firstLegS;
    let load = firstRequest.partySize;
    const pickupTimes = new Map<string, number>([[firstRequest.id, first.pickupTimeS]]);
    const dropoffTimes = new Map<string, number>();
    const waits = new Map<string, number>([[firstRequest.id, first.waitS]]);

    for (let index = 1; index < option.stops.length; index += 1) {
      const stop = option.stops[index];
      if (!stop) return null;
      const request = requestById.get(stop.requestId);
      if (!request) return null;
      const legS = travelTime(location, stop.location);
      if (!Number.isFinite(legS) || legS < 0) return null;
      clockS += legS;
      driveS += legS;
      if (stop.action === "pickup") {
        if (pickupTimes.has(stop.requestId)) return null;
        const eventTime = Math.max(clockS, request.requestTimeS);
        const waitS = eventTime - request.requestTimeS;
        if (waitS > request.maxWaitS + EPS) return null;
        clockS = eventTime;
        load += request.partySize;
        if (load > vehicle.capacity) return null;
        pickupTimes.set(stop.requestId, clockS);
        waits.set(stop.requestId, waitS);
      } else {
        if (!pickupTimes.has(stop.requestId) || dropoffTimes.has(stop.requestId)) return null;
        load -= request.partySize;
        if (load < 0) return null;
        dropoffTimes.set(stop.requestId, clockS);
      }
      location = stop.location;
    }

    const metrics: Record<string, RiderMetrics> = {};
    let detourSumS = 0;
    let waitSumS = 0;
    for (const requestId of option.requestIds) {
      const request = requestById.get(requestId);
      const pickupTimeS = pickupTimes.get(requestId);
      const dropoffTimeS = dropoffTimes.get(requestId);
      const waitS = waits.get(requestId);
      if (!request || pickupTimeS === undefined || dropoffTimeS === undefined || waitS === undefined) {
        return null;
      }
      const soloTimeS = travelTime(request.origin, request.destination);
      if (!Number.isFinite(soloTimeS) || soloTimeS < 0) return null;
      const pooledTimeS = dropoffTimeS - pickupTimeS;
      const detourS = Math.max(0, pooledTimeS - soloTimeS);
      const detourRatio = Math.max(1, pooledTimeS / Math.max(soloTimeS, 1));
      if (detourS > request.maxDetourS + EPS) return null;
      if (detourRatio > request.maxDetourRatio + EPS) return null;
      metrics[requestId] = {
        waitS,
        soloTimeS,
        pooledTimeS,
        detourS,
        detourRatio,
        pickupTimeS,
        dropoffTimeS,
      };
      detourSumS += detourS;
      waitSumS += waitS;
    }

    const routeDriveS = Math.max(0, driveS - deadheadS);
    const weighted =
      deadheadS + routeDriveS + waitCostWeight * waitSumS + detourCostWeight * detourSumS;
    return {
      tripOptionId: option.id,
      vehicleId: vehicle.id,
      costUnits: Math.max(0, Math.round(weighted)),
      deadheadS,
      routeDriveS,
      metrics,
    };
  };

  type Outcome = "feasible" | "no_first_pickup_vehicle" | "no_combined_capacity_vehicle" | "no_feasible_route";

  const addOption = (option: TripOption): Outcome => {
    const firstStop = option.stops[0];
    const firstRequest = firstStop ? requestById.get(firstStop.requestId) : undefined;
    if (!firstRequest) return "no_feasible_route";
    const isPair = option.requestIds.length === 2;
    const partySize = option.requestIds.reduce(
      (sum, id) => sum + (requestById.get(id)?.partySize ?? 0),
      0,
    );
    const eligible = firstPickupVehicles(firstRequest);
    if (eligible.length === 0) return "no_first_pickup_vehicle";
    const capacityEligible = eligible.filter((e) => !isPair || e.vehicle.capacity >= partySize);
    if (capacityEligible.length === 0) return "no_combined_capacity_vehicle";
    let found = false;
    for (const { vehicle, state } of capacityEligible) {
      const candidate = evaluate(option, vehicle, state);
      if (candidate) {
        candidates.push(candidate);
        found = true;
      }
    }
    if (!found) return "no_feasible_route";
    optionById.set(option.id, option);
    return "feasible";
  };

  for (const request of activeRequests) addOption(soloOption(request));

  const sortedById = [...activeRequests].sort((a, b) => byId(a.id, b.id));
  for (let i = 0; i < sortedById.length; i += 1) {
    for (let j = i + 1; j < sortedById.length; j += 1) {
      const first = sortedById[i];
      const second = sortedById[j];
      if (!first || !second) continue;
      if (first.partySize + second.partySize > maxCapacity) {
        stats.capacityPruned += PAIR_ORDERS.length;
        continue;
      }
      const firstToSecondMin = waitBoundPruning ? minimumLegTime(first.origin, second.origin) : 0;
      const secondToFirstMin = waitBoundPruning ? minimumLegTime(second.origin, first.origin) : 0;

      PAIR_ORDERS.forEach((order, index) => {
        if (waitBoundPruning) {
          const startsWithA = order[0]?.[0] === "a";
          const firstPickup = startsWithA ? first : second;
          const secondPickup = startsWithA ? second : first;
          const legMin = startsWithA ? firstToSecondMin : secondToFirstMin;
          const earliestFirst = Math.max(dispatchTimeS, firstPickup.requestTimeS);
          const firstWaitLb = earliestFirst - firstPickup.requestTimeS;
          const secondWaitLb =
            Math.max(earliestFirst + legMin, secondPickup.requestTimeS) - secondPickup.requestTimeS;
          if (
            firstWaitLb > firstPickup.maxWaitS + EPS ||
            secondWaitLb > secondPickup.maxWaitS + EPS
          ) {
            stats.waitBoundPruned += 1;
            return;
          }
        }
        stats.pairOrdersEvaluated += 1;
        const outcome = addOption(pairOption(first, second, index + 1, order));
        if (outcome === "no_first_pickup_vehicle") stats.withoutFirstPickupVehicle += 1;
        else if (outcome === "no_combined_capacity_vehicle") stats.withoutCombinedCapacityVehicle += 1;
        else if (outcome === "no_feasible_route") stats.withoutFeasibleRoute += 1;
        else stats.withFeasibleRoute += 1;
      });
    }
  }

  const tripOptions = [...optionById.values()].sort((a, b) => byId(a.id, b.id));
  candidates.sort(
    (a, b) => byId(a.tripOptionId, b.tripOptionId) || byId(a.vehicleId, b.vehicleId),
  );
  const pooledIds = new Set(tripOptions.filter((o) => o.requestIds.length > 1).map((o) => o.id));
  stats.feasiblePooledOptions = pooledIds.size;
  stats.feasiblePooledEdges = candidates.filter((c) => pooledIds.has(c.tripOptionId)).length;

  return { ...base, tripOptions, candidates, stats };
}
