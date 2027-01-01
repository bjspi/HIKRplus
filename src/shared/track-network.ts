import type { Track, TrackPoint } from "./geodata";
import type { Coordinates } from "./types";

// Turns many overlapping GPS tracks into one network of paths. Tracks are added
// one by one, the most detailed first. Where a track runs along a path that already
// exists, the existing line is kept; only its new parts become lines of their own.
// Links connect lines where tracks meet, leave each other or cross.

/** Points closer together than this add noise but no shape. */
const MIN_SPACING = 4;
/** Long straight gaps are filled, so that comparing points is enough. */
const MAX_SPACING = 15;
/** Recorded points farther apart than this only hint at the path between them. */
export const COARSE_SPACING = 100;
/** Single wide gaps are common, for example on a straight road. */
const MIN_COARSE_LENGTH = 300;
/** Nobody walks this far between two points, so the recording was interrupted. */
const MAX_GAP = 20_000;
/** A track only counts as returning on its own path after this distance and this close
 *  by. Otherwise the legs of narrow switchbacks would be merged. */
const SELF_DISTANCE = 250;
const SELF_TOLERANCE = 15;
const SELF_ELEVATION = 10;
/** A stop farther away than this has lost its path, for example because its track is hidden. */
const MAX_STOP_DISTANCE = 100;
/** Elevation noise below this is not counted as ascent. */
const ELEVATION_STEP = 8;
/** How much longer another way may be before a round trip reuses the way out. */
const REUSE_FACTOR = 10;
/** Coarse lines are only followed when a detailed way would be much longer. */
const COARSE_FACTOR = 4;

/** Mercator metres and the local scale. Unlike a flat projection this also works for
 *  places far apart. */
type Xy = readonly [x: number, y: number, scale: number];

export interface NetworkSource {
  id: string;
  tracks: Track[];
}

/** A place on the network: a point of one of its lines. */
export interface Position {
  line: number;
  index: number;
}

interface Line {
  source: string;
  /** Lines of the same recording share their elevation offset. */
  recording: number;
  coarse: boolean;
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
  coarse: boolean;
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
}

const METRES_PER_DEGREE = 111_195;

function project({ lat, lng }: Coordinates): Xy {
  const angle = Math.max(-85, Math.min(85, lat)) * Math.PI / 180;
  const y = Math.log(Math.tan(Math.PI / 4 + angle / 2)) * 180 / Math.PI;
  return [lng * METRES_PER_DEGREE, y * METRES_PER_DEGREE, Math.cos(angle)];
}

function distance(a: Xy, b: Xy): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]) * a[2];
}

class Grid<T extends { xy: Xy }> {
  private readonly cells = new Map<number, T[]>();
  private readonly size: number;

  /** scale: the smallest scale of all entries, so that one cell always covers the radius. */
  constructor(private readonly radius: number, scale: number) {
    this.size = radius / scale;
  }

  private key(x: number, y: number): number {
    return Math.floor(x) * 40_000_003 + Math.floor(y);
  }

  add(entry: T): void {
    const key = this.key(entry.xy[0] / this.size, entry.xy[1] / this.size);
    const cell = this.cells.get(key);
    if (cell) cell.push(entry);
    else this.cells.set(key, [entry]);
  }

  each(xy: Xy, visit: (entry: T, distance: number) => void): void {
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) {
      for (const entry of this.cells.get(this.key(xy[0] / this.size + x, xy[1] / this.size + y)) ?? []) {
        const gap = distance(xy, entry.xy);
        if (gap <= this.radius) visit(entry, gap);
      }
    }
  }
}

interface Samples {
  points: TrackPoint[];
  xy: Xy[];
  at: number[];
  /** Distance between the two recorded points around the stretch that ends at this point. */
  gap: number[];
  /** How many recorded points lie up to this point. */
  recorded: number[];
}

