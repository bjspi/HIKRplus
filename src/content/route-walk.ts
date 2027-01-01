import type { TrackPoint } from "../shared/geodata";
import { planRoute, type Network, type PlannedRoute, type Position } from "../shared/track-network";
import { fewestStops } from "../shared/track-trace";
import { fromPieces, metres, piecesOf, type RoutePlan, type RouteStop } from "./route-plan";

// A route is a list of stops in walking order. Drawing and erasing bit by bit can leave an
// order that walks some paths twice for no reason. This finds the shortest walk over
// everything that is drawn: paths have to be repeated only between places where an odd
// number of them meet, so those places are paired up in the cheapest way.

/** Shorter savings are not worth a different order. */
const MIN_SAVING = 50;
/** What may get lost where stops move to the nearest recorded point. */
const MAX_LOST = 40;
/** With more places than this, trying all pairs takes too long. */
const MAX_PLACES = 14;
/** Every so many points are enough to recognise a way. */
const PIN_STEP = 10;

interface Edge {
  a: string;
  b: string;
  length: number;
  /** How often the route walks here. */
  count: number;
}

/** A stretch between two places where the route can branch. */
interface Stretch {
  nodes: string[];
  length: number;
  count: number;
}

const positions = new WeakMap<Network, Map<TrackPoint, string>>();

function nodesOf(network: Network): Map<TrackPoint, string> {
  const known = positions.get(network) ?? new Map(network.lines.flatMap(({ points }, line) => points.map((point, index) => [point, `${line}:${index}`] as const)));
  positions.set(network, known);
  return known;
}

function positionOf(node: string): Position {
  const [line, index] = node.split(":").map(Number);
  return { line, index };
}

function pointOf(network: Network, node: string): TrackPoint {
  const { line, index } = positionOf(node);
  return network.lines[line].points[index];
}

/** The places every piece of the route passes, or undefined where it leaves the tracks. */
function chainsOf(network: Network, stops: RouteStop[], route: PlannedRoute): string[][] | undefined {
  const known = nodesOf(network);
  let leg = 0;
  const chains: string[][] = [];
  for (const piece of piecesOf(stops)) {
    const nodes = route.legs.slice(leg, leg + piece.length - 1).flat().map((point) => known.get(point));
    // The leg across the gap is empty.
    leg += piece.length;
    if (nodes.length < 2 || nodes.includes(undefined)) return undefined;
    chains.push((nodes as string[]).filter((node, index) => node !== nodes[index - 1]));
  }
  return chains;
}

const keyOf = (a: string, b: string) => a < b ? `${a}|${b}` : `${b}|${a}`;

function edgesOf(network: Network, chains: string[][]): Map<string, Edge> {
  const edges = new Map<string, Edge>();
  for (const chain of chains) {
    chain.slice(1).forEach((b, index) => {
      const a = chain[index];
      const edge = edges.get(keyOf(a, b)) ?? { a, b, length: metres(pointOf(network, a), pointOf(network, b)), count: 0 };
      edge.count++;
      edges.set(keyOf(a, b), edge);
    });
  }
  return edges;
}

function neighbours(edges: Map<string, Edge>): Map<string, Edge[]> {
  const list = new Map<string, Edge[]>();
  for (const edge of edges.values()) for (const node of [edge.a, edge.b]) list.set(node, [...list.get(node) ?? [], edge]);
  return list;
}

/** Follow the route from a place up to the next one where it can branch. */
function follow(edges: Map<string, Edge[]>, start: string, first: Edge, isPlace: (node: string) => boolean): Stretch & { edges: Edge[] } {
  const stretch = { nodes: [start], length: 0, count: Infinity, edges: [] as Edge[] };
  let edge: Edge | undefined = first;
  while (edge) {
    const node: string = edge.a === stretch.nodes.at(-1) ? edge.b : edge.a;
    stretch.nodes.push(node);
    stretch.edges.push(edge);
    stretch.length += edge.length;
    stretch.count = Math.min(stretch.count, edge.count);
    const last: Edge = edge;
    edge = isPlace(node) ? undefined : edges.get(node)!.find((other) => other !== last);
  }
  return stretch;
}

/** Remove what the eraser left over at an open end, up to the next place where the route branches. */
function trim(edges: Map<string, Edge>, ends: string[], kept: Set<string>, reach: number): void {
  for (const end of ends) {
    const around = neighbours(edges);
    if (kept.has(end) || around.get(end)?.length !== 1) continue;
    const rest = follow(around, end, around.get(end)![0], (node) => kept.has(node) || around.get(node)!.length !== 2);
    if (rest.length > reach || around.get(rest.nodes.at(-1)!)!.length < 3) continue;
    for (const { a, b } of rest.edges) edges.delete(keyOf(a, b));
  }
}

interface Walk {
  nodes: string[];
  length: number;
  /** Whether a path is walked twice that the route walked only once. */
  repeatsMore: boolean;
  places: Set<string>;
}

