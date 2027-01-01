import type { Track, TrackPoint } from "./geodata";
import type { Coordinates } from "./types";

// Turns many overlapping GPS tracks into one network of paths. Tracks are added
// one by one, longest first. Where a track runs along a path that already exists,
// the existing line is kept; only its new parts become lines of their own. Links
// connect lines where tracks meet, leave each other or cross.

/** Points closer together than this add noise but no shape. */
const MIN_SPACING = 4;
/** Long straight gaps are filled, so that comparing points is enough. */
const MAX_SPACING = 15;
/** A track only counts as returning on its own path after this distance.
 *  Otherwise the legs of narrow switchbacks would be merged. */
const SELF_DISTANCE = 250;
/** A stop farther away than this has lost its path, for example because its track is hidden. */
const MAX_STOP_DISTANCE = 100;
/** Elevation noise below this is not counted as ascent. */
const ELEVATION_STEP = 8;

type Xy = readonly [x: number, y: number];

export interface NetworkSource {
  id: string;
  tracks: Track[];
}

/** A place on the network: a point of one of its lines. */
export interface Position {
  line: number;
  index: number;
}

interface Hit extends Position {
  distance: number;
}

interface Line {
  source: string;
  points: TrackPoint[];
  xy: Xy[];
  /** Distance from the start of the line in metres, per point. */
  at: number[];
}

interface Link {
  a: Position;
  b: Position;
  length: number;
}

/** A stretch between two junctions. */
export interface Section {
  line: number;
  from: number;
  to: number;
  /** Every source that runs along this section, the drawn one first. */
  sources: string[];
}

export interface Network {
  lines: Line[];
  links: Link[];
  sections: Section[];
  /** Length of all tracks and of the merged network, in metres. */
  trackLength: number;
  length: number;
  project(point: Coordinates): Xy;
}

function distance(a: Xy, b: Xy): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function projection(origin: Coordinates): (point: Coordinates) => Xy {
  const metres = 111_195;
  const scale = Math.cos(origin.lat * Math.PI / 180);
  return ({ lat, lng }) => [(lng - origin.lng) * metres * scale, (lat - origin.lat) * metres];
}

class Grid<T extends { xy: Xy }> {
  private readonly cells = new Map<number, T[]>();
  constructor(private readonly size: number) {}

  private key(x: number, y: number): number {
    return Math.floor(x) * 4_000_037 + Math.floor(y);
  }

  add(entry: T): void {
    const key = this.key(entry.xy[0] / this.size, entry.xy[1] / this.size);
    const cell = this.cells.get(key);
    if (cell) cell.push(entry);
    else this.cells.set(key, [entry]);
  }

  /** The closest accepted entry within one cell size. */
  nearest(xy: Xy, accept: (entry: T) => boolean = () => true): { entry: T; distance: number } | undefined {
    let best: { entry: T; distance: number } | undefined;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) {
      for (const entry of this.cells.get(this.key(xy[0] / this.size + x, xy[1] / this.size + y)) ?? []) {
        const gap = distance(entry.xy, xy);
        if (gap <= this.size && gap < (best?.distance ?? Infinity) && accept(entry)) best = { entry, distance: gap };
      }
    }
    return best;
  }
}

function evenlySpaced(points: TrackPoint[], project: (point: Coordinates) => Xy): { points: TrackPoint[]; xy: Xy[]; at: number[] } {
  const result = { points: [points[0]], xy: [project(points[0])], at: [0] };
  points.forEach((point, index) => {
    const last = result.points.length - 1;
    const from = result.points[last];
    const length = distance(result.xy[last], project(point));
    if (!length || (length < MIN_SPACING && index < points.length - 1)) return;
    const steps = Math.ceil(length / MAX_SPACING);
    for (let step = 1; step <= steps; step++) {
      const part = step / steps;
      const next = step === steps ? point : {
        lat: from.lat + (point.lat - from.lat) * part,
        lng: from.lng + (point.lng - from.lng) * part,
        ...(from.ele !== undefined && point.ele !== undefined ? { ele: from.ele + (point.ele - from.ele) * part } : {})
      };
      result.points.push(next);
      result.xy.push(project(next));
      result.at.push(result.at[last] + length * part);
    }
  });
  return result;
}

interface Run {
  known: boolean;
  from: number;
  to: number;
}

function runsOf(known: boolean[]): Run[] {
  const runs: Run[] = [];
  known.forEach((value, index) => {
    const last = runs.at(-1);
    if (last?.known === value) last.to = index;
    else runs.push({ known: value, from: index, to: index });
  });
  return runs;
}