function evenlySpaced(points: TrackPoint[]): Samples {
  const result: Samples = { points: [points[0]], xy: [project(points[0])], at: [0], gap: [0], recorded: [1] };
  points.forEach((point, index) => {
    const last = result.points.length - 1;
    const from = result.points[last];
    const xy = project(point);
    const gap = distance(result.xy[last], xy);
    if (!gap || (gap < MIN_SPACING && index < points.length - 1)) return;
    const steps = Math.ceil(gap / MAX_SPACING);
    for (let step = 1; step <= steps; step++) {
      const part = step / steps;
      const next = step === steps ? point : {
        lat: from.lat + (point.lat - from.lat) * part,
        lng: from.lng + (point.lng - from.lng) * part,
        ...(from.ele !== undefined && point.ele !== undefined ? { ele: from.ele + (point.ele - from.ele) * part } : {})
      };
      result.points.push(next);
      result.xy.push(step === steps ? xy : project(next));
      result.at.push(result.at[last] + gap * part);
      result.gap.push(gap);
      result.recorded.push(result.recorded[last] + (step === steps ? 1 : 0));
    }
  });
  return result;
}

interface Run {
  value: boolean;
  from: number;
  to: number;
}

function runsOf(values: boolean[]): Run[] {
  const runs: Run[] = [];
  values.forEach((value, index) => {
    const last = runs.at(-1);
    if (last?.value === value) last.to = index;
    else runs.push({ value, from: index, to: index });
  });
  return runs;
}

/** A stretch of one recording with about the same level of detail. */
interface Piece {
  id: string;
  recording: number;
  points: TrackPoint[];
  xy: Xy[];
  at: number[];
  /** 0 is the most detailed. */
  rank: number;
  coarse: boolean;
  /** The piece that ends where this one starts. */
  previous?: Piece;
  start?: Position;
  end?: Position;
}

function rankOf(spacing: number): number {
  return [5, 10, 20, 40, COARSE_SPACING].filter((limit) => spacing > limit).length;
}

/** Split a track where it changes between detailed and coarse. */
function toPieces(id: string, recording: number, points: TrackPoint[]): Piece[] {
  const { xy, at, gap, recorded, points: samples } = evenlySpaced(points);
  if (samples.length < 2) return [];
  // Value i describes the stretch from point i to i + 1.
  const coarse = gap.slice(1).map((value) => value > COARSE_SPACING);
  const span = ({ from, to }: Run) => at[to + 1] - at[from];
  for (const value of [false, true]) {
    for (const run of runsOf(coarse)) {
      if (run.value === value && span(run) < MIN_COARSE_LENGTH) coarse.fill(!value, run.from, run.to + 1);
    }
  }
  const pieces: Piece[] = [];
  for (const run of runsOf(coarse)) {
    const [from, to] = [run.from, run.to + 1];
    pieces.push({
      id, recording, previous: pieces.at(-1), coarse: run.value,
      rank: rankOf(span(run) / Math.max(1, recorded[to] - recorded[from])),
      points: samples.slice(from, to + 1), xy: xy.slice(from, to + 1), at: at.slice(from, to + 1).map((value) => value - at[from])
    });
  }
  return pieces;
}

/** Interrupted recordings continue as a track of their own. */
function splitAtJumps(points: TrackPoint[]): TrackPoint[][] {
  const parts: TrackPoint[][] = [];
  points.forEach((point, index) => {
    if (!index || distance(project(points[index - 1]), project(point)) > MAX_GAP) parts.push([]);
    parts.at(-1)!.push(point);
  });
  return parts.filter((part) => part.length > 1);
}

/** Where a new track touches the network, or an earlier part of itself (without a line). */
interface Hit {
  line?: number;
  index: number;
  distance: number;
}

/** A stretch of a line that another source runs along. */
interface Cover {
  source: string;
  from: number;
  to: number;
}

