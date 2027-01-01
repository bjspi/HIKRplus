import { describe, expect, it } from "vitest";
import { Eraser, eraseRoute } from "../content/route-eraser";
import { piecesOf, type RouteStop } from "../content/route-plan";
import { repeatedLength, shortestWalk } from "../content/route-walk";
import { buildNetwork, planRoute } from "../shared/track-network";

const METRE = 1 / 111_195;
const EAST = METRE / Math.cos(47 * Math.PI / 180);
const at = (x: number, y: number) => ({ lat: 47 + y * METRE, lng: 8 + x * EAST });
const via = (x: number, y: number): RouteStop => ({ ...at(x, y), via: true });
/** A track with a recorded point every 20 metres. */
const source = (id: string, ...corners: [number, number][]) => ({ id, tracks: [{ points: corners.flatMap(([x, y], index) => {
  const [a, b] = corners[index - 1] ?? [x, y];
  const steps = Math.max(1, Math.round(Math.hypot(x - a, y - b) / 20));
  return index ? Array.from({ length: steps }, (_, step) => at(a + (x - a) * (step + 1) / steps, b + (y - b) * (step + 1) / steps)) : [at(x, y)];
}) }] });
const near = (value: number, expected: number, margin = 60) => expect(Math.abs(value - expected), `${value} instead of ${expected}`).toBeLessThan(margin);

// A straight path with a second one above it, a side path and a far crossing.
const network = buildNetwork([source("A", [0, 0], [3000, 0]), source("B", [1000, 0], [1000, 400], [2000, 400], [2000, 0]), source("C", [500, 0], [500, -600])], 30);
const plan = (...stops: RouteStop[]) => ({ stops, roundTrip: false, tolerance: 30 });
const length = (stops: RouteStop[]) => planRoute(network, stops, false).length;
const walk = (stops: RouteStop[], endIsFree = false) => shortestWalk(network, plan(...stops), planRoute(network, stops, false), endIsFree);

describe("shortestWalk", () => {
  it("leaves a route alone that repeats nothing", () => {
    expect(walk([at(0, 0), at(3000, 0)])).toBeUndefined();
    expect(walk([at(0, 0), via(1500, 400), at(3000, 0)])).toBeUndefined();
  });

  it("keeps a side trip, a way back and a loop with its approach", () => {
    expect(walk([at(0, 0), at(500, -500), at(3000, 0)])).toBeUndefined();
    expect(walk([at(0, 0), at(2500, 0), at(0, 0)])).toBeUndefined();
    expect(walk([at(0, 0), via(1500, 0), at(2000, 0), via(1500, 400), at(0, 0)])).toBeUndefined();
  });

  it("walks a path only once that the order of the strokes repeated", () => {
    // To the far end, back for the side path, and to the far end again.
    const stops = [at(0, 0), via(2500, 0), at(500, -500), at(2500, 0)];
    near(length(stops), 2500 + 2000 + 1000 + 2000);
    const result = walk(stops)!;
    near(length(result), 2500 + 1000);
    expect(result[0]).toMatchObject(at(0, 0));
    near(length(walk([at(0, 0), via(1500, 0), at(2500, 0), via(1500, 0), at(1000, 0), via(1500, 0), at(2500, 0)])!), 2500);
  });

  it("covers both sides of a loop and repeats the shorter one", () => {
    const stops = [at(0, 0), at(2000, 0), via(1500, 400), at(1000, 0), via(1500, 0), at(2000, 0), via(1500, 400), via(1000, 200), at(1000, 0), at(3000, 0)];
    const result = walk(stops)!;
    near(length(result), 3000 + 1800 + 1000);
    const route = planRoute(network, result, false);
    near(repeatedLength(network, result, route, false), 1000);
  });

  it("ends somewhere else when that saves the way back", () => {
    const stops = [at(0, 0), at(2500, 0), at(800, 0)];
    expect(walk(stops)).toBeUndefined();
    near(length(walk(stops, true)!), 2500);
  });

  it("makes one piece of what still hangs together after erasing", () => {
    // Out on the upper path to the far end, and back on the straight one.
    const stops = [at(0, 0), via(1500, 400), at(3000, 0), via(1500, 0), at(0, 0)];
    const route = planRoute(network, stops, false);
    const eraser = new Eraser(route, 20);
    for (const x of [1040, 1500, 1950]) eraser.add(at(x, 0));
    const erased = eraseRoute(network, { stops, roundTrip: false }, eraser);
    expect(piecesOf(erased.stops)).toHaveLength(2);
    const result = walk(erased.stops)!;
    expect(piecesOf(result)).toHaveLength(1);
    near(length(result), 1000 + 1800 + 1000);
  });

  it("leaves a real gap open", () => {
    const gap = { ...via(1800, 0), gap: true };
    expect(walk([at(0, 0), via(1200, 0), gap, at(3000, 0)])).toBeUndefined();
    // A loop with an approach, interrupted in the middle: one arm would have to be walked back.
    expect(walk([at(0, 0), via(1000, 300), { ...via(1400, 0), gap: true }, at(0, 0)])).toBeUndefined();
  });
});
