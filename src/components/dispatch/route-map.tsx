import { useMemo } from "react";

import type { Point } from "@/lib/dispatch/types";

export interface MapMarker {
  id: string;
  point: Point;
}

export interface MapRoute {
  id: string;
  label: string;
  /** Vehicle start, when known; drawn as a dashed approach leg. */
  start?: Point;
  stops: { point: Point; action: "pickup" | "dropoff"; requestId: string }[];
  pooled: boolean;
  color?: string;
}

const WIDTH = 1000;
const PAD = { left: 108, right: 24, top: 20, bottom: 64 };
const FONT = 19;

function ticks(min: number, max: number, count: number): number[] {
  const span = max - min;
  if (span <= 0) return [min];
  const raw = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? raw;
  const values: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-12; v += step) values.push(v);
  return values;
}

/** Longitude/latitude scatter of requests with the selected vehicle routes. */
export function RouteMap({
  pickups,
  dropoffs,
  vehicles = [],
  routes,
  highlightId,
  dense = false,
  description,
}: {
  pickups: MapMarker[];
  dropoffs: MapMarker[];
  vehicles?: MapMarker[];
  routes: MapRoute[];
  highlightId?: string | null;
  dense?: boolean;
  description: string;
}) {
  const projection = useMemo(() => {
    const points = [
      ...pickups.map((m) => m.point),
      ...dropoffs.map((m) => m.point),
      ...vehicles.map((m) => m.point),
    ];
    if (points.length === 0) return null;
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const [lon, lat] of points) {
      minLon = Math.min(minLon, lon);
      maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
    }
    const padLon = Math.max((maxLon - minLon) * 0.05, 0.004);
    const padLat = Math.max((maxLat - minLat) * 0.05, 0.004);
    minLon -= padLon;
    maxLon += padLon;
    minLat -= padLat;
    maxLat += padLat;
    // Keep distances roughly true to scale at this latitude.
    const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
    const innerW = WIDTH - PAD.left - PAD.right;
    // Shape the plot to the data so it fills the panel, within sensible limits.
    const innerH = Math.min(900, Math.max(440, (innerW * (maxLat - minLat)) / ((maxLon - minLon) * kx)));
    const height = innerH + PAD.top + PAD.bottom;
    const scale = Math.min(innerW / ((maxLon - minLon) * kx), innerH / (maxLat - minLat));
    const offsetX = PAD.left + (innerW - (maxLon - minLon) * kx * scale) / 2;
    const offsetY = PAD.top + (innerH - (maxLat - minLat) * scale) / 2;
    return {
      height,
      x: (lon: number) => offsetX + (lon - minLon) * kx * scale,
      y: (lat: number) => offsetY + (maxLat - lat) * scale,
      lonTicks: ticks(minLon, maxLon, 6),
      latTicks: ticks(minLat, maxLat, 5),
    };
  }, [pickups, dropoffs, vehicles]);

  if (!projection) return null;
  const { x, y, height: HEIGHT } = projection;
  const xy = (p: Point) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`;

  return (
    <div className="space-y-3">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={description}
        className="h-auto w-full rounded-md bg-background/60"
      >
        {projection.lonTicks.map((lon) => (
          <g key={`lon-${lon}`}>
            <line x1={x(lon)} x2={x(lon)} y1={PAD.top} y2={HEIGHT - PAD.bottom} stroke="var(--border)" strokeWidth="1" opacity="0.6" />
            <text x={x(lon)} y={HEIGHT - PAD.bottom + 24} textAnchor="middle" fontSize={FONT} fill="var(--muted-foreground)" className="num">
              {lon.toFixed(2)}
            </text>
          </g>
        ))}
        {projection.latTicks.map((lat) => (
          <g key={`lat-${lat}`}>
            <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(lat)} y2={y(lat)} stroke="var(--border)" strokeWidth="1" opacity="0.6" />
            <text x={PAD.left - 10} y={y(lat) + 6} textAnchor="end" fontSize={FONT} fill="var(--muted-foreground)" className="num">
              {lat.toFixed(2)}
            </text>
          </g>
        ))}
        <text x={(PAD.left + WIDTH - PAD.right) / 2} y={HEIGHT - 8} textAnchor="middle" fontSize={FONT} fill="var(--muted-foreground)">
          Longitude
        </text>
        <text x={18} y={(PAD.top + HEIGHT - PAD.bottom) / 2} textAnchor="middle" fontSize={FONT} fill="var(--muted-foreground)" transform={`rotate(-90 18 ${(PAD.top + HEIGHT - PAD.bottom) / 2})`}>
          Latitude
        </text>

        {routes.map((route) => {
          const color = route.color ?? (route.pooled ? "var(--pool)" : "var(--solo)");
          const dimmed = highlightId != null && highlightId !== route.id;
          const active = highlightId === route.id;
          const first = route.stops[0];
          return (
            <g key={route.id} opacity={dimmed ? 0.12 : dense && !active ? 0.55 : 0.95}>
              <title>{route.label}</title>
              {route.start && first ? (
                <polyline
                  points={`${xy(route.start)} ${xy(first.point)}`}
                  fill="none"
                  stroke={color}
                  strokeWidth={dense ? 1.5 : 2.5}
                  strokeDasharray="6 8"
                  opacity="0.7"
                />
              ) : null}
              <polyline
                points={route.stops.map((s) => xy(s.point)).join(" ")}
                fill="none"
                stroke={color}
                strokeWidth={active ? 7 : dense ? 2.5 : 4}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
          );
        })}

        {dropoffs.map((m) => {
          const cx = x(m.point[0]);
          const cy = y(m.point[1]);
          const r = dense ? 5 : 7;
          return (
            <g key={`d-${m.id}`} stroke="var(--dropoff)" strokeWidth="2.6" strokeLinecap="round">
              <title>{`Drop-off ${m.id}`}</title>
              <line x1={cx - r} y1={cy - r} x2={cx + r} y2={cy + r} />
              <line x1={cx - r} y1={cy + r} x2={cx + r} y2={cy - r} />
            </g>
          );
        })}
        {pickups.map((m) => (
          <circle key={`p-${m.id}`} cx={x(m.point[0])} cy={y(m.point[1])} r={dense ? 5 : 7.5} fill="var(--pickup)" stroke="var(--background)" strokeWidth="1.5">
            <title>{`Pickup ${m.id}`}</title>
          </circle>
        ))}
        {vehicles.map((m) => (
          <rect key={`v-${m.id}`} x={x(m.point[0]) - 6} y={y(m.point[1]) - 6} width="12" height="12" fill="var(--vehicle)" stroke="var(--background)" strokeWidth="1" transform={`rotate(45 ${x(m.point[0])} ${y(m.point[1])})`}>
            <title>{`Vehicle ${m.id} start`}</title>
          </rect>
        ))}
      </svg>
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-pickup" /> Pickups
        </li>
        <li className="flex items-center gap-1.5">
          <span className="num font-medium leading-none text-dropoff">×</span> Drop-offs
        </li>
        {vehicles.length > 0 ? (
          <li className="flex items-center gap-1.5">
            <span className="size-2 rotate-45 bg-vehicle" /> Vehicle start
          </li>
        ) : null}
        <li className="flex items-center gap-1.5">
          <span className="h-0.5 w-5 bg-solo" /> Solo route
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-0.5 w-5 bg-pool" /> Pooled route
        </li>
      </ul>
    </div>
  );
}
