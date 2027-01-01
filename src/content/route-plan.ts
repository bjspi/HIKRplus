import { escapeHtml as esc } from "../shared/html";
import type { PlannedRoute } from "../shared/track-network";
import type { Coordinates } from "../shared/types";

export const MIN_TOLERANCE = 10;
export const MAX_TOLERANCE = 80;

/** What the user decided. The route itself is worked out from the tracks on the map. */
export interface RoutePlan {
  stops: Coordinates[];
  roundTrip: boolean;
  /** Tracks closer together than this many metres count as the same path. */
  tolerance: number;
}

export const EMPTY_PLAN: RoutePlan = { stops: [], roundTrip: false, tolerance: 30 };

/** Put a stop between the two neighbours where it causes the smallest detour. */
export function insertStop(stops: Coordinates[], stop: Coordinates, roundTrip: boolean): Coordinates[] {
  const scale = Math.cos(stop.lat * Math.PI / 180);
  const gap = (a: Coordinates, b: Coordinates) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * scale);
  let best = { index: stops.length, detour: Infinity };
  for (let index = 1; index < stops.length + (roundTrip ? 1 : 0); index++) {
    const [from, to] = [stops[index - 1], stops[index % stops.length]];
    const detour = gap(from, stop) + gap(stop, to) - gap(from, to);
    if (detour < best.detour) best = { index, detour };
  }
  return [...stops.slice(0, best.index), stop, ...stops.slice(best.index)];
}

export interface RouteSource {
  title: string;
  url: string;
}

/** A GPX file with one continuous track and links to the reports it is based on. */
export function routeGpx(name: string, route: PlannedRoute, sources: RouteSource[]): string {
  const points = route.parts.flatMap((part) => part.points)
    .filter((point, index, all) => index === 0 || point.lat !== all[index - 1].lat || point.lng !== all[index - 1].lng);
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="HikrPlus" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${esc(name)}</name>
${sources.map(({ title, url }) => `    <link href="${esc(url)}"><text>${esc(title)}</text></link>\n`).join("")}  </metadata>
  <trk>
    <name>${esc(name)}</name>
    <trkseg>
${points.map(({ lat, lng, ele }) => `      <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}">${ele === undefined ? "" : `<ele>${ele.toFixed(1)}</ele>`}</trkpt>`).join("\n")}
    </trkseg>
  </trk>
</gpx>
`;
}
