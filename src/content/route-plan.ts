import type { Track } from "../shared/geodata";
import { escapeHtml as esc } from "../shared/html";
import { planRoute, type Network, type PlannedRoute, type Section } from "../shared/track-network";
import type { Coordinates } from "../shared/types";

export const MIN_TOLERANCE = 10;
export const MAX_TOLERANCE = 80;

export interface RouteStop extends Coordinates {
  /** Only leads the route along the drawn way. Not numbered. */
  via?: boolean;
}

/** What the user decided. The route itself is worked out from the tracks on the map. */
export interface RoutePlan {
  stops: RouteStop[];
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
export function insertStop(network: Network, plan: RoutePlan, stop: RouteStop): RouteStop[] {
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
export function reverseStops(network: Network, plan: RoutePlan): RouteStop[] {
  const { stops, roundTrip, tolerance } = plan;
  if (!roundTrip || stops.length < 2) return [...stops].reverse();
  const reversed = [stops[0], ...stops.slice(1).reverse()];
  const wayBack = planRoute(network, stops, true).legs.at(-1)!;
  const middle = wayBack[Math.floor(wayBack.length / 2)];
  // The former way back is now the way out. It needs a stop of its own if another way is shorter.
  if (passes(planRoute(network, reversed, true).legs[0], middle, tolerance)) return reversed;
  return [reversed[0], { lat: middle.lat, lng: middle.lng, via: true }, ...reversed.slice(1)];
}

/** Where a place lies on the route: in which leg and how far from the start. */
function locate(route: PlannedRoute | undefined, place: Coordinates, reach: number): { leg: number; at: number } | undefined {
  let best: { leg: number; at: number; gap: number } | undefined;
  let at = 0;
  route?.legs.forEach((points, leg) => points.forEach((point, index) => {
    if (index) at += metres(points[index - 1], point);
    const gap = metres(point, place);
    if (gap <= reach && gap < (best?.gap ?? Infinity)) best = { leg, at, gap };
  }));
  return best;
}

export interface StrokeResult {
  stops: RouteStop[];
  /** Part of the earlier route was given up. */
  replaced: boolean;
}

/** Add a pencil stroke to the route. From an end of the route it goes on there, between two
 *  places of the route it moves the part in between, and from the middle it starts anew there.
 *  reach: how close to the route a stroke counts as touching it, in metres. */
export function applyStroke(plan: RoutePlan, route: PlannedRoute | undefined, drawn: Coordinates[], reach: number): StrokeResult {
  const { stops } = plan;
  const via = drawn.slice(1, -1).map((stop) => ({ ...stop, via: true }));
  const [start, end] = [drawn[0], drawn.at(-1)!];
  const asVia = (stop: Coordinates, neighbour: Coordinates | undefined) => neighbour && metres(stop, neighbour) < 1 ? [] : [{ ...stop, via: true }];
  if (!stops.length) return { stops: [start, ...via, end], replaced: false };
  const [first, last] = [stops[0], stops.at(-1)!];
  const touches = (a: Coordinates, b: Coordinates) => metres(a, b) <= reach;

  if (touches(start, last)) return { stops: [...stops, ...via, end], replaced: false };
  const [from, to] = [locate(route, start, reach), locate(route, end, reach)];
  if (from && to && Math.abs(from.at - to.at) > reach) {
    if (from.at > to.at) return applyStroke(plan, route, [...drawn].reverse(), reach);
    const [head, tail] = [stops.slice(0, from.leg + 1), stops.slice(to.leg + 1)];
    return { stops: [...head, ...asVia(start, head.at(-1)), ...via, ...asVia(end, tail[0]), ...tail], replaced: true };
  }
  if (touches(end, first)) return { stops: [start, ...via, ...stops], replaced: false };
  if (touches(start, first)) return { stops: [end, ...via.reverse(), ...stops], replaced: false };
  if (from) {
    const head = stops.slice(0, from.leg + 1);
    return { stops: [...head, ...asVia(start, head.at(-1)), ...via, end], replaced: true };
  }
  if (to) {
    const tail = stops.slice(to.leg + 1);
    return { stops: [start, ...via, ...asVia(end, tail[0]), ...tail], replaced: true };
  }
  return { stops: [...stops, { ...start, via: true }, ...via, end], replaced: false };
}

/** Add a whole section, in the direction that keeps the route shortest. */
export function applySection(network: Network, plan: RoutePlan, { line, from, to }: Section): RouteStop[] {
  const at = (index: number) => {
    const { lat, lng } = network.lines[line].points[index];
    return { lat, lng };
  };
  const middle = to - from > 1 ? [{ ...at(Math.floor((from + to) / 2)), via: true }] : [];
  const section = [at(from), ...middle, at(to)];
  const { stops } = plan;
  if (!stops.length) return section;
  // The first section has no direction yet; the second one decides it.
  const isOpen = stops.length <= 3 && stops.slice(1, -1).every((stop) => stop.via);
  const starts = isOpen ? [stops, [...stops].reverse()] : [stops];
  const choices = starts.flatMap((before) => [section, [...section].reverse()].map(([start, ...rest]) => {
    const joins = metres(start, before.at(-1)!) < 1;
    return [...before, ...(joins ? [] : [{ ...start, via: true }]), ...rest];
  }));
  const lengths = choices.map((choice) => planRoute(network, choice, false).length);
  return choices[lengths.indexOf(Math.min(...lengths))];
}

export interface RouteSource {
  title: string;
  url: string;
}

/** A GPX file with the given tracks and links to the reports they come from. */
export function tracksGpx(name: string, tracks: Track[], sources: RouteSource[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="HikrPlus" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${esc(name)}</name>
${sources.map(({ title, url }) => `    <link href="${esc(url)}"><text>${esc(title)}</text></link>\n`).join("")}  </metadata>
${tracks.map((track) => `  <trk>
    <name>${esc(track.name ?? name)}</name>
    <trkseg>
${track.points.map(({ lat, lng, ele }) => `      <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}">${ele === undefined ? "" : `<ele>${ele.toFixed(1)}</ele>`}</trkpt>`).join("\n")}
    </trkseg>
  </trk>
`).join("")}</gpx>
`;
}

/** The route as one continuous track. */
export function routeGpx(name: string, route: PlannedRoute, sources: RouteSource[]): string {
  const points = route.parts.flatMap((part) => part.points)
    .filter((point, index, all) => index === 0 || point.lat !== all[index - 1].lat || point.lng !== all[index - 1].lng);
  return tracksGpx(name, [{ points }], sources);
}
