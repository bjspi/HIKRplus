import { nearbyPositions, pathFinder, type Network, type Position, type Step } from "./track-network";
import type { Coordinates } from "./types";

// Turns a rough pencil stroke into a way along the network. Each point of the stroke
// has a few possible places on nearby paths. The chosen sequence stays close to the
// stroke and is about as long as the stroke, so crossings and parallel paths that
// the pencil merely touches are ignored.

/** Possible places that are kept per point of the stroke. */
const MAX_CHOICES = 8;
/** What it costs when no path leads from one point of the stroke to the next. */
const GAP_COST = 30;
/** How many points before and after a turning point can belong to a slip of the pencil. */
const SLIP_POINTS = 3;

interface Sample {
  places: (Position & { coordinates: Coordinates })[];
  /** Lowest total cost up to each place, and the place before it. */
  costs: number[];
  previous: number[];
}

function metres(a: Coordinates, b: Coordinates): number {
  return Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111_195;
}

/** The fewest stops whose shortest connection leads through all positions in order. */
export function fewestStops(network: Network, chain: Position[]): Coordinates[] {
  const finder = pathFinder(network);
  const stops = [chain[0]];
  let anchor = 0;
  while (anchor < chain.length - 1) {
    const direct = finder.search(chain[anchor], chain.slice(anchor + 1));
    let next = anchor + 1;
    let walked = 0;
    for (let index = anchor + 1; index < chain.length; index++) {
      const [way] = finder.search(chain[index - 1], [chain[index]]);
      walked += way?.cost ?? 0;
      // Another way is shorter, so the route needs a stop before it.
      if (!way || (direct[index - anchor - 1]?.cost ?? 0) < walked - 2) break;
      next = index;
    }
    // Halfway round a loop both ways are equally long, so the stop must come a little earlier.
    const middle = chain[(anchor + next) >> 1];
    const isMeant = (target: number) => direct[target - anchor - 1]?.steps().some(({ from, to, section }) => section
      ? from.line === middle.line && Math.min(from.index, to.index) <= middle.index && middle.index <= Math.max(from.index, to.index)
      : [from, to].some((end) => end.line === middle.line && end.index === middle.index)) ?? true;
    if (next > anchor + 2 && !isMeant(next)) next = isMeant(next - 1) ? next - 1 : (anchor + next) >> 1;
    stops.push(chain[next]);
    anchor = next;
  }
  return stops.map(({ line, index }) => {
    const { lat, lng } = network.lines[line].points[index];
    return { lat, lng };
  });
}

/** Whether the second step may lead back along the first one. At a link between two lines
 *  only the length of the side trip tells. */
function turnsBack(arrival: Step, departure: Step): boolean {
  if (!arrival.section || !departure.section) return true;
  return arrival.to.line === departure.from.line
    && (arrival.to.index - arrival.from.index) * (departure.to.index - departure.from.index) < 0;
}

export class Trace {
  private readonly samples: Sample[] = [];
  /** Where the pencil was, and where it was last close to a path. */
  private last: Coordinates | undefined;
  private accepted: Coordinates | undefined;

  /** reach: how far the pencil may be from a path, in metres. */
  constructor(private readonly network: Network, private readonly reach: number) {}

  /** Add the next point of the stroke. Points away from every path are skipped.
   *  Close points are left out too, except for the last one. */
  add(point: Coordinates, isLast = false): void {
    const from = this.last;
    const spacing = this.reach / 2;
    if (!from) return this.sample(point);
    const length = metres(from, point);
    if (length < spacing && !(isLast && length)) return;
    // A fast movement leaves long gaps between two events.
    const steps = Math.max(1, Math.floor(length / spacing));
    for (let step = 1; step <= steps; step++) {
      const part = step / steps;
      this.sample({ lat: from.lat + (point.lat - from.lat) * part, lng: from.lng + (point.lng - from.lng) * part });
    }
  }

  private sample(point: Coordinates): void {
    const near = nearbyPositions(this.network, point, this.reach).slice(0, MAX_CHOICES);
    if (near.length || this.accepted) this.last = point;
    if (!near.length) return;
    const step = this.accepted ? metres(this.accepted, point) : 0;
    this.accepted = point;
    const before = this.samples.at(-1);
    const own = near.map((place) => (3 * place.distance / this.reach) ** 2 / 2);
    if (!before) {
      this.samples.push({ places: near, costs: own, previous: near.map(() => -1) });
      return;
    }
    const finder = pathFinder(this.network);
    const costs = near.map(() => Infinity);
    const previous = near.map(() => 0);
    before.places.forEach((place, index) => {
      const ways = finder.search(place, near, { plain: true, limit: 4 * step + 4 * this.reach });
      ways.forEach((way, target) => {
        const detour = way ? Math.min(GAP_COST, Math.abs(way.cost - step) / (this.reach / 2)) : GAP_COST;
        const total = before.costs[index] + detour + own[target];
        if (total < costs[target]) [costs[target], previous[target]] = [total, index];
      });
    });
    this.samples.push({ places: near, costs, previous });
  }

  /** Leave out short side trips, where the pencil shook next to a crossing. */
  private withoutSlips(chain: Sample["places"]): Sample["places"] {
    const finder = pathFinder(this.network);
    const cost = (from: Position, to: Position) => finder.search(from, [to], { plain: true })[0]?.cost ?? Infinity;
    const slips = new Set<number>();
    for (let index = 1; index < chain.length - 1; index++) {
      const [there] = finder.search(chain[index - 1], [chain[index]], { plain: true });
      const [back] = finder.search(chain[index], [chain[index + 1]], { plain: true });
      const [arrival, departure] = [there?.steps().at(-1), back?.steps()[0]];
      if (!arrival || !departure || !turnsBack(arrival, departure)) continue;
      const [first, last] = [Math.max(0, index - SLIP_POINTS), Math.min(chain.length - 1, index + SLIP_POINTS)];
      const direct = cost(chain[first], chain[last]);
      const detours = chain.slice(first + 1, last).map((place) => cost(chain[first], place) + cost(place, chain[last]) - direct);
      // A longer side trip was drawn on purpose.
      if (!detours.every((detour) => detour <= 1.5 * this.reach)) continue;
      detours.forEach((detour, at) => { if (detour > 2) slips.add(first + 1 + at); });
    }
    if (!slips.size) return chain;
    // What looked like a turning point may have hidden another one.
    return this.withoutSlips(chain.filter((_, index) => !slips.has(index)));
  }

  /** The fewest stops whose shortest connection follows the stroke. */
  stops(): Coordinates[] {
    if (!this.samples.length) return [];
    const places: Sample["places"] = [];
    const { costs } = this.samples.at(-1)!;
    let choice = costs.indexOf(Math.min(...costs));
    for (let index = this.samples.length - 1; index >= 0; index--) {
      places.unshift(this.samples[index].places[choice]);
      choice = this.samples[index].previous[choice];
    }
    const chain = this.withoutSlips(places.filter(({ line, index }, at) => line !== places[at - 1]?.line || index !== places[at - 1].index));
    return fewestStops(this.network, chain);
  }
}
