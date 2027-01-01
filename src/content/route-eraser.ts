import type { TrackPoint } from "../shared/geodata";
import { nearestPosition, pathFinder, type Network, type PlannedRoute, type Position } from "../shared/track-network";
import { fewestStops } from "../shared/track-trace";
import type { Coordinates } from "../shared/types";
import { metres, type RoutePlan, type RouteStop } from "./route-plan";

/** Makes an erased stretch so expensive that any other way is better. */
const ERASED_FACTOR = 1000;

interface Place extends Coordinates {
  /** Metres from the start of the route. */
  at: number;
}

interface Run {
  from: Place;
  to: Place;
}

/** Distance between a place and the line from a to b. */
function gapTo(place: Coordinates, a: Coordinates, b: Coordinates): number {
  const scale = Math.cos(place.lat * Math.PI / 180);
  const [dx, dy] = [(b.lng - a.lng) * scale, b.lat - a.lat];
  const [px, py] = [(place.lng - a.lng) * scale, place.lat - a.lat];
  const part = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
  return metres(place, { lat: a.lat + (b.lat - a.lat) * part, lng: a.lng + (b.lng - a.lng) * part });
}

export function isOnRoute(route: PlannedRoute | undefined, place: Coordinates, reach: number): boolean {
  return Boolean(route?.legs.some((points) => points.some((point, index) => index > 0 && gapTo(place, points[index - 1], point) <= reach)));
}

/** Collects which stretches of a route the eraser has touched. */
export class Eraser {
  private readonly places: Place[] = [];
  private readonly erased: boolean[] = [];
  private last: Coordinates | undefined;

  constructor(readonly route: PlannedRoute, readonly radius: number) {
    let before: TrackPoint | undefined;
    let at = 0;
    for (const point of route.legs.flat()) {
      const length = before ? metres(before, point) : 0;
      // Recorded points may be farther apart than the eraser is wide.
      const steps = Math.max(1, Math.ceil(length / (radius / 2)));
      for (let step = before ? 1 : steps; step <= steps; step++) {
        const from = before ?? point;
        const part = step / steps;
        this.places.push({ lat: from.lat + (point.lat - from.lat) * part, lng: from.lng + (point.lng - from.lng) * part, at: at + length * part });
      }
      at += length;
      before = point;
    }
  }

  get length(): number {
    return this.places.at(-1)?.at ?? 0;
  }

  add(point: Coordinates): void {
    const from = this.last ?? point;
    this.places.forEach((place, index) => { this.erased[index] ||= gapTo(place, from, point) <= this.radius; });
    this.last = point;
  }

  /** The erased stretches as lines. */
  pieces(): Place[][] {
    const pieces: Place[][] = [];
    this.places.forEach((place, index) => {
      if (!this.erased[index]) return;
      if (!this.erased[index - 1]) pieces.push([]);
      pieces.at(-1)!.push(place);
    });
    const lengths = pieces.map((piece) => piece.at(-1)!.at - piece[0].at);
    // Another part of the route that the eraser only crossed is not meant.
    const isLong = Math.max(...lengths) > 3 * this.radius;
    return pieces.filter((_, index) => !isLong || lengths[index] > 2.5 * this.radius);
  }

  runs(): Run[] {
    const runs = this.pieces().map((piece) => ({ from: piece[0], to: piece.at(-1)! }));
    const isNear = (a: Place, b: Place) => metres(a, b) <= 2 * this.radius;
    for (let index = 0; index < runs.length; index++) {
      const { from, to } = runs[index];
      // The way there and back on the same path: what lies beyond is cut off as well.
      const back = runs.map((run, other) => other > index && isNear(from, run.to) && isNear(to, run.from)).lastIndexOf(true);
      const isWholeRoute = back > index && from.at <= this.radius && runs[back].to.at >= this.length - this.radius;
      if (back > index && !isWholeRoute) runs.splice(index, back - index + 1, { from, to: runs[back].to });
    }
    return runs;
  }
}

const keyOf = ({ line, index }: Position) => `${line}:${index}`;

export interface EraseResult {
  stops: RouteStop[];
  roundTrip: boolean;
  /** A stretch had to stay, as no other way leads past it. */
  isBlocked: boolean;
}

/** Take the erased stretches out of the route. At an end the route gets shorter, a side trip
 *  disappears, and anywhere else the route takes another way. The rest stays as it is. */
