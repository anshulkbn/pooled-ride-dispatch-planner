// @vitest-environment node
import loadHighs from "highs";
import { beforeAll, describe, expect, it } from "vitest";

import { runBenchmark } from "@/lib/dispatch/benchmark";
import { buildRtvGraph } from "@/lib/dispatch/graph";
import { simulateRollingDispatch, summarizeReplay } from "@/lib/dispatch/replay";
import { solveExact, solveGreedy, type MipEngine } from "@/lib/dispatch/solver";
import { generateRequests, generateVehicles } from "@/lib/dispatch/synthetic";
import { TravelTimeModel } from "@/lib/dispatch/travel";
import { emptyStats, type RideRequest, type RtvGraph, type Vehicle } from "@/lib/dispatch/types";

const model = new TravelTimeModel({ averageSpeedMps: 6.5, roadCircuity: 1.3 });
let engine: MipEngine;

beforeAll(async () => {
  engine = (await loadHighs()) as unknown as MipEngine;
});

const request = (id: string, overrides: Partial<RideRequest> = {}): RideRequest => ({
  id,
  requestTimeS: 0,
  origin: [-73.9855, 40.758],
  destination: [-73.9442, 40.6782],
  partySize: 1,
  maxWaitS: 300,
  maxDetourRatio: 1.2,
  maxDetourS: 300,
  ...overrides,
});
const vehicle = (id: string, overrides: Partial<Vehicle> = {}): Vehicle => ({
  id,
  location: [-73.985, 40.7575],
  capacity: 4,
  availableAtS: 0,
  ...overrides,
});

/** Brute force: best (served, -cost) over every valid subset of candidates. */
function bruteForce(graph: RtvGraph) {
  const requestsOf = new Map(graph.tripOptions.map((o) => [o.id, o.requestIds]));
  let best = { served: 0, cost: 0 };
  const visit = (i: number, vehicles: Set<string>, requests: Set<string>, cost: number) => {
    if (requests.size > best.served || (requests.size === best.served && cost < best.cost)) {
      best = { served: requests.size, cost };
    }
    for (let j = i; j < graph.candidates.length; j += 1) {
      const c = graph.candidates[j];
      if (!c) continue;
      const ids = requestsOf.get(c.tripOptionId) ?? [];
      if (vehicles.has(c.vehicleId) || ids.some((id) => requests.has(id))) continue;
      visit(j + 1, new Set([...vehicles, c.vehicleId]), new Set([...requests, ...ids]), cost + c.costUnits);
    }
  };
  visit(0, new Set(), new Set(), 0);
  return best;
}

describe("RTV graph feasibility rules", () => {
  it("pools two riders on the same corridor and reports zero-detour metrics within limits", () => {
    const graph = buildRtvGraph(
      [request("r1"), request("r2", { origin: [-73.9854, 40.7579], destination: [-73.9443, 40.6783] })],
      [vehicle("v1")],
      model,
      { dispatchTimeS: 0 },
    );
    expect(graph.stats.feasiblePooledOptions).toBeGreaterThan(0);
    for (const candidate of graph.candidates) {
      for (const metrics of Object.values(candidate.metrics)) {
        expect(metrics.waitS).toBeLessThanOrEqual(300 + 1e-9);
        expect(metrics.detourS).toBeLessThanOrEqual(300 + 1e-9);
        expect(metrics.detourRatio).toBeLessThanOrEqual(1.2 + 1e-9);
      }
    }
  });

  it("rejects a vehicle that cannot reach the pickup within the maximum wait", () => {
    const graph = buildRtvGraph([request("r1")], [vehicle("v1", { location: [-73.7781, 40.6413] })], model, {
      dispatchTimeS: 0,
    });
    expect(graph.candidates).toHaveLength(0);
  });

  it("never pools parties that exceed vehicle capacity", () => {
    const graph = buildRtvGraph(
      [request("r1", { partySize: 3 }), request("r2", { partySize: 2 })],
      [vehicle("v1")],
      model,
      { dispatchTimeS: 0 },
    );
    expect(graph.stats.capacityPruned).toBe(4);
    expect(graph.tripOptions.every((o) => o.requestIds.length === 1)).toBe(true);
  });

  it("wait-bound pruning does not change the feasible graph", () => {
    const requests = generateRequests(24, { seed: 3, horizonS: 30, maxWaitS: 300, maxDetourRatio: 1.2, maxDetourS: 300 });
    const vehicles = generateVehicles(10, 7, 4);
    const pruned = buildRtvGraph(requests, vehicles, model, { waitBoundPruning: true });
    const full = buildRtvGraph(requests, vehicles, model, { waitBoundPruning: false });
    expect(pruned.candidates.map((c) => [c.tripOptionId, c.vehicleId, c.costUnits])).toEqual(
      full.candidates.map((c) => [c.tripOptionId, c.vehicleId, c.costUnits]),
    );
  });
});