function cross(a: Xy, b: Xy, c: Xy, d: Xy): boolean {
  const side = (p: Xy, q: Xy, r: Xy) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

function similarElevation(a: TrackPoint, b: TrackPoint): boolean {
  return a.ele === undefined || b.ele === undefined || Math.abs(a.ele - b.ele) <= SELF_ELEVATION;
}

/** tolerance: tracks closer together than this many metres count as the same path. */
export function buildNetwork(sources: NetworkSource[], tolerance: number): Network {
  let recording = 0;
  const pieces = sources.flatMap(({ id, tracks }) => tracks.flatMap((track) => splitAtJumps(track.points)).flatMap((points) => toPieces(id, recording++, points)))
    .sort((a, b) => a.rank - b.rank || b.at.at(-1)! - a.at.at(-1)!);
  const scale = pieces.reduce((min, piece) => piece.xy.reduce((value, xy) => Math.min(value, xy[2]), min), 1);
  const selfTolerance = Math.min(tolerance, SELF_TOLERANCE);

  const lines: Line[] = [];
  const links: Link[] = [];
  const linksOf: Link[][] = [];
  const covers: Cover[][] = [];
  const grid = new Grid<Position & { xy: Xy }>(tolerance, scale);
  const segments = new Grid<Position & { xy: Xy }>(MAX_SPACING + 1, scale);

  const isNear = (a: Position, b: Position, reach: number) => a.line === b.line && Math.abs(lines[a.line].at[a.index] - lines[b.line].at[b.index]) <= reach;
  /** Connect two places unless they are already connected close by. */
  const connect = (a: Position | undefined, b: Position | undefined, reach = 2 * tolerance) => {
    if (!a || !b || (a.line === b.line && Math.abs(a.index - b.index) < 2)) return;
    if (linksOf[a.line].some((link) => (isNear(link.a, a, reach) && isNear(link.b, b, reach)) || (isNear(link.a, b, reach) && isNear(link.b, a, reach)))) return;
    const link = { a, b, length: distance(lines[a.line].xy[a.index], lines[b.line].xy[b.index]) };
    links.push(link);
    linksOf[a.line].push(link);
    if (a.line !== b.line) linksOf[b.line].push(link);
  };

  for (const piece of pieces) {
    const { points, xy, at } = piece;
    const end = points.length - 1;
    const span = (run: Run) => at[run.to] - at[run.from];
    const own = new Grid<{ xy: Xy; index: number }>(selfTolerance, scale);

    /** The closest point of a line near the previous hit. Staying on a line keeps narrow
     *  switchbacks apart, whose legs are closer together than the tolerance. */
    const follow = (previous: Hit | undefined, index: number): Hit | undefined => {
      if (previous?.line === undefined) return undefined;
      const line = lines[previous.line];
      const reach = 2 * (at[index] - at[index - 1]) + MAX_SPACING;
      let best: Hit | undefined;
      for (const step of [1, -1]) {
        for (let i = previous.index; i >= 0 && i < line.at.length && Math.abs(line.at[i] - line.at[previous.index]) <= reach; i += step) {
          const gap = distance(xy[index], line.xy[i]);
          if (gap <= tolerance && gap < (best?.distance ?? Infinity)) best = { line: previous.line, index: i, distance: gap };
        }
      }
      return best;
    };

    const hits: (Hit | undefined)[] = [];
    xy.forEach((point, index) => {
      let hit: Hit | undefined;
      grid.each(point, (entry, gap) => { if (gap < (hit?.distance ?? Infinity)) hit = { line: entry.line, index: entry.index, distance: gap }; });
      const along = follow(hits[index - 1], index);
      if (along && along.distance <= (hit?.distance ?? Infinity) + tolerance / 2) hit = along;
      if (!hit) {
        own.each(point, (entry, gap) => {
          if (at[index] - at[entry.index] > SELF_DISTANCE && gap < (hit?.distance ?? Infinity) && similarElevation(points[entry.index], points[index])) hit = { index: entry.index, distance: gap };
        });
      }
      hits.push(hit);
      if (!hit) own.add({ xy: point, index });
    });
    const gap = (index: number) => hits[index]?.distance ?? Infinity;
    const known = hits.map(Boolean);

    // Short detours that return to the same place are GPS noise. Otherwise the stretch
    // connects two paths and must stay.
    for (const run of runsOf(known)) {
      if (run.value || run.from === 0 || run.to === end || span(run) >= 3 * tolerance) continue;
      const [before, after] = [hits[run.from - 1]!, hits[run.to + 1]!];
      if (before.line !== after.line) continue;
      const where = before.line === undefined ? at : lines[before.line].at;
      if (Math.abs(where[before.index] - where[after.index]) <= 2 * span(run) + 2 * tolerance) known.fill(true, run.from, run.to + 1);
    }
    // Short known stretches are crossings, not a shared path.
    const touches: number[] = [];
    const isShared = known.slice();
    for (const run of runsOf(known)) {
      if (!run.value || span(run) >= 2 * tolerance || (run.from === 0 && run.to === end)) continue;
      let closest = run.from;
      for (let index = run.from; index <= run.to; index++) if (gap(index) < gap(closest)) closest = index;
      touches.push(closest);
      isShared.fill(false, run.from, run.to + 1);
    }

    const placed: (Position | undefined)[] = new Array(points.length);
    const resolve = (index: number): Position | undefined => {
      const hit = hits[index];
      if (!hit) return undefined;
      if (hit.line !== undefined) return { line: hit.line, index: hit.index };
      // The earlier part may itself have been smoothed away.
      for (let step = 0; step <= 20; step++) {
        const found = placed[hit.index - step] ?? placed[hit.index + step];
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

    const ends: [Position, number][] = [];
    const created: number[] = [];
    for (const run of runsOf(isShared)) {
      if (run.value) continue;
      const first = run.from > 0 ? meet(run.from - 1, -1) : 0;
      const last = run.to < end ? meet(run.to + 1, 1) : end;
      // Loose ends at a shared car park or hut.
      if ((run.from > 0) !== (run.to < end) && span(run) < 2 * tolerance) continue;
      const line = lines.length;
      created.push(line);
      linksOf.push([]);
      covers.push([]);
      lines.push({
        source: piece.id, recording: piece.recording, coarse: piece.coarse, points: points.slice(first, last + 1), xy: xy.slice(first, last + 1),
        at: at.slice(first, last + 1).map((value) => value - at[first])
      });
      for (let index = run.from; index <= run.to; index++) placed[index] = { line, index: index - first };
      if (run.from > 0) ends.push([{ line, index: 0 }, first]);
      if (run.to < end) ends.push([{ line, index: last - first }, last]);
    }
    for (const [position, index] of ends) connect(position, resolve(index), 0);
    for (const index of touches) connect(placed[index], resolve(index));

    // Follow the shared stretches: note who else walks there, and connect two lines
    // where this track changes from one to the other.
    for (const run of runsOf(isShared)) {
      if (!run.value) continue;
      const stretches: { from: Position; to: Position; length: number }[] = [];
      let previousIndex = run.from;
      for (let index = run.from; index <= run.to; index++) {
        const position = resolve(index);
        if (!position) continue;
        const last = stretches.at(-1);
        const walked = at[index] - at[previousIndex];
        if (last && isNear(last.to, position, 2 * walked + 2 * tolerance)) {
          last.to = position;
          last.length += walked;
        } else stretches.push({ from: position, to: position, length: 0 });
        previousIndex = index;
      }
      // Jumping to a neighbouring line and back is GPS noise.
      const steady = stretches.filter((stretch, index) => {
        const [before, after] = [stretches[index - 1], stretches[index + 1]];
        return !(before && after && stretch.length < 2 * tolerance && isNear(before.to, after.from, stretch.length * 2 + 4 * tolerance));
      });
      steady.forEach(({ from, to }, index) => {
        if (index && !isNear(steady[index - 1].to, from, 4 * tolerance)) connect(steady[index - 1].to, from, 6 * tolerance);
        if (lines[from.line].source !== piece.id) covers[from.line].push({ source: piece.id, from: Math.min(from.index, to.index), to: Math.max(from.index, to.index) });
      });
    }

    // Real crossings, even where no point of one line is close to a point of the other.
    for (const number of created) {
      const line = lines[number];
      for (let index = 1; index < line.xy.length; index++) {
        const [a, b] = [line.xy[index - 1], line.xy[index]];
        const middle: Xy = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, a[2]];
        segments.each(middle, (entry) => {
          const other = lines[entry.line];
          if (!cross(a, b, other.xy[entry.index - 1], other.xy[entry.index])) return;
          if (other.recording === line.recording && !similarElevation(line.points[index], other.points[entry.index])) return;
          if (entry.line === number && line.at[index] - line.at[entry.index] < 4 * SELF_TOLERANCE) return;
          connect({ line: number, index }, { line: entry.line, index: entry.index });
        });
        segments.add({ line: number, index, xy: middle });
      }
    }

    piece.start = placed[0] ?? resolve(0);
    piece.end = placed[end] ?? resolve(end);
    if (at[end] > 4 * SELF_TOLERANCE && distance(xy[0], xy[end]) <= selfTolerance) connect(piece.start, piece.end);
    placed.forEach((position, index) => { if (position) grid.add({ ...position, xy: xy[index] }); });
  }
  for (const piece of pieces) if (piece.previous) connect(piece.previous.end, piece.start, 0);

  return {
    lines, links,
    sections: findSections(lines, links, covers, tolerance),
    trackLength: pieces.reduce((sum, piece) => sum + piece.at.at(-1)!, 0),
    length: lines.reduce((sum, line) => sum + line.at.at(-1)!, 0)
  };
}

function cutPositions(lines: Line[], links: Link[], extra: Position[] = []): number[][] {
  const cuts = lines.map((line) => new Set([0, line.points.length - 1]));
  for (const { line, index } of [...links.flatMap(({ a, b }) => [a, b]), ...extra]) cuts[line].add(index);
  return cuts.map((set) => [...set].sort((a, b) => a - b));
}

function findSections(lines: Line[], links: Link[], covers: Cover[][], tolerance: number): Section[] {
  return cutPositions(lines, links).flatMap((cuts, number) => {
    const { at, source, coarse } = lines[number];
    // A section also ends where another track joins or leaves without a junction.
    for (const { from, to } of covers[number]) {
      for (const index of [from, to]) if (!cuts.some((cut) => Math.abs(at[cut] - at[index]) <= 3 * tolerance)) cuts.push(index);
    }
    cuts.sort((a, b) => a - b);
    return cuts.slice(1).map((to, position) => {
      const from = cuts[position];
      const shared = new Map<string, number>();
      for (const cover of covers[number]) {
        const overlap = at[Math.min(to, cover.to)] - at[Math.max(from, cover.from)];
        if (overlap > 0) shared.set(cover.source, (shared.get(cover.source) ?? 0) + overlap);
      }
      const others = [...shared].filter(([, overlap]) => overlap >= (at[to] - at[from]) / 2).map(([id]) => id);
      return { line: number, from, to, coarse, sources: [source, ...others] };
    });
  });
}

/** The closest place on the network, however far away it is. */
export function nearestPosition(network: Network, point: Coordinates): (Position & { distance: number; coordinates: Coordinates }) | undefined {
  const [x, y, scale] = project(point);
  let best: (Position & { distance: number }) | undefined;
  network.lines.forEach(({ xy }, line) => {
    for (let index = 1; index < xy.length; index++) {
      const [a, b] = [xy[index - 1], xy[index]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const part = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const gap = Math.hypot(a[0] + dx * part - x, a[1] + dy * part - y) * scale;
      if (gap < (best?.distance ?? Infinity)) best = { line, index: part < .5 ? index - 1 : index, distance: gap };
    }
  });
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
  /** The way from each stop to the next one. */
  legs: TrackPoint[][];
  length: number;
  ascent: number;
  descent: number;
  /** Length of the parts known only from a few widely spaced points. */
  coarseLength: number;
}

interface Edge {
  from: Position;
  to: Position;
  length: number;
  coarse: boolean;
  isLink: boolean;
}

const nodeKey = ({ line, index }: Position) => `${line}:${index}`;

function edgeKey({ from, to }: Edge): string {
  return `${from.line}:${Math.min(from.index, to.index)}`;
}

function shortestPath(graph: Map<string, Edge[]>, from: string, to: string, used: Set<string>): Edge[] | undefined {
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
      const target = nodeKey(edge.to);
      if (done.has(target)) continue;
      const factor = (edge.coarse ? COARSE_FACTOR : 1) * (!edge.isLink && used.has(edgeKey(edge)) ? REUSE_FACTOR : 1);
      const next = cost.get(current)! + edge.length * factor;
      if (next >= (cost.get(target) ?? Infinity)) continue;
      cost.set(target, next);
      via.set(target, { previous: current, edge });
      open.add(target);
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
    if (last && part.source && last.source === part.source) {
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
  const addEdge = (from: Position, to: Position, length: number, coarse: boolean, isLink: boolean) => {
    for (const edge of [{ from, to, length, coarse, isLink }, { from: to, to: from, length, coarse, isLink }]) {
      const edges = graph.get(nodeKey(edge.from));
      if (edges) edges.push(edge);
      else graph.set(nodeKey(edge.from), [edge]);
    }
  };
  cutPositions(network.lines, network.links, positions).forEach((cuts, line) => cuts.slice(1).forEach((to, position) => {
    const { at, coarse } = network.lines[line];
    addEdge({ line, index: cuts[position] }, { line, index: to }, at[to] - at[cuts[position]], coarse, false);
  }));
  for (const { a, b, length } of network.links) addEdge(a, b, length, false, true);

  const result: PlannedRoute = { parts: [], legs: [], length: 0, ascent: 0, descent: 0, coarseLength: 0 };
  const used = new Set<string>();
  // Devices disagree about absolute elevation, so the step between two recordings does not count.
  let climbing: { recording: number; points: TrackPoint[] } | undefined;
  const addClimb = () => {
    const { ascent, descent } = climb(climbing?.points ?? []);
    result.ascent += ascent;
    result.descent += descent;
    climbing = undefined;
  };
  const addPart = (source: string | undefined, sources: string[], points: TrackPoint[], length: number) => {
    const last = result.parts.at(-1);
    result.length += length;
    result.legs.at(-1)!.push(...points);
    if (last && source && last.source === source && last.sources.join() === sources.join()) {
      last.points.push(...(last.points.at(-1) === points[0] ? points.slice(1) : points));
      last.length += length;
    } else result.parts.push({ source, sources, points: [...points], length });
  };

  if (roundTrip && targets.length > 1) targets.push(targets[0]);
  targets.slice(1).forEach((to, index) => {
    const from = targets[index];
    const isWayBack = roundTrip && index === targets.length - 2;
    result.legs.push([]);
    const path = from.position && to.position && shortestPath(graph, nodeKey(from.position), nodeKey(to.position), isWayBack ? used : new Set());
    if (!path) {
      addClimb();
      addPart(undefined, [], [from.coordinates, to.coordinates], distance(project(from.coordinates), project(to.coordinates)));
      return;
    }
    for (const edge of path) {
      const { from: { line, index: start }, to: { line: nextLine, index: stop }, length } = edge;
      const { source, points, recording } = network.lines[line];
      if (edge.isLink) {
        // The step from one line to the next belongs to the path that was followed so far.
        const last = result.parts.at(-1);
        const next = network.lines[nextLine];
        if (length) addPart(last?.source ?? next.source, last?.source ? last.sources : [next.source], [points[start], next.points[stop]], length);
        continue;
      }
      used.add(edgeKey(edge));
      const slice = start < stop ? points.slice(start, stop + 1) : points.slice(stop, start + 1).reverse();
      const sources = sectionAt(network, { line, index: Math.floor((start + stop) / 2) })?.sources ?? [source];
      if (climbing?.recording !== recording) addClimb();
      climbing ??= { recording, points: [] };
      climbing.points.push(...slice);
      if (edge.coarse) result.coarseLength += length;
      addPart(source, sources, slice, length);
    }
  });
  addClimb();
  return result;
}