/** tolerance: tracks closer together than this many metres count as the same path. */
export function buildNetwork(sources: NetworkSource[], tolerance: number): Network {
  const all = sources.flatMap(({ id, tracks }) => tracks.filter((track) => track.points.length > 1).map((track) => ({ id, points: track.points })));
  const project = projection(all[0]?.points[0] ?? { lat: 0, lng: 0 });
  const pieces = all.map(({ id, points }) => ({ id, ...evenlySpaced(points, project) }))
    .filter((piece) => piece.points.length > 1)
    .sort((a, b) => b.at.at(-1)! - a.at.at(-1)!);

  const lines: Line[] = [];
  const links: Link[] = [];
  const grid = new Grid<Position & { xy: Xy }>(tolerance);

  const connect = (a: Position, b: Position | undefined) => {
    if (!b || (a.line === b.line && Math.abs(a.index - b.index) < 2)) return;
    links.push({ a, b, length: distance(lines[a.line].xy[a.index], lines[b.line].xy[b.index]) });
  };

  for (const piece of pieces) {
    const { points, xy, at } = piece;
    const end = points.length - 1;
    const span = (run: Run) => at[run.to] - at[run.from];
    const own = new Grid<{ xy: Xy; index: number }>(tolerance);
    // Where each point of this piece already has a path: on another line or on an
    // earlier part of the piece itself.
    const others: (Hit | undefined)[] = [];
    const earlier: ({ index: number; distance: number } | undefined)[] = [];
    xy.forEach((point, index) => {
      const other = grid.nearest(point);
      const self = own.nearest(point, (entry) => at[index] - at[entry.index] > SELF_DISTANCE);
      const useSelf = self && !(other && other.distance <= self.distance);
      others.push(other && !useSelf ? { line: other.entry.line, index: other.entry.index, distance: other.distance } : undefined);
      earlier.push(useSelf ? { index: self.entry.index, distance: self.distance } : undefined);
      if (!other && !self) own.add({ xy: point, index });
    });
    const gap = (index: number) => others[index]?.distance ?? earlier[index]?.distance ?? Infinity;
    const known = xy.map((_, index) => gap(index) < Infinity);

    // Short detours between two known stretches are GPS noise.
    for (const run of runsOf(known)) {
      if (!run.known && run.from > 0 && run.to < end && span(run) < 3 * tolerance) known.fill(true, run.from, run.to + 1);
    }
    // Short known stretches are crossings, not a shared path.
    const crossings: number[] = [];
    const isShared = known.slice();
    for (const run of runsOf(known)) {
      if (!run.known || span(run) >= 2 * tolerance || (run.from === 0 && run.to === end)) continue;
      let closest = run.from;
      for (let index = run.from; index <= run.to; index++) if (gap(index) < gap(closest)) closest = index;
      if (gap(closest) < Infinity) crossings.push(closest);
      isShared.fill(false, run.from, run.to + 1);
    }

    const placed: (Position | undefined)[] = new Array(points.length);
    const resolve = (index: number): Position | undefined => {
      if (others[index]) return others[index];
      const target = earlier[index]?.index;
      if (target === undefined) return undefined;
      // The earlier part may itself have been smoothed away.
      for (let step = 0; step <= 20; step++) {
        const found = placed[target - step] ?? placed[target + step];
        if (found) return found;
      }
      return undefined;
    };
    /** Follow the shared path a little to where both lines are closest. */
    const meet = (index: number, step: 1 | -1): number => {
      let best = index;
      for (let i = index; i >= 0 && i <= end && isShared[i] && Math.abs(at[i] - at[index]) <= 3 * tolerance; i += step) {
        if (gap(i) < gap(best)) best = i;
      }
      return best;
    };

    const pendingLinks: [Position, number][] = [];
    for (const run of runsOf(isShared)) {
      if (run.known) continue;
      const first = run.from > 0 ? meet(run.from - 1, -1) : 0;
      const last = run.to < end ? meet(run.to + 1, 1) : end;
      // Loose ends at a shared car park or hut.
      if ((run.from > 0) !== (run.to < end) && span(run) < 2 * tolerance) continue;
      const line = lines.length;
      lines.push({
        source: piece.id, points: points.slice(first, last + 1), xy: xy.slice(first, last + 1),
        at: at.slice(first, last + 1).map((value) => value - at[first])
      });
      for (let index = run.from; index <= run.to; index++) placed[index] = { line, index: index - first };
      if (run.from > 0) pendingLinks.push([{ line, index: 0 }, first]);
      if (run.to < end) pendingLinks.push([{ line, index: last - first }, last]);
    }
    for (const [position, index] of pendingLinks) connect(position, resolve(index));
    for (const index of crossings) if (placed[index]) connect(placed[index], resolve(index));
    placed.forEach((position, index) => { if (position) grid.add({ ...position, xy: xy[index] }); });
  }

  return {
    lines, links, project,
    sections: findSections(lines, links, pieces, tolerance),
    trackLength: pieces.reduce((sum, piece) => sum + piece.at.at(-1)!, 0),
    length: lines.reduce((sum, line) => sum + line.at.at(-1)!, 0)
  };
}