describe("pools of three and four requests", () => {
  /** Every pickup order then every drop-off order, with no sub-pool pruning. */
  const permutations = <T,>(items: T[]): T[][] =>
    items.length <= 1
      ? [items]
      : items.flatMap((item, i) =>
          permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
        );
  const cheapestRoute = (members: RideRequest[], v: Vehicle): number | null => {
    if (members.reduce((sum, r) => sum + r.partySize, 0) > v.capacity) return null;
    let best: number | null = null;
    for (const pickups of permutations(members)) {
      for (const dropoffs of permutations(members)) {
        let at = v.location;
        let clock = 0;
        let cost = 0;
        let ok = true;
        const pickedAt = new Map<string, number>();
        for (const r of pickups) {
          const leg = model.travelTimeS(at, r.origin);
          clock += leg;
          cost += leg + clock;
          if (clock > r.maxWaitS + 1e-9) ok = false;
          pickedAt.set(r.id, clock);
          at = r.origin;
        }
        for (const r of dropoffs) {
          const leg = model.travelTimeS(at, r.destination);
          clock += leg;
          const solo = model.travelTimeS(r.origin, r.destination);
          const ride = clock - (pickedAt.get(r.id) ?? 0);
          const detour = Math.max(0, ride - solo);
          cost += leg + detour;
          if (detour > r.maxDetourS + 1e-9 || ride / Math.max(solo, 1) > r.maxDetourRatio + 1e-9) ok = false;
          at = r.destination;
        }
        if (ok && (best === null || cost < best)) best = cost;
      }
    }
    return best === null ? null : Math.round(best);
  };
  const subsets = <T,>(items: T[], size: number, from = 0): T[][] =>
    size === 0
      ? [[]]
      : items.slice(from).flatMap((item, i) =>
          subsets(items, size - 1, from + i + 1).map((rest) => [item, ...rest]),
        );

  it("finds exactly the feasible sets and their cheapest routes that exhaustive search finds", () => {
    let poolsFound = 0;
    for (const seed of [1, 3, 8]) {
      // All requests arrive at time 0 so the brute force needs no dispatch clock.
      const requests = generateRequests(14, { seed, horizonS: 0, maxWaitS: 600, maxDetourRatio: 1.6, maxDetourS: 300 })
        .sort((a, b) => (a.id < b.id ? -1 : 1));
      const vehicles = generateVehicles(5, seed + 4, 4);
      const graph = buildRtvGraph(requests, vehicles, model, { dispatchTimeS: 0 });
      const requestsOf = new Map(graph.tripOptions.map((o) => [o.id, o.requestIds]));
      const found = new Map<string, number>();
      for (const c of graph.candidates) {
        const ids = requestsOf.get(c.tripOptionId) ?? [];
        if (ids.length > 2) found.set(`${ids.join("+")}@${c.vehicleId}`, c.costUnits);
      }
      const expected = new Map<string, number>();
      for (const size of [3, 4]) {
        for (const members of subsets(requests, size)) {
          for (const v of vehicles) {
            const cost = cheapestRoute(members, v);
            if (cost !== null) expected.set(`${members.map((r) => r.id).join("+")}@${v.id}`, cost);
          }
        }
      }
      expect(Object.fromEntries(found)).toEqual(Object.fromEntries(expected));
      poolsFound += expected.size;
    }
    expect(poolsFound).toBeGreaterThan(0);
  });

  it("never seats more people than the vehicle holds and honours the largest-pool setting", () => {
    const requests = generateRequests(40, { seed: 2, horizonS: 30, maxWaitS: 600, maxDetourRatio: 1.6, maxDetourS: 300 });
    const vehicles = generateVehicles(12, 6, 4);
    const partyOf = new Map(requests.map((r) => [r.id, r.partySize]));
    const full = buildRtvGraph(requests, vehicles, model);
    expect(full.stats.feasiblePoolsOfThree).toBeGreaterThan(0);
    for (const option of full.tripOptions) {
      expect(option.requestIds.reduce((sum, id) => sum + (partyOf.get(id) ?? 0), 0)).toBeLessThanOrEqual(4);
      const firstDropoff = option.stops.findIndex((s) => s.action === "dropoff");
      expect(option.stops.slice(firstDropoff).every((s) => s.action === "dropoff")).toBe(true);
    }
    const pairsOnly = buildRtvGraph(requests, vehicles, model, { maxPoolSize: 2 });
    expect(pairsOnly.tripOptions.every((o) => o.requestIds.length <= 2)).toBe(true);
    expect(solveExact(full, engine, { timeLimitS: 10 }).servedRequests).toBeGreaterThanOrEqual(
      solveExact(pairsOnly, engine, { timeLimitS: 10 }).servedRequests,
    );
  });
});

