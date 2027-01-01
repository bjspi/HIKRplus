import type { TrackPoint } from "../shared/geodata";
import { nearestPosition, pathFinder, type Network, type PlannedRoute, type Position } from "../shared/track-network";
import { fewestStops } from "../shared/track-trace";
import type { Coordinates } from "../shared/types";
import { fromPieces, metres, piecesOf, wayBackPins, type RoutePlan, type RouteStop } from "./route-plan";

/** Makes an erased stretch so expensive that any other way is better. */
const ERASED_FACTOR = 1000;

interface Place extends Coordinates {
  /** Metres from the start of the route. A gap counts as one metre, so that its ends differ. */
  at: number;
  /** The first place after a gap. */
  isStart?: boolean;
}

/** Every recorded point of the route with its distance from the start, leg by leg. */
function measure(route: PlannedRoute): (Place & { point: TrackPoint })[][] {
  let before: TrackPoint | undefined;
  let at = 0;
  return route.legs.map((points) => points.map((point, index) => {
    const length = before ? metres(before, point) : 0;
    const isStart = !before || (index === 0 && length > 1);
    at += !before ? 0 : isStart ? 1 : length;
    before = point;
    return { point, lat: point.lat, lng: point.lng, at, isStart };
  }));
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
    measure(route).flat().forEach((place, index, all) => {
      const before = all[index - 1];
      if (place.isStart) {
        this.places.push(place);
        return;
      }
      // Recorded points may be farther apart than the eraser is wide.
      const length = place.at - before.at;
      const steps = Math.max(1, Math.ceil(length / (radius / 2)));
      for (let step = 1; step <= steps; step++) {
        const part = step / steps;
        this.places.push({ lat: before.lat + (place.lat - before.lat) * part, lng: before.lng + (place.lng - before.lng) * part, at: before.at + length * part });
      }
    });
  }

  get length(): number {
    return this.places.at(-1)?.at ?? 0;
  }

  add(point: Coordinates): void {
    const from = this.last ?? point;
    // Most of a long route is far away, which a look at the latitude already tells.
    const margin = this.radius / 111_000;
    const [low, high] = [Math.min(from.lat, point.lat) - margin, Math.max(from.lat, point.lat) + margin];
    for (let index = 0; index < this.places.length; index++) {
      const place = this.places[index];
      if (place.lat >= low && place.lat <= high && gapTo(place, from, point) <= this.radius) this.erased[index] = true;
    }
    this.last = point;
  }

  /** Everything that will be removed, as lines. */
  preview(): Place[][] {
    return this.runs().map(({ from, to }) => this.places.slice(this.places.indexOf(from), this.places.indexOf(to) + 1));
  }

  /** Whether the route leads back from a to b on the way it took from a. */
  private isThereAndBack(a: Place, b: Place): boolean {
    const island = this.places.slice(this.places.indexOf(a), this.places.indexOf(b) + 1);
    if (island.some(({ isStart }, index) => index > 0 && isStart)) return false;
    const half = (b.at - a.at) / 2;
    let back = island.length - 1;
    return island.every((place) => {
      const gone = place.at - a.at;
      if (gone > half) return true;
      while (back > 0 && b.at - island[back].at < gone) back--;
      return metres(place, island[back]) <= 2 * this.radius;
    });
  }

  /** The erased stretches as lines. */
  private pieces(): Place[][] {
    const pieces: Place[][] = [];
    this.places.forEach((place, index) => {
      if (!this.erased[index]) return;
      if (!this.erased[index - 1] || place.isStart) pieces.push([]);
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
      const back = runs.map((run, other) => other > index && isNear(from, run.to) && isNear(to, run.from) && this.isThereAndBack(to, run.from)).lastIndexOf(true);
      const isWholeRoute = back > index && from.at <= this.radius && runs[back].to.at >= this.length - this.radius;
      if (back > index && !isWholeRoute) runs.splice(index, back - index + 1, { from, to: runs[back].to });
    }
    return runs;
  }
}

const place = ({ lat, lng }: Coordinates): RouteStop => ({ lat, lng });
const keyOf = ({ line, index }: Position) => `${line}:${index}`;

