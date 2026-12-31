# Ride-Pooling Dispatch Optimizer

An exact ride-pooling dispatcher that runs entirely in the browser. It builds a
request–trip–vehicle (RTV) shareability graph, solves the assignment as a
two-pass integer linear program with HiGHS compiled to WebAssembly, compares it
with a greedy heuristic, and replays it over a rolling horizon. Saved results on
NYC TLC Yellow Taxi data (October 2026, 2.9 million valid trips) put the model
next to real demand.

**Live app:** https://pooled-ride-dispatch-planner.lovable.app

![Batch dispatch: 40 requests and 8 vehicles solved to proven optimality, with pools of two, three and four drawn on the map](docs/screenshots/batch-dispatch.png)

*Batch dispatch: one window of 40 requests and 8 vehicles, solved to proven optimality with pools of up to four requests.*

| Page | What it shows |
| --- | --- |
| Batch dispatch (`/`) | One dispatch window: graph size, pruning, the optimal assignment and each route on a map |
| Rolling replay (`/replay`) | Requests arriving over time, vehicles busy until drop-off, exact vs greedy side by side |
| Solver benchmark (`/benchmark`) | Exact vs greedy on identical instances as demand grows: riders served, cost, runtime |
| TLC demand & fleet (`/tlc`) | Real demand profile, fleet-size sweeps, travel-time validation, why real samples pooled nothing |

## The problem

Every 30 seconds a dispatcher holds a set of waiting ride requests and a set of
free vehicles. It must decide which vehicle serves which request, and which
groups of two, three or four requests share a vehicle, so that

1. as many requests as possible are served, and
2. among all plans that serve that many, total generalized cost is lowest,

while no rider waits longer than the maximum wait (default 300 s) or is taken
too far out of their way (detour at most 300 s and at most 1.2× their direct
trip time), and no vehicle carries more people than it has seats.

## Method

### 1. Shareability graph (`src/lib/dispatch/graph.ts`)

- Every request gets a **solo** trip option.
- Every pair of requests gets up to **four** pooled options, one per stop
  order in which both pickups precede both drop-offs.
- **Pools of three and four** are grown from the smaller ones. A pooled route
  picks everyone up before the first drop-off, and travel times obey the
  triangle inequality, so removing a rider from a feasible route leaves a
  feasible route for the same vehicle. A set of k requests can therefore be
  feasible for a vehicle only if every (k−1)-subset is, which is the level-wise
  construction of Alonso-Mora et al. Only sets that pass that check are
  searched: a depth-first search over pickup orders, then drop-off orders, cut
  off as soon as a limit breaks or the partial cost cannot beat the best route.
  Each (set, vehicle) keeps only its cheapest route, since a costlier order of
  the same riders in the same vehicle can never be part of an optimal plan.
- An option–vehicle **edge** exists only if the vehicle can drive the stop
  sequence without breaking any wait, detour or capacity limit.
- Each edge carries an integer cost:

```math
c_e = \operatorname{round}\Big(\text{deadhead}_e + \text{drive}_e + w_{\text{wait}} \sum_{i \in e} \text{wait}_i + w_{\text{detour}} \sum_{i \in e} \text{detour}_i\Big)
```

Two pruning rules cut the work without removing any feasible edge:

- **Capacity:** a pair whose parties exceed the largest vehicle is skipped.
- **Admissible wait bound:** if the second pickup cannot be reached within its
  wait limit even by a vehicle already standing at the first pickup, no vehicle
  can drive that order, so the vehicle scan is skipped. A test checks that the
  graph is identical with the bound on and off. In the benchmark below it
  removes about 82% of pair orderings.
- **Sub-pool rule:** a set of three or four is examined only for vehicles that
  can serve all of its smaller subsets. A test compares the result with an
  exhaustive search over every set, vehicle and stop order (up to 576 orders
  for four requests) and requires identical feasible sets and route costs.

### 2. Exact assignment (`src/lib/dispatch/solver.ts`)

With a binary variable $x_e$ per edge, $s_e \in \{1, 2, 3, 4\}$ requests on the edge and
cost $c_e$:

```math
\begin{aligned}
\textbf{Pass 1:}\quad & S^* = \max \sum_e s_e x_e \\
\textbf{Pass 2:}\quad & \min \sum_e c_e x_e \quad \text{s.t.} \quad \sum_e s_e x_e \ge S^* \\
\text{both subject to}\quad & \sum_{e \ni r} x_e \le 1 \;\; \forall \text{ requests } r, \qquad \sum_{e \ni v} x_e \le 1 \;\; \forall \text{ vehicles } v, \qquad x_e \in \{0, 1\}
\end{aligned}
```

Two passes instead of one weighted objective avoid a big-M constant, which
would need tuning and hurts the solver's numerics. Pass 1 gets 35% of the time
limit; if it cannot prove optimality the solver returns the better of its
incumbent and the greedy plan and reports `FEASIBLE` rather than `OPTIMAL`. If
pass 2 runs out of time, the proven service level from pass 1 is kept.

### 3. Greedy baseline

Sort edges by requests carried (largest pools first), then cost per rider, then ID; take each
edge whose vehicle and riders are still free. It is fast and deterministic, and
it is the yardstick for what optimization adds.

### 4. Rolling replay (`src/lib/dispatch/replay.ts`)

Time advances in fixed intervals. Each interval adds newly arrived requests,
drops those past their wait limit, solves the window, commits the routes and
keeps each assigned vehicle busy until its last drop-off, where it becomes free
again. A test checks that served + expired + pending always equals the number
of requests.

## Results

### Exact vs greedy on one dispatch window

On a single window both solvers see the same graph, so the exact plan is never
worse. Dense synthetic demand, 600 s maximum wait, 1.6× detour ratio, pools of
up to four requests, 10 seeded instances per row (`bun run benchmark`):

| Requests | Vehicles | Exact served | Greedy served | Pairs-only served | Trips of 3–4 | Exact serves more | Exact cheaper | Tie | Greedy cost overrun | Feasible edges | Wait-pruned | Exact p50 / p95 | Greedy p50 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 | 6 | 46.5% | 46.0% | 41.5% | 12 | 1/10 | 7/10 | 2/10 | 3.85% | 81 | 80.8% | 12 / 42 ms | 0.06 ms |
| 40 | 12 | 59.3% | 57.8% | 51.7% | 38 | 5/10 | 5/10 | 0/10 | 2.52% | 596 | 82.2% | 44 / 283 ms | 0.19 ms |
| 60 | 18 | 69.5% | 68.7% | 56.2% | 75 | 5/10 | 5/10 | 0/10 | 4.95% | 2,081 | 82.3% | 230 / 2,863 ms | 0.68 ms |
| 80 | 24 | 74.6% | 74.0% | 57.3% | 126 | 4/10 | 6/10 | 0/10 | 4.02% | 5,819 | 81.7% | 1,022 / 4,539 ms | 3.12 ms |

![Solver benchmark: exact vs greedy results by problem size and a runtime chart](docs/screenshots/solver-benchmark.png)

- All 40 instances were solved to **proven optimality**.
- **Larger pools matter most.** "Pairs-only served" is the exact solver on the
  same instances with pools capped at two requests. Allowing three and four
  raises service by 5 points at 20 requests and by 17 points at 80 (57.3% to
  74.6%), because scarce vehicles carry more riders each.
- The exact solver served more riders than greedy in **15 of 40** instances
  and was strictly cheaper at equal service in **23 of 40**; greedy matched it
  in 2, both at the smallest size.
- Over greedy the gain is modest: about 0.5 to 1.5 percentage points of
  service, and 2.5% to 5% of cost at equal service. The price is a solve that
  is two to three orders of magnitude slower, and whose tail grows quickly
  with demand (about 4.5 s at the 95th percentile for 80 requests).

Timings are from Bun on one machine and will differ on yours; the service and
cost columns are deterministic.

"Greedy cost overrun" is the heuristic's average extra cost on instances where
both served the same number of riders.

### Real demand: NYC TLC Yellow Taxi, October 2026