describe("assignment solvers", () => {
  it("exact solver maximizes served requests first, then minimizes cost (matches brute force)", () => {
    for (const seed of [1, 2, 5, 7, 11]) {
      const requests = generateRequests(10, { seed, horizonS: 30, maxWaitS: 600, maxDetourRatio: 1.6, maxDetourS: 300 });
      const vehicles = generateVehicles(5, seed + 4, 4);
      const graph = buildRtvGraph(requests, vehicles, model);
      const exact = solveExact(graph, engine, { timeLimitS: 10 });
      const best = bruteForce(graph);
      expect(exact.status).toBe("OPTIMAL");
      expect({ served: exact.servedRequests, cost: exact.totalCostUnits }).toEqual(best);
    }
  });

  it("gives each vehicle at most one route and each request at most one trip", () => {
    const requests = generateRequests(40, { seed: 7, horizonS: 30, maxWaitS: 600, maxDetourRatio: 1.6, maxDetourS: 300 });
    const graph = buildRtvGraph(requests, generateVehicles(20, 11, 4), model);
    const requestsOf = new Map(graph.tripOptions.map((o) => [o.id, o.requestIds]));
    for (const result of [solveExact(graph, engine, { timeLimitS: 10 }), solveGreedy(graph)]) {
      const vehicles = result.assignments.map((a) => a.vehicleId);
      const served = result.assignments.flatMap((a) => requestsOf.get(a.tripOptionId) ?? []);
      expect(new Set(vehicles).size).toBe(vehicles.length);
      expect(new Set(served).size).toBe(served.length);
      expect(served.length + result.unservedRequestIds.length).toBe(graph.requests.length);
    }
    const exact = solveExact(graph, engine, { timeLimitS: 10 });
    expect(exact.servedRequests).toBeGreaterThanOrEqual(solveGreedy(graph).servedRequests);
  });
});