export interface EraseResult {
  stops: RouteStop[];
  roundTrip: boolean;
  /** The same route, but with another way where a gap is left now. */
  suggestion?: RouteStop[];
}

interface Entry {
  stop: RouteStop;
  at: number;
}

interface OtherWay {
  /** Metres from the start of the route where it leaves and comes back. */
  leaves: number;
  returns: number;
  length: number;
  stops: RouteStop[];
}

/** Take the erased stretches out of the route. At an end the route gets shorter and a side trip
 *  disappears. Anywhere else a gap stays, together with a suggestion how to close it. */
export function eraseRoute(network: Network, plan: Pick<RoutePlan, "stops" | "roundTrip">, eraser: Eraser): EraseResult {
  const { route, radius } = eraser;
  const runs = eraser.runs();
  let { roundTrip } = plan;
  const legs = measure(route);
  const walked = legs.flat();
  let at = 0;
  const entries = piecesOf(plan.stops).map((piece) => piece.map((stop): Entry => ({ stop, at: 0 })));
  entries.flat().forEach((entry, index) => {
    entry.at = legs[index]?.[0]?.at ?? at;
    at = legs[index]?.at(-1)?.at ?? at;
  });

  // Where every recorded point of the route lies in the network.
  const positions = new Map<Coordinates, Position>();
  const wanted = new Set<Coordinates>(walked.map(({ point }) => point));
  network.lines.forEach(({ points }, line) => points.forEach((point, index) => { if (wanted.has(point)) positions.set(point, { line, index }); }));

  const last = entries.at(-1)?.at(-1);
  if (!last || !runs.length) return { stops: plan.stops, roundTrip };
  if (roundTrip) {
    entries.at(-1)!.push(...wayBackPins(network, route).map((stop): Entry => ({
      stop, at: walked.find((place) => place.at >= last.at && metres(place, stop) < 1)?.at ?? last.at
    })));
    if (runs.some(({ from, to }) => from.at <= radius || to.at > last.at)) {
      // The circle is open now, so its way back becomes an ordinary part of the route.
      roundTrip = false;
      entries.at(-1)!.push({ stop: place(entries[0][0].stop), at: walked.at(-1)!.at });
    }
  }

  const used = new Map<number, [number, number][]>();
  for (const { from, to } of runs) {
    for (let index = 1; index < walked.length; index++) {
      const [a, b] = [walked[index - 1], walked[index]];
      if (b.isStart || b.at <= from.at || a.at >= to.at) continue;
      const [low, high] = [positions.get(a.point), positions.get(b.point)];
      if (!low || low.line !== high?.line || low.index === high.index) continue;
      const ranges = used.get(low.line) ?? [];
      used.set(low.line, ranges);
      const range: [number, number] = [Math.min(low.index, high.index), Math.max(low.index, high.index)];
      // The same stretch walked twice must not count twice.
      if (!ranges.some(([from, to]) => from <= range[0] && range[1] <= to)) ranges.push(range);
    }
  }

  /** The best way around an erased stretch, if there is one. */
  function otherWay({ from, to }: Run): OtherWay | undefined {
    const [start, end] = [nearestPosition(network, from), nearestPosition(network, to)];
    const [way] = start && end ? pathFinder(network).search(start, [end], { used, factor: ERASED_FACTOR }) : [];
    if (!way) return undefined;
    const steps = way.steps();
    const erased = steps.reduce((sum, step) => {
      if (!step.section) return sum;
      const [low, high] = [Math.min(step.from.index, step.to.index), Math.max(step.from.index, step.to.index)];
      const { at: along } = network.lines[step.section.line];
      return sum + (used.get(step.section.line) ?? []).reduce((part, [a, b]) => part + Math.max(0, along[Math.min(high, b)] - along[Math.max(low, a)]), 0);
    }, 0);
    if (erased > (to.at - from.at) / 2) return undefined;
    // It may first lead back along the route to the next junction. That part is dropped.
    const known = walked.flatMap(({ point, at }) => {
      const position = positions.get(point);
      return position ? [[keyOf(position), at] as const] : [];
    });
    const head = new Map(known.filter(([, at]) => at <= from.at));
    const tail = new Map(known.filter(([, at]) => at >= to.at).reverse());
    const chain = [start!, ...steps.flatMap(({ from: a, to: b, section }) => {
      if (!section) return [b];
      const direction = Math.sign(b.index - a.index);
      return Array.from({ length: Math.abs(b.index - a.index) }, (_, index) => ({ line: a.line, index: a.index + direction * (index + 1) }));
    })];
    // A numbered stop is a destination, so the part that leads back to it stays.
    const numbered = entries.flat().filter(({ stop }) => !stop.via).map((entry) => entry.at);
    const earliest = Math.max(...numbered.filter((at) => at <= from.at));
    const latest = Math.min(...numbered.filter((at) => at >= to.at));
    /** How many places the way shares with the route, without jumping to a much earlier or later part of it. */
    function shared(places: Position[], visits: Map<string, number>, from: number): number {
      const pointOf = ({ line, index }: Position) => network.lines[line].points[index];
      let count = 0;
      for (let at = from; count < places.length - 1; count++) {
        const next = visits.get(keyOf(places[count + 1]));
        if (next === undefined || next < earliest || next > latest || Math.abs(next - at) > metres(pointOf(places[count]), pointOf(places[count + 1])) + 4 * radius) break;
        at = next;
      }
      return count;
    }
    const first = shared(chain, head, from.at);
    const until = Math.max(first, chain.length - 1 - shared([...chain].reverse(), tail, to.at));
    // Every tenth point is enough to recognise the way.
    const pins = fewestStops(network, chain.slice(first, until + 1).filter((_, index, all) => index % 10 === 0 || index === all.length - 1));
    return {
      leaves: first ? head.get(keyOf(chain[first]))! : from.at,
      returns: until < chain.length - 1 ? tail.get(keyOf(chain[until]))! : to.at,
      length: steps.reduce((sum, step) => sum + step.length, 0),
      stops: pins.map((stop) => ({ ...stop, via: true }))
    };
  }
  const ways = runs.map(otherWay);

  let hasGap = false;
  let hasSuggestion = false;
  function cut(isClosing: boolean): RouteStop[] {
    const pieces = entries.map((piece) => [...piece]);
    // From the end to the start, so that the earlier stretches keep their place.
    for (let index = runs.length - 1; index >= 0; index--) {
      const { from, to } = runs[index];
      const number = pieces.map((piece) => piece.length > 1 && piece[0].at <= from.at + 1e-6).lastIndexOf(true);
      if (number < 0) continue;
      const piece = pieces[number];
      const before = piece.filter((entry) => entry.at < from.at);
      const after = piece.filter((entry) => entry.at > to.at);
      const isStart = from.at - piece[0].at <= radius;
      const isEnd = piece.at(-1)!.at - to.at <= radius;
      if (isStart || isEnd) {
        pieces.splice(number, 1, ...isStart && isEnd ? [] : isStart ? [[{ stop: place(to), at: to.at }, ...after]] : [[...before, { stop: place(from), at: from.at }]]);
        continue;
      }
      const way = ways[index];
      // Where both ends meet, a side trip was erased, and nothing is missing.
      if (way && (isClosing || way.length <= 4 * radius)) {
        const [head, tail] = [piece.filter((entry) => entry.at <= way.leaves), piece.filter((entry) => entry.at >= way.returns)];
        const middle = [...way.stops];
        if (middle.length && head.length && metres(middle[0], head.at(-1)!.stop) < 1) middle.shift();
        if (middle.length && tail.length && metres(middle.at(-1)!, tail[0].stop) < 1) middle.pop();
        pieces.splice(number, 1, [...head, ...middle.map((stop) => ({ stop, at: way.leaves })), ...tail]);
        if (way.length > 4 * radius) hasSuggestion = true;
        continue;
      }
      hasGap = true;
      pieces.splice(number, 1, [...before, { stop: { ...place(from), via: true }, at: from.at }], [{ stop: { ...place(to), via: true }, at: to.at }, ...after]);
    }
    return fromPieces(pieces.map((piece) => piece.map(({ stop }) => stop)));
  }
  const closed = cut(true);
  const stops = cut(false);
  return { stops, roundTrip, suggestion: hasGap && hasSuggestion ? closed : undefined };
}
