import { escapeHtml as esc } from "../shared/html";
import { planRoute, type Network, type PlannedRoute } from "../shared/track-network";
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

function metres(a: Coordinates, b: Coordinates): number {
  return Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111_195;
}

function passes(points: Coordinates[], place: Coordinates, reach: number): boolean {
  return points.some((point) => metres(point, place) <= reach);
}

/** Whether both routes lead along the same paths, no matter which track draws them. */
export function isSameWay(a: PlannedRoute, b: PlannedRoute, reach: number): boolean {
  if (Math.abs(a.length - b.length) > 50 + a.length / 50) return false;
  const [from, to] = [a.legs.flat(), b.legs.flat()];
  const step = Math.ceil(to.length / 50);
  return to.every((point, index) => index % step > 0 || passes(from, point, 2 * reach));
}

/** Insert a stop into the leg it lies on, otherwise where the route stays shortest. */
export function insertStop(network: Network, plan: RoutePlan, stop: Coordinates): Coordinates[] {
  const { stops, roundTrip } = plan;
  const insert = (index: number) => [...stops.slice(0, index), stop, ...stops.slice(index)];
  if (stops.length < 2) return insert(stops.length);
  const leg = planRoute(network, stops, roundTrip).legs.findIndex((points) => passes(points, stop, 1));
  if (leg >= 0) return insert(leg + 1);
  const choices = Array.from({ length: roundTrip ? stops.length : stops.length - 1 }, (_, index) => insert(index + 1));
  const lengths = choices.map((choice) => planRoute(network, choice, roundTrip).length);
  return choices[lengths.indexOf(Math.min(...lengths))];
}

/** Walk the route the other way round. A round trip keeps its start. */
export function reverseStops(network: Network, plan: RoutePlan): Coordinates[] {
  const { stops, roundTrip, tolerance } = plan;
  if (!roundTrip || stops.length < 2) return [...stops].reverse();
  const reversed = [stops[0], ...stops.slice(1).reverse()];
  const wayBack = planRoute(network, stops, true).legs.at(-1)!;
  const middle = wayBack[Math.floor(wayBack.length / 2)];
  // The former way back is now the way out. It needs a stop of its own if another way is shorter.
  if (passes(planRoute(network, reversed, true).legs[0], middle, tolerance)) return reversed;
  return [reversed[0], { lat: middle.lat, lng: middle.lng }, ...reversed.slice(1)];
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
