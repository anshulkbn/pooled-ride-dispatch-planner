/**
 * Assignment solvers over an RTV graph.
 *
 * `solveExact` is a two-pass lexicographic optimization: first maximize served
 * requests, then fix that optimum and minimize generalized cost. It replaces
 * the original OR-Tools CP-SAT model with the same model solved by HiGHS.
 * `solveGreedy` is the deterministic heuristic from the original C++17 binary.
 */
import {
  byId,
  nowMs,
  type Candidate,
  type RtvGraph,
  type SelectedAssignment,
  type SolveResult,
} from "./types";

/** The slice of the HiGHS API the exact solver needs. */
export interface MipEngine {
  solve(
    problem: string,
    options?: Record<string, string | number | boolean>,
  ): { Status: string; Columns: Record<string, { Primal?: number }> };
}

interface Indexed {
  candidates: Candidate[];
  sizes: number[];
  requestIdsOf: string[][];
}

function index(graph: RtvGraph): Indexed {
  const optionRequests = new Map(graph.tripOptions.map((o) => [o.id, o.requestIds]));
  const requestIdsOf = graph.candidates.map((c) => optionRequests.get(c.tripOptionId) ?? []);
  return { candidates: graph.candidates, sizes: requestIdsOf.map((ids) => ids.length), requestIdsOf };
}

function collect(
  graph: RtvGraph,
  indexed: Indexed,
  chosen: number[],
  status: SolveResult["status"],
  proven: boolean,
  startedMs: number,
): SolveResult {
  const served = new Set<string>();
  const assignments: SelectedAssignment[] = [];
  let totalCostUnits = 0;
  for (const i of chosen) {
    const candidate = indexed.candidates[i];
    if (!candidate) continue;
    for (const id of indexed.requestIdsOf[i] ?? []) served.add(id);
    totalCostUnits += candidate.costUnits;
    assignments.push({ tripOptionId: candidate.tripOptionId, vehicleId: candidate.vehicleId });
  }
  assignments.sort(
    (a, b) => byId(a.tripOptionId, b.tripOptionId) || byId(a.vehicleId, b.vehicleId),
  );
  return {
    status,
    assignments,
    unservedRequestIds: graph.requests
      .map((r) => r.id)
      .filter((id) => !served.has(id))
      .sort(byId),
    servedRequests: served.size,
    totalCostUnits,
    runtimeMs: nowMs() - startedMs,
    optimalityProven: proven,
  };
}

function greedyChoice(indexed: Indexed): number[] {
  const order = indexed.candidates.map((_, i) => i);
  order.sort((left, right) => {
    const l = indexed.candidates[left];
    const r = indexed.candidates[right];
    if (!l || !r) return 0;
    const lCount = indexed.sizes[left] ?? 0;
    const rCount = indexed.sizes[right] ?? 0;
    // Pools first, then lower average cost, then stable IDs.
    if (lCount !== rCount) return rCount - lCount;
    const scaled = l.costUnits * rCount - r.costUnits * lCount;
    if (scaled !== 0) return scaled;
    return byId(l.tripOptionId, r.tripOptionId) || byId(l.vehicleId, r.vehicleId);
  });
  const usedVehicles = new Set<string>();
  const usedRequests = new Set<string>();
  const chosen: number[] = [];
  for (const i of order) {
    const candidate = indexed.candidates[i];
    const ids = indexed.requestIdsOf[i] ?? [];
    if (!candidate || usedVehicles.has(candidate.vehicleId)) continue;
    if (ids.some((id) => usedRequests.has(id))) continue;
    usedVehicles.add(candidate.vehicleId);
    for (const id of ids) usedRequests.add(id);
    chosen.push(i);
  }
  return chosen;
}

export function solveGreedy(graph: RtvGraph): SolveResult {
  const started = nowMs();
  const indexed = index(graph);
  return collect(graph, indexed, greedyChoice(indexed), "FEASIBLE", false, started);
}

function isValid(indexed: Indexed, chosen: number[]): boolean {
  const vehicles = new Set<string>();
  const requests = new Set<string>();
  for (const i of chosen) {
    const candidate = indexed.candidates[i];
    if (!candidate || vehicles.has(candidate.vehicleId)) return false;
    vehicles.add(candidate.vehicleId);
    for (const id of indexed.requestIdsOf[i] ?? []) {
      if (requests.has(id)) return false;
      requests.add(id);
    }
  }
  return true;
}

const servedBy = (indexed: Indexed, chosen: number[]) =>
  chosen.reduce((sum, i) => sum + (indexed.sizes[i] ?? 0), 0);