/** The shortest walk from start over all edges. It ends at the given place, or where it is shortest. */
function walkOver(edges: Map<string, Edge>, start: string, end: string | undefined): Walk | undefined {
  const around = neighbours(edges);
  if (!around.has(start) || (end && !around.has(end))) return undefined;
  const isPlace = (node: string) => node === start || node === end || around.get(node)!.length !== 2;
  const places = [...around.keys()].filter(isPlace);
  const stretches: Stretch[] = [];
  const seen = new Set<Edge>();
  for (const place of places) {
    for (const edge of around.get(place)!) {
      if (seen.has(edge)) continue;
      const stretch = follow(around, place, edge, isPlace);
      stretch.edges.forEach((entry) => seen.add(entry));
      stretches.push(stretch);
    }
  }
  // Everything must hang together.
  if (seen.size < edges.size) return undefined;
  const at = new Map<string, Stretch[]>(places.map((place) => [place, []]));
  for (const stretch of stretches) for (const node of [stretch.nodes[0], stretch.nodes.at(-1)!]) at.get(node)!.push(stretch);
  const otherEnd = ({ nodes }: Stretch, node: string) => nodes[0] === node ? nodes.at(-1)! : nodes[0];

  /** The shortest ways from one place to all others. */
  const ways = (from: string) => {
    const found = new Map<string, { length: number; by?: Stretch }>([[from, { length: 0 }]]);
    const open = new Set([from]);
    while (open.size) {
      const node = [...open].reduce((a, b) => found.get(a)!.length <= found.get(b)!.length ? a : b);
      open.delete(node);
      for (const stretch of at.get(node)!) {
        const next = otherEnd(stretch, node);
        const length = found.get(node)!.length + stretch.length;
        if (length >= (found.get(next)?.length ?? Infinity)) continue;
        found.set(next, { length, by: stretch });
        open.add(next);
      }
    }
    return found;
  };

  const odd = places.filter((place) => at.get(place)!.length % 2);
  const pool = [...new Set([...odd, start, ...(end ? [end] : [])])];
  const isSmall = pool.length <= MAX_PLACES;
  if (!isSmall && !end) return undefined;
  const from = pool.map(ways);
  const gap = (a: number, b: number) => from[a].get(pool[b])?.length ?? Infinity;
  const maskOf = (last: string) => pool.reduce((mask, place, index) => {
    const isOdd = Number(odd.includes(place)) ^ Number(place === start) ^ Number(place === last);
    return isOdd ? mask | 1 << index : mask;
  }, 0);

  const best = new Map<number, { length: number; pair?: [number, number] }>([[0, { length: 0 }]]);
  function match(mask: number): { length: number; pair?: [number, number] } {
    const known = best.get(mask);
    if (known) return known;
    const first = 31 - Math.clz32(mask);
    let result: { length: number; pair?: [number, number] } = { length: Infinity };
    for (let other = 0; other < first; other++) {
      if (!(mask & 1 << other)) continue;
      const rest = mask & ~(1 << first) & ~(1 << other);
      // With many places, simply the closest one is taken.
      const length = gap(first, other) + (isSmall ? match(rest).length : 0);
      if (length < result.length) result = { length, pair: [first, other] };
    }
    best.set(mask, result);
    return result;
  }
  if (pool.length > 30) return undefined;
  const last = end ?? pool.reduce((a, b) => match(maskOf(a)).length <= match(maskOf(b)).length ? a : b);
  const copies = new Map<Stretch, number>(stretches.map((stretch) => [stretch, 1]));
  for (let mask = maskOf(last); mask;) {
    const { pair } = match(mask);
    if (!pair) return undefined;
    for (let node = pool[pair[1]]; node !== pool[pair[0]];) {
      const { by } = from[pair[0]].get(node)!;
      copies.set(by!, copies.get(by!)! + 1);
      node = otherEnd(by!, node);
    }
    mask &= ~(1 << pair[0]) & ~(1 << pair[1]);
  }
  // Twice more on the same stretch leads nowhere.
  for (const [stretch, count] of copies) if (count > 2) copies.set(stretch, count % 2 || 2);

  // Walk until stuck, then insert the loops that were left out. Stretches keep their earlier order.
  const left = new Map(copies);
  const stack: { node: string; by?: Stretch }[] = [{ node: start }];
  const order: { node: string; by?: Stretch }[] = [];
  while (stack.length) {
    const { node, by } = stack.at(-1)!;
    const free = at.get(node)!.filter((stretch) => left.get(stretch)! > 0);
    // Turning round on the spot only where nothing else is left.
    const next = free.find((stretch) => stretch !== by) ?? free[0];
    if (!next) order.unshift(stack.pop()!);
    else {
      left.set(next, left.get(next)! - 1);
      stack.push({ node: otherEnd(next, node), by: next });
    }
  }
  const nodes = [start];
  let length = 0;
  for (const { by } of order.slice(1)) {
    const way = by!.nodes[0] === nodes.at(-1) ? by!.nodes : [...by!.nodes].reverse();
    if (way[0] !== nodes.at(-1)) return undefined;
    nodes.push(...way.slice(1));
    length += by!.length;
  }
  return { nodes, length, repeatsMore: [...copies].some(([stretch, count]) => count > 1 && stretch.count < 2), places: new Set(places) };
}

