import { useMemo } from "react";

import { AiExplanation } from "@/components/dispatch/ai-explanation";
import { TrendChart } from "@/components/dispatch/charts";
import { fmt } from "@/components/dispatch/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fleetFactsFrom, type FleetContext } from "@/lib/explain";

export interface FleetRow {
  vehicles: number;
  servedRequests: number;
  serviceRate: number;
  expiredRequests: number;
  pooledTrips: number;
  meanWaitS: number | null;
  totalCostUnits: number;
  graphBuildMs: number;
  solverMs: number;
  /** Present when the run recorded pooling diagnostics. */
  pooling?: {
    feasibleOptions: number;
    feasibleEdges: number;
    cyclesWithOptions: number;
    cyclesWithOptionsNoneSelected: number;
    pairOrders: number;
    evaluated: number;
    waitPruned: number;
    capacityPruned: number;
    noFirstPickupVehicle: number;
    noCombinedCapacityVehicle: number;
    noFeasibleRoute: number;
    feasibleRoute: number;
  };
}

function Num({ children }: { children: React.ReactNode }) {
  return <TableCell className="num text-right">{children}</TableCell>;
}

export function FleetResults({ rows, context }: { rows: FleetRow[]; context: FleetContext }) {
  const facts = useMemo(() => fleetFactsFrom(context, rows), [context, rows]);
  const diagnostics = rows.every((row) => row.pooling);
  const anyFeasiblePool = rows.some((row) => (row.pooling?.feasibleOptions ?? 0) > 0);
  return (
    <div className="space-y-5">
      <div className="grid gap-5 md:grid-cols-2">
        <TrendChart
          description="Service rate across the selected fleet-size scenarios"
          data={rows}
          xKey="vehicles"
          xLabel="Vehicles"
          yFormat={(v) => `${(v * 100).toFixed(0)}%`}
          series={[{ key: "serviceRate", label: "Service rate", color: "var(--chart-1)" }]}
          dots
        />
        <TrendChart
          description="Graph construction and solver time across fleet sizes"
          data={rows}
          xKey="vehicles"
          xLabel="Vehicles"
          yFormat={(v) => v.toFixed(0)}
          series={[
            { key: "graphBuildMs", label: "Graph build (ms)", color: "var(--chart-2)" },
            { key: "solverMs", label: "Solver (ms)", color: "var(--chart-1)" },
          ]}
          dots
        />
      </div>
      <AiExplanation title="Fleet trade-offs" facts={facts} className="bg-background/40" />
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {["Vehicles", "Served", "Service rate", "Expired", "Pooled trips", "Mean wait", "Total cost", "Graph build", "Solver"].map((h) => (
                <TableHead key={h} className="text-right">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.vehicles}>
                <Num>{row.vehicles}</Num>
                <Num>{row.servedRequests}</Num>
                <Num>{fmt.pct(row.serviceRate)}</Num>
                <Num>{row.expiredRequests}</Num>
                <Num>{row.pooledTrips}</Num>
                <Num>{fmt.seconds(row.meanWaitS)}</Num>
                <Num>{fmt.int(row.totalCostUnits)}</Num>
                <Num>{fmt.ms(row.graphBuildMs)}</Num>
                <Num>{fmt.ms(row.solverMs)}</Num>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {diagnostics ? (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Pooling diagnosis</h3>
          <p className="rounded-md border border-pool/40 bg-pool/10 px-3 py-2 text-sm">
            {anyFeasiblePool
              ? "At least one dispatch cycle had a feasible pooled route. The table shows whether any such route was selected in that cycle."
              : "No feasible two-request route survived the pickup, capacity, wait, and detour checks in these replay cycles."}
          </p>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {["Vehicles", "Pooled trips", "Feasible pool options", "Feasible pool edges", "Cycles with pool options", "…but none selected"].map((h) => (
                    <TableHead key={h} className="text-right">
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.vehicles}>
                    <Num>{row.vehicles}</Num>
                    <Num>{row.pooledTrips}</Num>
                    <Num>{fmt.int(row.pooling?.feasibleOptions ?? 0)}</Num>
                    <Num>{fmt.int(row.pooling?.feasibleEdges ?? 0)}</Num>
                    <Num>{row.pooling?.cyclesWithOptions ?? 0}</Num>
                    <Num>{row.pooling?.cyclesWithOptionsNoneSelected ?? 0}</Num>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Option, edge, and pair-order totals are accumulated across dispatch cycles. Pending
            request pairs can be reconsidered in several cycles, so these are graph-build
            observations rather than unique request pairs.
          </p>
          <details className="rounded-md border px-3 py-2 text-sm">
            <summary className="cursor-pointer select-none font-medium">
              Pair-order pruning detail
            </summary>
            <div className="mt-3 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    {["Vehicles", "Pair orders", "Evaluated", "Wait-bound pruned", "Capacity pruned", "No first-pickup vehicle", "No combined-capacity vehicle", "No feasible route", "Feasible route"].map((h) => (
                      <TableHead key={h} className="text-right">
                        {h}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.vehicles}>
                      <Num>{row.vehicles}</Num>
                      <Num>{fmt.int(row.pooling?.pairOrders ?? 0)}</Num>
                      <Num>{fmt.int(row.pooling?.evaluated ?? 0)}</Num>
                      <Num>{fmt.int(row.pooling?.waitPruned ?? 0)}</Num>
                      <Num>{fmt.int(row.pooling?.capacityPruned ?? 0)}</Num>
                      <Num>{fmt.int(row.pooling?.noFirstPickupVehicle ?? 0)}</Num>
                      <Num>{fmt.int(row.pooling?.noCombinedCapacityVehicle ?? 0)}</Num>
                      <Num>{fmt.int(row.pooling?.noFeasibleRoute ?? 0)}</Num>
                      <Num>{fmt.int(row.pooling?.feasibleRoute ?? 0)}</Num>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </details>
        </div>
      ) : null}
    </div>
  );
}