export function eraseRoute(network: Network, plan: Pick<RoutePlan, "stops" | "roundTrip">, eraser: Eraser): EraseResult {
  const { route, radius, length: total } = eraser;
  let { roundTrip } = plan;
  let isBlocked = false;

  let at = 0;
  const entries = plan.stops.map((stop, index): { stop: RouteStop; at: number } => {
    const entry = { stop, at };
    const points = route.legs[index] ?? [];
    for (let i = 1; i < points.length; i++) at += metres(points[i - 1], points[i]);
    return entry;
  });
  const runs = eraser.runs();
  const isStart = ({ from }: Run) => from.at <= radius;
  const isEnd = ({ to }: Run) => to.at >= total - radius;
  if (runs.some((run) => isStart(run) && isEnd(run))) return { stops: [], roundTrip, isBlocked };
  if (roundTrip && runs.some((run) => isStart(run) || isEnd(run))) {
    // The circle is open now, so its way back becomes an ordinary part of the route.
    roundTrip = false;
    entries.push({ stop: entries[0].stop, at: total });
  }

  // Where every recorded point of the route lies in the network.
  const positions = new Map<Coordinates, Position>();
  const wanted = new Set<Coordinates>(route.legs.flat());
  network.lines.forEach(({ points }, line) => points.forEach((point, index) => { if (wanted.has(point)) positions.set(point, { line, index }); }));
  const walked: { position?: Position; at: number }[] = [];
  let before: Coordinates | undefined;
  for (const point of route.legs.flat()) {
    walked.push({ position: positions.get(point), at: (walked.at(-1)?.at ?? 0) + (before ? metres(before, point) : 0) });
    before = point;
  }
  const used = new Map<number, [number, number][]>();
  for (const { from, to } of runs) {
    for (let index = 1; index < walked.length; index++) {
      const [a, b] = [walked[index - 1], walked[index]];
      if (!a.position || a.position.line !== b.position?.line || b.at <= from.at || a.at >= to.at || a.position.index === b.position.index) continue;
      const ranges = used.get(a.position.line) ?? [];
      used.set(a.position.line, ranges);
      const range: [number, number] = [Math.min(a.position.index, b.position.index), Math.max(a.position.index, b.position.index)];
      // The same stretch walked twice must not count twice.
      if (!ranges.some(([low, high]) => low <= range[0] && range[1] <= high)) ranges.push(range);
    }
  }

  const place = ({ lat, lng }: Coordinates): RouteStop => ({ lat, lng });
  const finder = pathFinder(network);
  // From the end to the start, so that the earlier stretches keep their place.
  for (const run of [...runs].reverse()) {
    const { from, to } = run;
    if (isStart(run)) {
      entries.splice(0, entries.filter((entry) => entry.at <= to.at).length, { stop: place(to), at: to.at });
      continue;
    }
    if (isEnd(run)) {
      const kept = entries.filter((entry) => entry.at < from.at);
      entries.splice(kept.length, Infinity, { stop: place(from), at: from.at });
      continue;
    }
    const [start, end] = [nearestPosition(network, from), nearestPosition(network, to)];
    const [way] = start && end ? finder.search(start, [end], { used, factor: ERASED_FACTOR }) : [];
    const steps = way?.steps() ?? [];
    const erased = steps.reduce((sum, step) => {
      if (!step.section) return sum;
      const [low, high] = [Math.min(step.from.index, step.to.index), Math.max(step.from.index, step.to.index)];
      const { at: along } = network.lines[step.section.line];
      return sum + (used.get(step.section.line) ?? []).reduce((part, [a, b]) => part + Math.max(0, along[Math.min(high, b)] - along[Math.max(low, a)]), 0);
    }, 0);
    if (!way || erased > (to.at - from.at) / 2) {
      isBlocked = true;
      continue;
    }
    // The new way may first lead back along the route to the next junction. That part is dropped.
    const head = new Map(walked.flatMap(({ position, at }) => position && at <= from.at ? [[keyOf(position), at] as const] : []));
    const tail = new Map([...walked].reverse().flatMap(({ position, at }) => position && at >= to.at ? [[keyOf(position), at] as const] : []));
    const chain = [start!, ...steps.flatMap(({ from: a, to: b, section }) => {
      if (!section) return [b];
      const direction = Math.sign(b.index - a.index);
      return Array.from({ length: Math.abs(b.index - a.index) }, (_, index) => ({ line: a.line, index: a.index + direction * (index + 1) }));
    })];
    let first = 0;
    while (first < chain.length - 1 && head.has(keyOf(chain[first + 1]))) first++;
    let last = chain.length - 1;
    while (last > first && tail.has(keyOf(chain[last - 1]))) last--;
    const leaves = first ? head.get(keyOf(chain[first]))! : from.at;
    const returns = last < chain.length - 1 ? tail.get(keyOf(chain[last]))! : to.at;
    // Every tenth point is enough to recognise the way.
    const pins = fewestStops(network, chain.slice(first, last + 1).filter((_, index, all) => index % 10 === 0 || index === all.length - 1));
    const kept = [entries.filter((entry) => entry.at <= leaves), entries.filter((entry) => entry.at >= returns)];
    const middle = pins.map((stop) => ({ ...stop, via: true }));
    if (middle.length && kept[0].length && metres(middle[0], kept[0].at(-1)!.stop) < 1) middle.shift();
    if (middle.length && kept[1].length && metres(middle.at(-1)!, kept[1][0].stop) < 1) middle.pop();
    entries.splice(0, Infinity, ...kept[0], ...middle.map((stop) => ({ stop, at: leaves })), ...kept[1]);
  }
  const stops = entries.map(({ stop }) => stop);
  return { stops: stops.length > 1 ? stops : [], roundTrip, isBlocked };
}