/** Metres that the route walks more than once. */
export function repeatedLength(network: Network, stops: RouteStop[], route: PlannedRoute, roundTrip: boolean): number {
  const all = roundTrip && stops.length ? [...stops, { ...stops[0], gap: undefined }] : stops;
  const chains = piecesOf(all).some((piece) => piece.length < 2) ? undefined : chainsOf(network, all, route);
  return [...edgesOf(network, chains ?? []).values()].reduce((sum, { length, count }) => sum + length * (count - 1), 0);
}

/** Order the route so that it covers everything drawn on the shortest walk. Its start stays, and
 *  its end as well unless endIsFree. Pieces that touch become one if nothing is walked twice for it.
 *  Returns undefined if there is nothing to gain. */
export function shortestWalk(network: Network, { stops, roundTrip, tolerance }: Pick<RoutePlan, "stops" | "roundTrip" | "tolerance">, route: PlannedRoute | undefined, endIsFree = false): RouteStop[] | undefined {
  const pieces = piecesOf(stops);
  const chains = route && !roundTrip && pieces.every((piece) => piece.length > 1) ? chainsOf(network, stops, route) : undefined;
  if (!chains) return undefined;
  const known = nodesOf(network);
  const numbered = stops.filter((stop) => !stop.via);

  // Which pieces touch each other.
  const groups: number[][] = [];
  const nodesIn = chains.map((chain) => new Set(chain));
  chains.forEach((chain, number) => {
    const touching = groups.filter((group) => group.some((other) => chain.some((node) => nodesIn[other].has(node))));
    for (const group of touching) groups.splice(groups.indexOf(group), 1);
    groups.push([...touching.flat(), number].sort((a, b) => a - b));
  });
  groups.sort((a, b) => a[0] - b[0]);

  let isBetter = false;
  const result = groups.flatMap((group): RouteStop[][] => {
    const own = group.map((number) => chains[number]);
    const before = group.map((number) => pieces[number]);
    const edges = edgesOf(network, own);
    const length = [...edges.values()].reduce((sum, edge) => sum + edge.length * edge.count, 0);
    const [start, end] = [own[0][0], own.at(-1)!.at(-1)!];
    if (group.length > 1) {
      const open = own.flatMap((chain, index) => [...(index ? [chain[0]] : []), ...(index < own.length - 1 ? [chain.at(-1)!] : [])]);
      trim(edges, open, new Set([start, end]), 2 * tolerance);
    }
    const walk = walkOver(edges, start, group.length > 1 || endIsFree ? undefined : end);
    if (!walk || (group.length > 1 ? walk.repeatsMore : walk.length > length - MIN_SAVING)) return before;

    // Numbered stops stay where the walk first comes past.
    const marks = new Set([0, walk.nodes.length - 1]);
    const places = new Set(numbered.flatMap((stop) => {
      const near = walk.nodes.reduce((a, b) => metres(pointOf(network, b), stop) < metres(pointOf(network, a), stop) ? b : a);
      return metres(pointOf(network, near), stop) < 1 ? [near] : [];
    }));
    for (const place of places) marks.add(walk.nodes.indexOf(place));
    const cuts = [...marks].sort((a, b) => a - b);
    const piece = cuts.slice(1).flatMap((to, index): RouteStop[] => {
      const from = cuts[index];
      const pins = walk.nodes.slice(from, to + 1).filter((node, step) => step % PIN_STEP === 0 || from + step === to || walk.places.has(node));
      const way = fewestStops(network, pins.map(positionOf));
      return way.slice(1).map((stop, step) => step === way.length - 2 ? stop : { ...stop, via: true });
    });
    const { lat, lng } = pointOf(network, start);
    isBetter = true;
    return [[{ lat, lng }, ...piece]];
  });
  if (!isBetter) return undefined;

  // The stops must really lead along everything that was drawn, without getting longer.
  const next = fromPieces(result);
  const planned = planRoute(network, next, false);
  const walked = edgesOf(network, [planned.legs.flatMap((leg) => leg.flatMap((point) => known.get(point) ?? []))]);
  const lost = [...edgesOf(network, chains)].reduce((sum, [key, edge]) => sum + (walked.has(key) ? 0 : edge.length), 0);
  const stubs = 4 * tolerance * (pieces.length - result.length);
  return lost <= MAX_LOST + stubs && planned.length <= route!.length + MAX_LOST ? next : undefined;
}
