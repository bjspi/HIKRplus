import { nearestPosition, pathFinder, planRoute, type Network, type PlannedRoute, type Section } from "../shared/track-network";
import { fewestStops } from "../shared/track-trace";
import type { Coordinates } from "../shared/types";

export const MIN_TOLERANCE = 10;
export const MAX_TOLERANCE = 80;

export interface RouteStop extends Coordinates {
  /** Only leads the route along the drawn way. Not numbered. */
  via?: boolean;
  /** The route starts anew here, without a connection from the stop before. */
  gap?: boolean;
}

/** What the user decided. The route itself is worked out from the tracks on the map. */
export interface RoutePlan {
  stops: RouteStop[];
  roundTrip: boolean;
  /** Tracks closer together than this many metres count as the same path. */
  tolerance: number;
  /** A detour that has not come back to the route yet. Until then the route stays as it was. */
  draft?: RouteStop[];
  /** The same route with the piece that was just erased replaced by another way. */
  suggestion?: RouteStop[];
}

export const EMPTY_PLAN: RoutePlan = { stops: [], roundTrip: false, tolerance: 30 };

/** So many times farther away than a touch, a stroke still belongs to the one before. */
const NEAR_FACTOR = 4;

export function metres(a: Coordinates, b: Coordinates): number {
  return Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111_195;
}

/** The connected pieces of the route. */
export function piecesOf(stops: RouteStop[]): RouteStop[][] {
  const pieces: RouteStop[][] = [];
  stops.forEach((stop, index) => {
    if (!index || stop.gap) pieces.push([]);
    pieces.at(-1)!.push(stop);
  });
  return pieces;
}

export function fromPieces(pieces: RouteStop[][]): RouteStop[] {
  return pieces.filter((piece) => piece.length).flatMap((piece, number, all) => piece.map((stop, index) => {
    const isGap = number > 0 && index === 0;
    // Start and end of the whole route are always numbered.
    const isEnd = (number === 0 && index === 0) || (number === all.length - 1 && index === piece.length - 1);
    if (Boolean(stop.gap) === isGap && !(stop.via && isEnd)) return stop;
    const { lat, lng, via } = stop;
    return { lat, lng, ...(via && !isEnd ? { via } : {}), ...(isGap ? { gap: true } : {}) };
  }));
}