![TLC demand: pickups by day and hour, most common zone pairs and a saved fleet-size sweep](docs/screenshots/tlc-demand.png)

- 4,366,094 rows read, 2,945,395 valid trips over 31 days; peak Thursday 18:00;
  median trip 820 s.
- **Travel-time validation.** On 10,000 held-out October trips, the
  coordinate model (great-circle distance × 1.3 ÷ 6.5 m/s) has a mean absolute
  error of 475 s and underestimates by 282 s on average. A zone-to-zone model
  calibrated on September cuts the error to 296 s (38% lower).
- **Zero pooled trips, and why.** Every saved TLC replay served solo trips
  only, and the exact and greedy solvers tied. The pooling diagnostics show
  this is a property of the sample, not a solver miss: on the two Oct 1 sweeps,
  118,880 candidate pair orderings were examined and none was feasible. 88%
  were rejected because the two pickups were too far apart for the wait limit,
  9% because no free vehicle could reach the first pickup in time, and 3% on
  capacity. The replays sample 50 to 250 trips from a two-hour city-wide
  window, against about 95,000 trips a day in the full month.
- The same sparsity explains the low service rates (4% to 24%): they reflect
  window sampling, fleet placement and hard limits, and are not an estimate of
  production service levels.

## Architecture

```text
React pages (TanStack Start)
   │  useDispatchRunner
   ▼
Web Worker ── src/lib/dispatch/worker.ts
   │            loads HiGHS WebAssembly once, reports progress
   ▼
Dispatch engine ── src/lib/dispatch/   (pure TypeScript, no DOM or React)
   synthetic.ts   seeded demand and fleets around nine NYC clusters
   travel.ts      great-circle distance × circuity ÷ speed
   graph.ts       RTV graph, feasibility checks, pruning, costs
   solver.ts      two-pass exact ILP and greedy heuristic
   replay.ts      rolling-horizon simulation and summaries
   benchmark.ts   exact vs greedy over seeded instances

AI explanations: server function → Lovable AI Gateway
   input is a schema of bounded numbers from a finished run, never free text
```

The engine has no browser dependencies, so the same code runs in the worker
and in the tests. Solving in a worker keeps the page responsive, and solving in
the browser means the app needs no solver backend.

## Tests

```sh
bun install
bun run test        # 13 tests
bun run benchmark   # prints the table above
bun run dev
```

The tests check, among other things, that

- the exact solver matches an exhaustive brute-force search on (riders served,
  cost) across five seeded instances;
- it serves a rider that the greedy heuristic strands on a hand-built instance,
  and is never worse and strictly better in aggregate on dense demand;
- wait-bound pruning leaves the feasible graph unchanged;
- pools of three and four match an exhaustive search over every request set,
  vehicle and stop order, in both feasibility and cost;
- every candidate respects the wait and detour limits, and pools never exceed
  capacity;
- the rolling replay accounts for every request and never double-books a
  vehicle.

## Limitations

- A pooled route picks up all its riders before the first drop-off. Routes
  that drop one rider and then pick up another are not enumerated, so a vehicle
  never serves more requests in one window than fit in it at once.
- The saved TLC results come from the earlier pairs-only study. Their finding
  still holds here: no pair was feasible in those samples, and a larger pool
  needs every pair inside it to be feasible.
- Live solves use synthetic demand and straight-line travel times, which the
  holdout above shows are optimistic. TLC results are saved outputs of the
  original Python study (OR-Tools CP-SAT and a C++17 heuristic), not live runs.
- Each window is solved on its own; there is no look-ahead, rebalancing of idle
  vehicles or reassignment of committed routes.
- In a rolling replay the two solvers' fleets diverge after their first
  different decision, so a cost difference there is not an optimality gap. Use
  the single-window benchmark for that comparison.

## Background

The RTV formulation follows Alonso-Mora et al., "On-demand high-capacity
ride-sharing via dynamic trip-vehicle assignment", PNAS 2017. The engine is a
TypeScript port of an earlier Python and C++ implementation of this project.

## Built with

TanStack Start, React, TypeScript, Tailwind CSS, HiGHS (WebAssembly), Recharts,
Vitest.
