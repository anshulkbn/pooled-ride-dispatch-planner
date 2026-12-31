/** Reproducible synthetic requests and vehicles in an NYC-like region. */
import { byId, type Point, type RideRequest, type Vehicle } from "./types";

// Approximate NYC activity clusters (longitude, latitude). Illustrative
// sampling centers, not TLC taxi-zone centroids.
export const NYC_CLUSTERS: readonly { name: string; point: Point }[] = [
  { name: "Midtown Manhattan", point: [-73.9855, 40.758] },
  { name: "Grand Central", point: [-73.9772, 40.7527] },
  { name: "Penn Station", point: [-73.9851, 40.7484] },
  { name: "Williamsburg", point: [-73.9442, 40.7218] },
  { name: "Downtown Brooklyn", point: [-73.9442, 40.6782] },
  { name: "Long Island City / Queens", point: [-73.7949, 40.7282] },
  { name: "LaGuardia area", point: [-73.874, 40.7769] },
  { name: "JFK area", point: [-73.7781, 40.6413] },
  { name: "Bronx", point: [-73.8648, 40.8448] },
];

/** Small seeded generator (mulberry32) with the few draws the simulator needs. */
export class SeededRandom {
  private state: number;
  private spare: number | null = null;

  constructor(seed: number) {
    this.state = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
  }

  uniform(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  integer(maxExclusive: number): number {
    return Math.min(maxExclusive - 1, Math.floor(this.uniform() * maxExclusive));
  }

  normal(mean: number, sd: number): number {
    if (this.spare !== null) {
      const value = this.spare;
      this.spare = null;
      return mean + sd * value;
    }
    const u = Math.max(this.uniform(), 1e-12);
    const v = this.uniform();
    const radius = Math.sqrt(-2 * Math.log(u));
    this.spare = radius * Math.sin(2 * Math.PI * v);
    return mean + sd * radius * Math.cos(2 * Math.PI * v);
  }
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function samplePoint(rng: SeededRandom, center: Point): Point {
  return [
    clamp(rng.normal(center[0], 0.0035), -74.3, -73.65),
    clamp(rng.normal(center[1], 0.0025), 40.48, 41.0),
  ];
}

const pad = (value: number, width: number) => String(value).padStart(width, "0");

export interface RequestGenOptions {
  seed: number;
  horizonS: number;
  maxWaitS: number;
  maxDetourRatio: number;
  maxDetourS: number;
  partySizes?: readonly number[];
}

export function generateRequests(count: number, options: RequestGenOptions): RideRequest[] {
  const partySizes = options.partySizes ?? [1, 1, 1, 2];
  const rng = new SeededRandom(options.seed);
  const requests: RideRequest[] = [];
  for (let index = 0; index < count; index += 1) {
    const originIndex = rng.integer(NYC_CLUSTERS.length);
    let destinationIndex = rng.integer(NYC_CLUSTERS.length - 1);
    if (destinationIndex >= originIndex) destinationIndex += 1;
    const originCenter = NYC_CLUSTERS[originIndex]?.point ?? ([-73.98, 40.75] as const);
    const destinationCenter = NYC_CLUSTERS[destinationIndex]?.point ?? ([-73.98, 40.75] as const);
    const origin = samplePoint(rng, originCenter);
    const destination = samplePoint(rng, destinationCenter);
    requests.push({
      id: `r${pad(index + 1, 6)}`,
      requestTimeS: rng.uniform() * options.horizonS,
      origin,
      destination,
      partySize: partySizes[rng.integer(partySizes.length)] ?? 1,
      maxWaitS: options.maxWaitS,
      maxDetourRatio: options.maxDetourRatio,
      maxDetourS: options.maxDetourS,
    });
  }
  return requests.sort((a, b) => a.requestTimeS - b.requestTimeS || byId(a.id, b.id));
}

export function generateVehicles(count: number, seed: number, capacity: number): Vehicle[] {
  const rng = new SeededRandom(seed);
  const vehicles: Vehicle[] = [];
  for (let index = 0; index < count; index += 1) {
    const center = NYC_CLUSTERS[rng.integer(NYC_CLUSTERS.length)]?.point ?? ([-73.98, 40.75] as const);
    vehicles.push({
      id: `v${pad(index + 1, 5)}`,
      location: samplePoint(rng, center),
      capacity,
      availableAtS: 0,
    });
  }
  return vehicles;
}