function cutPositions(lines: Line[], links: Link[], extra: Position[] = []): number[][] {
  const cuts = lines.map((line) => new Set([0, line.points.length - 1]));
  for (const { line, index } of [...links.flatMap(({ a, b }) => [a, b]), ...extra]) cuts[line].add(index);
  return cuts.map((set) => [...set].sort((a, b) => a - b));
}

function findSections(lines: Line[], links: Link[], pieces: { id: string; xy: Xy[] }[], tolerance: number): Section[] {
  const grids = new Map<string, Grid<{ xy: Xy }>>();
  for (const { id, xy } of pieces) {
    const grid = grids.get(id) ?? new Grid<{ xy: Xy }>(tolerance);
    grids.set(id, grid);
    for (const point of xy) grid.add({ xy: point });
  }
  return cutPositions(lines, links).flatMap((cuts, line) => cuts.slice(1).map((to, position) => {
    const from = cuts[position];
    const samples = [.25, .5, .75].map((part) => lines[line].xy[Math.round(from + (to - from) * part)]);
    const own = lines[line].source;
    const others = [...grids].filter(([id, grid]) => id !== own && samples.filter((xy) => grid.nearest(xy)).length >= 2).map(([id]) => id);
    return { line, from, to, sources: [own, ...others] };
  }));
}

/** The closest place on the network, however far away it is. */
export function nearestPosition(network: Network, point: Coordinates): (Position & { distance: number; coordinates: Coordinates }) | undefined {
  const target = network.project(point);
  let best: Hit | undefined;
  network.lines.forEach((line, number) => line.xy.forEach((xy, index) => {
    const gap = distance(xy, target);
    if (gap < (best?.distance ?? Infinity)) best = { line: number, index, distance: gap };
  }));
  return best && { ...best, coordinates: network.lines[best.line].points[best.index] };
}

export function sectionAt(network: Network, { line, index }: Position): Section | undefined {
  return network.sections.find((section) => section.line === line && section.from <= index && index <= section.to);
}

/** A part of the finished route that follows one source, or a straight connection. */
export interface RoutePart {
  source?: string;
  /** Every source that runs along this part. */
  sources: string[];
  points: TrackPoint[];
  length: number;
}

export interface PlannedRoute {
  parts: RoutePart[];
  length: number;
  ascent: number;
  descent: number;
}

interface Edge {
  to: string;
  length: number;
  /** Missing for links between lines. */
  slice?: { line: number; from: number; to: number };
}

const nodeKey = ({ line, index }: Position) => `${line}:${index}`;

function shortestPath(graph: Map<string, Edge[]>, from: string, to: string, used: Set<string>, usedFactor: number): Edge[] | undefined {
  const cost = new Map([[from, 0]]);
  const via = new Map<string, { previous: string; edge: Edge }>();
  const open = new Set([from]);
  const done = new Set<string>();
  while (open.size) {
    let current = "";
    for (const key of open) if (!current || cost.get(key)! < cost.get(current)!) current = key;
    if (current === to) break;
    open.delete(current);
    done.add(current);
    for (const edge of graph.get(current) ?? []) {
      if (done.has(edge.to)) continue;
      const next = cost.get(current)! + edge.length * (used.has(edgeKey(edge)) ? usedFactor : 1);
      if (next >= (cost.get(edge.to) ?? Infinity)) continue;
      cost.set(edge.to, next);
      via.set(edge.to, { previous: current, edge });
      open.add(edge.to);
    }
  }
  if (!cost.has(to)) return undefined;
  const path: Edge[] = [];
  for (let key = to; key !== from;) {
    const step = via.get(key)!;
    path.unshift(step.edge);
    key = step.previous;
  }
  return path;
}

function edgeKey({ slice }: Edge): string {
  return slice ? `${slice.line}:${Math.min(slice.from, slice.to)}` : "";
}