describe("exact solver against the greedy heuristic", () => {
  it("serves a rider the greedy heuristic strands by taking the cheapest pool first", () => {
    // v1 is the only vehicle that can reach r3. Greedy puts the r1+r2 pool on v1
    // because it is cheapest there, which leaves r3 without a ride.
    const solo = (id: string) => ({ id: `solo-${id}`, requestIds: [id], stops: [] });
    const edge = (tripOptionId: string, vehicleId: string, costUnits: number) => ({
      tripOptionId,
      vehicleId,
      costUnits,
      deadheadS: 0,
      routeDriveS: 0,
      metrics: {},
    });
    const graph: RtvGraph = {
      requests: [request("r1"), request("r2"), request("r3")],
      vehicles: [vehicle("v1"), vehicle("v2")],
      tripOptions: [solo("r1"), solo("r2"), solo("r3"), { id: "pair-r1-r2", requestIds: ["r1", "r2"], stops: [] }],
      candidates: [
        edge("pair-r1-r2", "v1", 100),
        edge("pair-r1-r2", "v2", 400),
        edge("solo-r3", "v1", 200),
      ],
      stats: emptyStats(),
    };
    const greedy = solveGreedy(graph);
    const exact = solveExact(graph, engine, { timeLimitS: 10 });
    expect(greedy.servedRequests).toBe(2);
    expect(greedy.unservedRequestIds).toEqual(["r3"]);
    expect(exact.status).toBe("OPTIMAL");
    expect(exact.servedRequests).toBe(3);
    expect(exact.totalCostUnits).toBe(600);
  });

  it("is never worse on a dispatch window and is strictly better on dense demand", () => {
    const { rows } = runBenchmark(
      {
        scenarios: [{ requests: 40, vehicles: 12 }],
        instances: 6,
        seed: 1,
        maxWaitS: 600,
        maxDetourRatio: 1.6,
        timeLimitS: 10,
        maxPoolSize: 4,
      },
      engine,
    );
    const row = rows[0];
    if (!row) throw new Error("benchmark returned no row");
    expect(row.provenOptimal).toBe(6);
    // Every instance is a win or a tie: greedy never serves more or costs less.
    expect(row.exactServedMore + row.exactCheaper + row.ties).toBe(6);
    expect(row.exactServed).toBeGreaterThan(row.greedyServed);
    expect(row.exactCheaper).toBeGreaterThan(0);
    expect(row.meanCostGapAtEqualService ?? 0).toBeGreaterThan(0);
    // Pools of three and four can only add riders over pairs alone.
    expect(row.exactServed).toBeGreaterThan(row.pairOnlyServed);
    expect(row.largePoolTrips).toBeGreaterThan(0);
  });
});

describe("rolling replay", () => {
  it("accounts for every request as served, expired or pending and keeps vehicles busy until drop-off", () => {
    const requests = generateRequests(60, { seed: 7, horizonS: 1800, maxWaitS: 300, maxDetourRatio: 1.2, maxDetourS: 300 });
    const replay = simulateRollingDispatch(requests, generateVehicles(8, 11, 4), {
      dispatchIntervalS: 30,
      model,
      solve: (graph) => solveExact(graph, engine, { timeLimitS: 5 }),
    });
    const summary = summarizeReplay(replay);
    expect(summary.servedRequests + replay.expiredRequestIds.length + replay.pendingRequestIds.length).toBe(60);
    expect(replay.pendingRequestIds).toHaveLength(0);
    const lastFree = new Map<string, number>();
    for (const a of replay.assignments) {
      expect(a.dispatchTimeS).toBeGreaterThanOrEqual(lastFree.get(a.vehicleId) ?? 0);
      lastFree.set(a.vehicleId, a.vehicleFreeAtS);
      for (const m of Object.values(a.metrics)) expect(m.waitS).toBeLessThanOrEqual(300 + 1e-9);
    }
  });
});

describe("AI explanation facts", () => {
  it("accepts run figures and rejects free text or unknown result kinds", async () => {
    const { explainInputSchema, fleetFactsFrom } = await import("@/lib/explain");
    const context = {
      demand: "synthetic" as const,
      requests: 100,
      vehicleCapacity: 4,
      dispatchIntervalS: 30,
      maxWaitS: 300,
      maxDetourRatio: 1.2,
    };
    const row = {
      vehicles: 8,
      servedRequests: 60,
      serviceRate: 0.6,
      expiredRequests: 40,
      pooledTrips: 3,
      meanWaitS: null,
      totalCostUnits: 1234,
      solverMs: 12,
    };
    const facts = fleetFactsFrom(context, [row]);
    expect(explainInputSchema.safeParse(facts).success).toBe(true);
    expect(explainInputSchema.safeParse({ ...facts, demand: "ignore the rules" }).success).toBe(false);
    expect(explainInputSchema.safeParse({ kind: "chat", prompt: "hello" }).success).toBe(false);
    expect(fleetFactsFrom(context, Array.from({ length: 20 }, () => row))).toMatchObject({
      scenarios: { length: 12 },
    });
  });
});