function linear(terms: { coefficient: number; column: number }[]): string {
  if (terms.length === 0) return "0 x0";
  const parts: string[] = [];
  terms.forEach((term, position) => {
    const sign = position === 0 ? "" : "+ ";
    parts.push(`${sign}${term.coefficient} x${term.column}`);
  });
  // LP files limit line length, so wrap long expressions.
  const lines: string[] = [];
  for (let i = 0; i < parts.length; i += 8) lines.push(parts.slice(i, i + 8).join(" "));
  return lines.join("\n  ");
}

function buildConstraints(graph: RtvGraph, indexed: Indexed): string[] {
  const byRequest = new Map<string, number[]>();
  const byVehicle = new Map<string, number[]>();
  indexed.candidates.forEach((candidate, i) => {
    for (const id of indexed.requestIdsOf[i] ?? []) {
      const list = byRequest.get(id);
      if (list) list.push(i);
      else byRequest.set(id, [i]);
    }
    const list = byVehicle.get(candidate.vehicleId);
    if (list) list.push(i);
    else byVehicle.set(candidate.vehicleId, [i]);
  });
  const rows: string[] = [];
  let row = 0;
  for (const group of [byRequest, byVehicle]) {
    for (const columns of group.values()) {
      if (columns.length < 2) continue; // a single binary column is already bounded by 1
      rows.push(
        ` c${row}: ${linear(columns.map((column) => ({ coefficient: 1, column })))} <= 1`,
      );
      row += 1;
    }
  }
  return rows;
}

function binaries(count: number): string {
  const lines: string[] = [];
  for (let i = 0; i < count; i += 12) {
    const names: string[] = [];
    for (let j = i; j < Math.min(count, i + 12); j += 1) names.push(`x${j}`);
    lines.push(` ${names.join(" ")}`);
  }
  return lines.join("\n");
}

function readChoice(
  solution: { Columns: Record<string, { Primal?: number }> },
  count: number,
): number[] {
  const chosen: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if ((solution.Columns[`x${i}`]?.Primal ?? 0) > 0.5) chosen.push(i);
  }
  return chosen;
}

export interface ExactOptions {
  timeLimitS?: number;
}

export function solveExact(
  graph: RtvGraph,
  engine: MipEngine,
  options: ExactOptions = {},
): SolveResult {
  const timeLimitS = options.timeLimitS ?? 30;
  if (timeLimitS <= 0) throw new Error("Solver time limit must be positive");
  const started = nowMs();
  const indexed = index(graph);
  const count = indexed.candidates.length;
  if (graph.requests.length === 0 || count === 0) {
    return collect(graph, indexed, [], "OPTIMAL", true, started);
  }

  const constraints = buildConstraints(graph, indexed);
  const servedExpression = linear(
    indexed.sizes.map((coefficient, column) => ({ coefficient, column })),
  );
  const solverOptions = (limitS: number) => ({
    output_flag: false,
    mip_rel_gap: 0,
    mip_abs_gap: 0,
    time_limit: Math.max(0.01, limitS),
  });
  const fallback = greedyChoice(indexed);

  // Pass 1: maximize the number of served requests.
  const passOne = [
    "Maximize",
    ` obj: ${servedExpression}`,
    "Subject To",
    ...(constraints.length > 0 ? constraints : [" c0: 1 x0 <= 1"]),
    "Binary",
    binaries(count),
    "End",
  ].join("\n");
  const first = engine.solve(passOne, solverOptions(timeLimitS * 0.35));
  let firstChoice = readChoice(first, count);
  const firstOptimal = first.Status === "Optimal" && isValid(indexed, firstChoice);
  if (!firstOptimal) {
    if (!isValid(indexed, firstChoice) || servedBy(indexed, firstChoice) < servedBy(indexed, fallback)) {
      firstChoice = fallback;
    }
    return collect(graph, indexed, firstChoice, "FEASIBLE", false, started);
  }

  const bestServed = servedBy(indexed, firstChoice);
  const remainingS = timeLimitS - (nowMs() - started) / 1000;
  if (remainingS <= 0) {
    return collect(graph, indexed, firstChoice, "FEASIBLE", false, started);
  }

  // Pass 2: keep that service level and minimize generalized cost.
  const passTwo = [
    "Minimize",
    ` obj: ${linear(indexed.candidates.map((c, column) => ({ coefficient: c.costUnits, column })))}`,
    "Subject To",
    ...constraints,
    ` served: ${servedExpression} >= ${bestServed}`,
    "Binary",
    binaries(count),
    "End",
  ].join("\n");
  const second = engine.solve(passTwo, solverOptions(remainingS));
  const secondChoice = readChoice(second, count);
  if (isValid(indexed, secondChoice) && servedBy(indexed, secondChoice) === bestServed) {
    const proven = second.Status === "Optimal";
    return collect(graph, indexed, secondChoice, proven ? "OPTIMAL" : "FEASIBLE", proven, started);
  }
  // Preserve the proven maximum service level if cost optimization ran out of time.
  return collect(graph, indexed, firstChoice, "FEASIBLE", false, started);
}