function climb(points: TrackPoint[]): { ascent: number; descent: number } {
  const result = { ascent: 0, descent: 0 };
  const elevations = points.flatMap(({ ele }) => ele ?? []);
  if (!elevations.length) return result;
  // The last turning point and the highest or lowest point reached since then.
  let turn = elevations[0];
  let extreme = turn;
  const add = () => {
    if (extreme > turn) result.ascent += extreme - turn;
    else result.descent += turn - extreme;
  };
  for (const ele of elevations) {
    const direction = Math.sign(extreme - turn);
    if (!direction ? Math.abs(ele - turn) >= ELEVATION_STEP : (ele - extreme) * direction > 0) extreme = ele;
    else if (direction && Math.abs(ele - extreme) >= ELEVATION_STEP) {
      add();
      turn = extreme;
      extreme = ele;
    }
  }
  add();
  return result;
}

/** Join neighbouring parts drawn from the same source, even if other sources join or leave it. */
export function mergeParts(parts: RoutePart[]): RoutePart[] {
  const merged: RoutePart[] = [];
  for (const part of parts) {
    const last = merged.at(-1);
    if (last && last.source === part.source) {
      last.points = [...last.points, ...part.points];
      last.length += part.length;
      last.sources = [...new Set([...last.sources, ...part.sources])];
    } else merged.push({ ...part });
  }
  return merged;
}

/** Follow the network through all points in order. A round trip prefers a new way back. */
export function planRoute(network: Network, stops: Coordinates[], roundTrip: boolean): PlannedRoute {
  const targets = stops.map((stop) => {
    const position = nearestPosition(network, stop);
    return position && position.distance <= MAX_STOP_DISTANCE ? { position, coordinates: position.coordinates } : { coordinates: stop };
  });
  const positions = targets.flatMap(({ position }) => position ?? []);
  const graph = new Map<string, Edge[]>();
  const addEdge = (from: string, edge: Edge) => {
    const edges = graph.get(from);
    if (edges) edges.push(edge);
    else graph.set(from, [edge]);
  };
  cutPositions(network.lines, network.links, positions).forEach((cuts, line) => cuts.slice(1).forEach((to, position) => {
    const from = cuts[position];
    const length = network.lines[line].at[to] - network.lines[line].at[from];
    addEdge(`${line}:${from}`, { to: `${line}:${to}`, length, slice: { line, from, to } });
    addEdge(`${line}:${to}`, { to: `${line}:${from}`, length, slice: { line, from: to, to: from } });
  }));
  for (const { a, b, length } of network.links) {
    addEdge(nodeKey(a), { to: nodeKey(b), length });
    addEdge(nodeKey(b), { to: nodeKey(a), length });
  }

  const parts: RoutePart[] = [];
  const used = new Set<string>();
  if (roundTrip && targets.length > 1) targets.push(targets[0]);
  for (let i = 1; i < targets.length; i++) {
    const [from, to] = [targets[i - 1], targets[i]];
    const isWayBack = roundTrip && i === targets.length - 1;
    const path = from.position && to.position && shortestPath(graph, nodeKey(from.position), nodeKey(to.position), used, isWayBack ? 5 : 1);
    if (!path) {
      parts.push({ sources: [], points: [from.coordinates, to.coordinates], length: distance([0, 0], projection(from.coordinates)(to.coordinates)) });
      continue;
    }
    for (const edge of path) {
      if (!edge.slice) continue;
      used.add(edgeKey(edge));
      const { line, from: start, to: stop } = edge.slice;
      const { source, points } = network.lines[line];
      const slice = start < stop ? points.slice(start, stop + 1) : points.slice(stop, start + 1).reverse();
      const sources = sectionAt(network, { line, index: Math.floor((start + stop) / 2) })?.sources ?? [source];
      const last = parts.at(-1);
      if (last && last.sources.join() === sources.join()) {
        last.points.push(...(last.points.at(-1) === slice[0] ? slice.slice(1) : slice));
        last.length += edge.length;
      } else parts.push({ source, sources, points: slice, length: edge.length });
    }
  }
  // Devices disagree about absolute elevation, so the step between two tracks does not count.
  const climbs = mergeParts(parts).filter((part) => part.source !== undefined).map((part) => climb(part.points));
  return {
    parts,
    length: parts.reduce((sum, part) => sum + part.length, 0),
    ascent: climbs.reduce((sum, { ascent }) => sum + ascent, 0),
    descent: climbs.reduce((sum, { descent }) => sum + descent, 0)
  };
}