export function removeStop(stops: RouteStop[], index: number): RouteStop[] {
  return fromPieces(piecesOf(stops).map((piece) => piece.filter((stop) => stop !== stops[index])));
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
export function reverseStops(network: Network, plan: RoutePlan): Pick<RoutePlan, "stops" | "roundTrip"> {
  const { stops, roundTrip, tolerance } = plan;
  const turned = piecesOf(stops).reverse().map((piece) => [...piece].reverse());
  if (!roundTrip || stops.length < 2) return { stops: fromPieces(turned), roundTrip };
  const start = turned.at(-1)!.pop()!;
  turned[0].unshift(start);
  // With a gap right behind the start, the circle ends before that gap.
  const isClosed = turned.at(-1)!.length > 0;
  const reversed = fromPieces(turned);
  const wayBack = planRoute(network, stops, true).legs.at(-1)!;
  const middle = wayBack[Math.floor(wayBack.length / 2)];
  // The former way back is now the way out. It needs a stop of its own if another way is shorter.
  if (!middle || passes(planRoute(network, reversed, isClosed).legs[0], middle, tolerance)) return { stops: reversed, roundTrip: isClosed };
  return { stops: [reversed[0], { lat: middle.lat, lng: middle.lng, via: true }, ...reversed.slice(1)], roundTrip: isClosed };
}

/** Stops that hold the way back of a round trip where it is. Otherwise it would be worked out
 *  again, and could take a path that is free now. */
export function wayBackPins(network: Network, route: PlannedRoute): RouteStop[] {
  const points = route.legs.at(-1)?.slice(0, -1) ?? [];
  const chain = points.filter((_, index) => index % 10 === 0 || index === points.length - 1).flatMap((point) => nearestPosition(network, point) ?? []);
  return chain.length > 1 ? asVia(fewestStops(network, chain).slice(1)) : [];
}

/** Connect the pieces along the tracks. Where no track leads across, the gap stays. */
export function closeGaps(network: Network, stops: RouteStop[]): RouteStop[] {
  return stops.map((stop, index) => {
    if (!stop.gap) return stop;
    const [from, to] = [nearestPosition(network, stops[index - 1]), nearestPosition(network, stop)];
    const isConnected = from && to && pathFinder(network).search(from, [to], { plain: true })[0];
    const { gap, ...rest } = stop;
    return isConnected ? rest : stop;
  });
}

/** The open end from which the way to a place is shortest. */
export function nearestEnd(network: Network, stops: RouteStop[], place: Coordinates): RouteStop {
  const pieces = piecesOf(stops);
  const ends = pieces.length > 1 ? pieces.flatMap((piece) => [piece.at(-1)!, piece[0]]) : [stops.at(-1)!];
  const start = nearestPosition(network, place);
  const targets = ends.flatMap((end) => nearestPosition(network, end) ?? []);
  if (!start || targets.length < ends.length) return stops.at(-1)!;
  const costs = pathFinder(network).search(start, targets, { plain: true }).map((way) => way?.cost ?? Infinity);
  const least = Math.min(...costs);
  return Number.isFinite(least) ? ends[costs.indexOf(least)] : stops.at(-1)!;
}

interface Visit {
  /** Number of the connected piece. */
  piece: number;
  leg: number;
  /** Metres from the start of the route. */
  at: number;
}

/** Every time the route comes past a place. */
function visits(stops: RouteStop[], route: PlannedRoute | undefined, place: Coordinates, reach: number): Visit[] {
  const found: (Visit & { gap: number })[] = [];
  let isNear = false;
  let at = 0;
  let piece = 0;
  route?.legs.forEach((points, leg) => points.forEach((point, index) => {
    if (!index) {
      const now = piecesOf(stops.slice(0, leg + 1)).length - 1;
      if (now !== piece) isNear = false;
      piece = now;
    }
    if (index) at += metres(points[index - 1], point);
    const gap = metres(point, place);
    if (gap > reach) {
      isNear = false;
      return;
    }
    if (!isNear) found.push({ piece, leg, at, gap });
    else if (gap < found.at(-1)!.gap) found[found.length - 1] = { piece, leg, at, gap };
    isNear = true;
  }));
  return found;
}

export interface StrokeResult {
  stops: RouteStop[];
  draft?: RouteStop[];
  /** Part of the earlier route was given up. */
  replaced: boolean;
}

const asVia = (stops: Coordinates[]): RouteStop[] => stops.map(({ lat, lng }) => ({ lat, lng, via: true }));

/** Join lists of stops without repeating the place where they meet. */
function join(...lists: RouteStop[][]): RouteStop[] {
  return lists.reduce((all, list) => {
    const isSame = all.length > 0 && list.length > 0 && metres(all.at(-1)!, list[0]) < 1;
    if (!isSame) return [...all, ...list];
    // A numbered stop counts more than one that only leads the way.
    const last = all.at(-1)!;
    const kept = last.via ? list[0] : last;
    return [...all.slice(0, -1), last.gap ? { ...kept, gap: true } : kept, ...list.slice(1)];
  }, []);
}

/** Add a pencil stroke to the route. It goes on from any open end, connects two pieces, or moves
 *  the part between two places of the same piece. A stroke that leaves the route without coming
 *  back stays a draft, which the next strokes continue. Anywhere else it becomes a piece of its own.
 *  reach: how close to the route a stroke counts as touching it, in metres. */
export function applyStroke(plan: RoutePlan, route: PlannedRoute | undefined, drawn: Coordinates[], reach: number): StrokeResult {
  const { stops, draft, roundTrip } = plan;
  const [start, end] = [drawn[0], drawn.at(-1)!];
  const touches = (a: Coordinates, b: Coordinates) => metres(a, b) <= reach;
  const numbered = ({ lat, lng }: Coordinates): RouteStop => ({ lat, lng });
  const ends = (list: Coordinates[]) => [numbered(list[0]), ...asVia(list.slice(1, -1)), numbered(list.at(-1)!)];
  const visitsOf = (place: Coordinates) => visits(stops, route, place, reach);
  const backwards = [...drawn].reverse();

  if (draft?.length) {
    const rest = { ...plan, draft: undefined };
    const tip = draft.at(-1)!;
    if (touches(end, tip) && !touches(start, tip)) return applyStroke(rest, route, join(draft, backwards), reach);
    if (touches(start, tip) || (!visitsOf(start).length && metres(start, tip) <= NEAR_FACTOR * reach)) return applyStroke(rest, route, join(draft, drawn), reach);
    const result = applyStroke(rest, route, drawn, reach);
    // Only one detour can be open. The earlier one stays as a piece of its own.
    return result.draft ? { ...result, stops: fromPieces([...piecesOf(result.stops), draft]) } : { ...result, draft };
  }
  if (!stops.length) return { stops: ends(drawn), replaced: false };

  const pieces = piecesOf(stops);
  const change = (number: number, piece: RouteStop[]) => ({ stops: fromPieces(pieces.map((entry, index) => index === number ? piece : entry)), replaced: false });
  /** Go on from the end of a piece, or lead to its start. */
  const append = (number: number, way: Coordinates[]) => change(number, join(pieces[number], [...asVia(way.slice(0, -1)), numbered(way.at(-1)!)]));
  const prepend = (number: number, way: Coordinates[]) => change(number, join([numbered(way[0]), ...asVia(way.slice(1))], pieces[number]));
  const openEnds = (place: Coordinates) => pieces.flatMap((piece, number) => [
    ...(touches(place, piece.at(-1)!) ? [{ number, isEnd: true }] : []),
    ...(touches(place, piece[0]) ? [{ number, isEnd: false }] : [])
  ]);
  const [fromEnds, toEnds] = [openEnds(start), openEnds(end)];

  for (const from of fromEnds) {
    for (const to of toEnds) {
      if (from.number === to.number) continue;
      const turn = (piece: RouteStop[], isTurned: boolean) => isTurned ? [...piece].reverse() : piece;
      const whole = join(turn(pieces[from.number], !from.isEnd), asVia(drawn), turn(pieces[to.number], to.isEnd));
      // The earlier piece keeps its direction.
      const isTurned = from.number < to.number ? !from.isEnd : to.isEnd;
      const [first, second] = [Math.min(from.number, to.number), Math.max(from.number, to.number)];
      return { stops: fromPieces(pieces.flatMap((piece, number) => number === first ? [turn(whole, isTurned)] : number === second ? [] : [piece])), replaced: false };
    }
  }
  const [leaving, arriving] = [visitsOf(start), visitsOf(end)];
  // Where the route comes past several times, as little as possible is replaced.
  const [pair] = leaving.flatMap((from) => arriving.map((to) => ({ from, to, length: Math.abs(from.at - to.at) })))
    .filter(({ from, to, length }) => from.piece === to.piece && length > reach).sort((a, b) => a.length - b.length);
  // Across a gap. What sticks out on both sides of the new connection is dropped.
  const [bridge] = pair ? [] : leaving.flatMap((from) => arriving.map((to) => from.piece < to.piece ? { from, to, way: drawn } : { from: to, to: from, way: backwards }))
    .filter(({ from, to }) => to.piece - from.piece === 1).sort((a, b) => (a.to.at - a.from.at) - (b.to.at - b.from.at));
  if (bridge) {
    const { from, to, way } = bridge;
    return { stops: join(stops.slice(0, from.leg + 1), asVia(way), stops.slice(to.leg + 1)), replaced: to.at - from.at > reach };
  }
  const [goesOn, arrives] = [fromEnds.find(({ isEnd }) => isEnd), toEnds.find(({ isEnd }) => isEnd)];
  if (goesOn) return append(goesOn.number, drawn);
  // From the start to the end of the same piece, which closes the circle.
  if (arrives && fromEnds.some(({ number }) => number === arrives.number)) return append(arrives.number, backwards);

  if (pair) {
    const isForward = pair.from.at < pair.to.at;
    const [from, to] = isForward ? [pair.from, pair.to] : [pair.to, pair.from];
    const way = asVia(isForward ? drawn : backwards);
    const isCircle = pieces.length === 1 && (roundTrip || (stops.length > 2 && touches(stops[0], stops.at(-1)!)));
    if (isCircle && pair.length > route!.length / 2) {
      // On a circle the shorter side is replaced, even if the start lies on it.
      const begin = numbered(way[0]);
      return { stops: join([begin], stops.slice(from.leg + 1, to.leg + 1), [...way].reverse().slice(0, -1), roundTrip ? [] : [begin]), replaced: true };
    }
    return { stops: join(stops.slice(0, from.leg + 1), way, stops.slice(to.leg + 1)), replaced: true };
  }
  const leads = toEnds.find(({ isEnd }) => !isEnd);
  if (leads) return prepend(leads.number, drawn);
  if (fromEnds.length) return prepend(fromEnds[0].number, backwards);
  if (arrives) return append(arrives.number, backwards);
  if (leaving.length && (!arriving.length || leaving[0].piece === arriving[0].piece)) return { stops, draft: ends(drawn), replaced: false };
  if (arriving.length && !leaving.length) return { stops, draft: ends(backwards), replaced: false };
  // A short pause between two strokes is not meant as a gap.
  const isNear = metres(start, stops.at(-1)!) <= NEAR_FACTOR * reach;
  return isNear ? append(pieces.length - 1, drawn) : { stops: fromPieces([...pieces, ends(drawn)]), replaced: false };
}

/** Finish an open detour. "end" lets the route stop there and gives up the rest. "return" walks
 *  to its end and back again, and then on along the route. */
export function finishDraft(plan: RoutePlan, route: PlannedRoute | undefined, reach: number, finish: "end" | "return"): RouteStop[] {
  const { stops, draft = [] } = plan;
  if (!stops.length) return fromPieces([draft]);
  const pieces = piecesOf(stops);
  const leaves = visits(stops, route, draft[0], reach).at(-1);
  const number = leaves?.piece ?? pieces.length - 1;
  const before = pieces.slice(0, number).flat().length;
  const next = leaves ? leaves.leg + 1 - before : pieces[number].length;
  const way = asVia(draft.slice(0, -1));
  const there = join(pieces[number].slice(0, next), [...way, ...draft.slice(-1)]);
  pieces[number] = finish === "end" ? there : join(there, [...way].reverse(), pieces[number].slice(next));
  return fromPieces(pieces);
}

/** Add a whole section, in the direction that keeps the route shortest. */
export function applySection(network: Network, plan: RoutePlan, { line, from, to }: Section): RouteStop[] {
  const at = (index: number) => {
    const { lat, lng } = network.lines[line].points[index];
    return { lat, lng };
  };
  const chain = Array.from({ length: to - from + 1 }, (_, index) => ({ line, index: from + index })).filter(({ index }) => (index - from) % 10 === 0 || index === to);
  const middle = asVia(fewestStops(network, chain).slice(1, -1));
  const section = [at(from), ...middle.length ? middle : to - from > 1 ? [{ ...at(Math.floor((from + to) / 2)), via: true }] : [], at(to)];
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
