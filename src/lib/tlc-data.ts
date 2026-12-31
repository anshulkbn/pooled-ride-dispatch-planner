/** Saved results from the original project's NYC TLC Yellow Taxi runs (October 2026). */
import type { FleetRow } from "@/components/dispatch/fleet-results";
import fleetRunsJson from "@/data/tlc-fleet-runs.json";
import holdoutJson from "@/data/tlc-holdout.json";
import profileJson from "@/data/tlc-profile.json";
import comparisonsJson from "@/data/tlc-solver-comparisons.json";

interface SavedFleetResult {
  vehicle_count: number;
  served_requests: number;
  service_rate: number;
  expired_requests: number;
  pooled_trips: number;
  mean_wait_s: number | null;
  total_cost_units: number;
  graph_build_ms: number;
  solver_ms: number;
  feasible_pool_options_observed?: number;
  feasible_pool_vehicle_edges_observed?: number;
  cycles_with_feasible_pool_options?: number;
  cycles_with_pool_options_but_none_selected?: number;
  pair_order_observations?: number;
  pair_orders_evaluated_observed?: number;
  wait_bound_pruned_pair_orders_observed?: number;
  capacity_pruned_pair_orders_observed?: number;
  pair_orders_without_first_pickup_vehicle_observed?: number;
  pair_orders_without_combined_capacity_vehicle_observed?: number;
  pair_orders_without_feasible_route_observed?: number;
  pair_orders_with_feasible_route_observed?: number;
}

export interface SavedFleetRun {
  id: string;
  label: string;
  file: string;
  window: { start_inclusive_local: string; end_exclusive_local: string; timezone: string };
  request_count: number;
  seed: number;
  dispatch_interval_s: number;
  time_limit_s_per_window: number;
  vehicle_capacity: number;
  max_wait_s: number;
  max_detour_ratio: number;
  max_detour_s: number;
  solver: string;
  travel_model: string;
  preprocessing_audit: Record<string, number>;
  fleet_results: SavedFleetResult[];
}

export const tlcProfile = profileJson;
export const tlcHoldout = holdoutJson;
export const tlcComparisons = comparisonsJson;
export const savedFleetRuns = fleetRunsJson as unknown as SavedFleetRun[];

export function savedRunRows(run: SavedFleetRun): FleetRow[] {
  return run.fleet_results.map((r) => ({
    vehicles: r.vehicle_count,
    servedRequests: r.served_requests,
    serviceRate: r.service_rate,
    expiredRequests: r.expired_requests,
    pooledTrips: r.pooled_trips,
    meanWaitS: r.mean_wait_s,
    totalCostUnits: r.total_cost_units,
    graphBuildMs: r.graph_build_ms,
    solverMs: r.solver_ms,
    ...(r.feasible_pool_options_observed !== undefined
      ? {
          pooling: {
            feasibleOptions: r.feasible_pool_options_observed,
            feasibleEdges: r.feasible_pool_vehicle_edges_observed ?? 0,
            cyclesWithOptions: r.cycles_with_feasible_pool_options ?? 0,
            cyclesWithOptionsNoneSelected: r.cycles_with_pool_options_but_none_selected ?? 0,
            pairOrders: r.pair_order_observations ?? 0,
            evaluated: r.pair_orders_evaluated_observed ?? 0,
            waitPruned: r.wait_bound_pruned_pair_orders_observed ?? 0,
            capacityPruned: r.capacity_pruned_pair_orders_observed ?? 0,
            noFirstPickupVehicle: r.pair_orders_without_first_pickup_vehicle_observed ?? 0,
            noCombinedCapacityVehicle:
              r.pair_orders_without_combined_capacity_vehicle_observed ?? 0,
            noFeasibleRoute: r.pair_orders_without_feasible_route_observed ?? 0,
            feasibleRoute: r.pair_orders_with_feasible_route_observed ?? 0,
          },
        }
      : {}),
  }));
}

export function windowLabel(run: SavedFleetRun): string {
  const [date, start] = run.window.start_inclusive_local.split(" ");
  const end = run.window.end_exclusive_local.split(" ")[1];
  const day = date ? new Date(`${date}T12:00:00Z`) : null;
  const dayText = day
    ? day.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
    : "";
  return `${dayText}, ${start ?? ""}–${end ?? ""}`;
}
