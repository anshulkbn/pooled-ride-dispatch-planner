/** Coordinate travel-time model: great-circle distance × road circuity ÷ average speed. */
import type { Point, TravelModelConfig } from "./types";

const toRad = (deg: number) => (deg * Math.PI) / 180;

export function greatCircleDistanceM(a: Point, b: Point): number {
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const dLat = lat2 - lat1;
  const dLon = toRad(b[0]) - toRad(a[0]);
  const haversine =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export class TravelTimeModel {
  readonly averageSpeedMps: number;
  readonly roadCircuity: number;

  constructor(config: TravelModelConfig) {
    if (config.averageSpeedMps <= 0) throw new Error("Average speed must be positive");
    if (config.roadCircuity < 1) throw new Error("Road circuity must be at least 1");
    this.averageSpeedMps = config.averageSpeedMps;
    this.roadCircuity = config.roadCircuity;
  }

  travelTimeS(a: Point, b: Point): number {
    return (greatCircleDistanceM(a, b) * this.roadCircuity) / this.averageSpeedMps;
  }

  /** Admissible lower bound; this model does not vary by departure time. */
  minimumTravelTimeS(a: Point, b: Point): number {
    return this.travelTimeS(a, b);
  }
}
