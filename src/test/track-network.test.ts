import { describe, expect, it } from "vitest";
import { Eraser, eraseRoute } from "../content/route-eraser";
import { applySection, applyStroke, closeGaps, finishDraft, nearestEnd, insertStop, isSameWay, piecesOf, removeStop, reverseStops, type RouteStop } from "../content/route-plan";
import { reportsGpx, routeGpx, routeSections, tracksGpx } from "../content/route-gpx";
import { parseGeodata, type TrackPoint } from "../shared/geodata";
import { parseHtml, parseReportText } from "../shared/parser";
import { buildNetwork, mergeParts, nearestPosition, pathFinder, planRoute, sectionAt } from "../shared/track-network";
import { Trace } from "../shared/track-trace";

const METRE = 1 / 111_195;
const EAST = METRE / Math.cos(47 * Math.PI / 180);
/** A point given in metres east and north of a fixed origin. */
const at = (x: number, y: number, ele?: number): TrackPoint => ({ lat: 47 + y * METRE, lng: 8 + x * EAST, ...(ele === undefined ? {} : { ele }) });
const source = (id: string, ...corners: [number, number, number?][]) => ({ id, tracks: [{ points: corners.map((corner) => at(...corner)) }] });

// B runs 10 m beside A between x = 1000 and 2000 and leaves it on both sides.
const A = source("A", [0, 0], [3000, 0]);
const B = source("B", [1000, 800], [1000, 10], [2000, 10], [2000, 800]);

describe("buildNetwork", () => {
  it("merges the shared stretch and keeps the branches", () => {
    const network = buildNetwork([B, A], 30);
    expect(network.trackLength).toBeCloseTo(5580, -1);
    expect(Math.abs(network.length - 4600)).toBeLessThan(80);
    const sourcesAt = (x: number, y: number) => sectionAt(network, nearestPosition(network, at(x, y))!)!.sources;
    expect(sourcesAt(500, 0)).toEqual(["A"]);
    expect(sourcesAt(1500, 5)).toEqual(["A", "B"]);
    expect(sourcesAt(1000, 500)).toEqual(["B"]);
  });

  it("keeps parallel paths apart when they are farther away than the tolerance", () => {
    expect(buildNetwork([A, source("C", [0, 60], [3000, 60])], 30).length).toBeCloseTo(6000, -1);
    expect(buildNetwork([A, source("C", [0, 60], [3000, 60])], 80).length).toBeCloseTo(3000, -1);
  });

  it("counts a way there and back once but keeps switchbacks", () => {
    expect(Math.abs(buildNetwork([source("D", [0, 0], [1500, 0], [0, 5])], 30).length - 1500)).toBeLessThan(160);
    const bends = source("E", [0, 0], [100, 15], [0, 30], [100, 45], [0, 60], [100, 75]);
    expect(buildNetwork([bends], 30).length / buildNetwork([bends], 30).trackLength).toBeGreaterThan(.6);
  });

  it("copes with no tracks at all", () => {
    const network = buildNetwork([], 30);
    expect(network.sections).toEqual([]);
    expect(planRoute(network, [at(0, 0), at(300, 400)], false)).toMatchObject({ length: expect.closeTo(500, 0), ascent: 0 });
  });
});

describe("planRoute", () => {
  it("changes from one report to another where they meet", () => {
    const route = planRoute(buildNetwork([A, B], 30), [at(200, 0), at(1000, 700)], false);
    expect(mergeParts(route.parts).map((part) => part.source)).toEqual(["A", "B"]);
    expect(Math.abs(route.length - 1500)).toBeLessThan(50);
  });

  it("names every report along a shared stretch", () => {
    const route = planRoute(buildNetwork([A, B], 30), [at(200, 0), at(2800, 0)], false);
    expect(route.parts.map((part) => part.sources)).toEqual([["A"], ["A", "B"], ["A"]]);
    expect(route.parts.every((part) => part.source === "A")).toBe(true);
  });

  it("switches at a crossing", () => {
    const route = planRoute(buildNetwork([A, source("C", [1500, -900], [1500, 900])], 30), [at(500, 0), at(1500, 600)], false);
    expect(mergeParts(route.parts).map((part) => part.source)).toEqual(["A", "C"]);
    expect(Math.abs(route.length - 1600)).toBeLessThan(40);
  });

  it("returns on a different path on a round trip", () => {
    const loop = source("L", [1000, 0], [1000, 600], [2000, 600], [2000, 0]);
    const route = planRoute(buildNetwork([A, loop], 30), [at(1000, 0), at(2000, 0)], true);
    expect(Math.abs(route.length - 3200)).toBeLessThan(80);
    expect(mergeParts(route.parts).map((part) => part.source)).toEqual(["A", "L"]);
  });

  it("marks gaps and stops without a path as straight lines", () => {
    const network = buildNetwork([A, source("Z", [0, 5000], [1000, 5000])], 30);
    expect(planRoute(network, [at(0, 0), at(0, 5000)], false).parts).toMatchObject([{ length: expect.closeTo(5000, -1) }]);
    const lost = planRoute(network, [at(0, 0), at(0, 2000), at(1000, 5000)], false);
    expect(lost.parts.map((part) => part.source)).toEqual([undefined, undefined]);
    expect(lost.parts[0].points[1]).toEqual(at(0, 2000));
  });

  it("adds up the climb per report and ignores noise", () => {
    const network = buildNetwork([source("A", [0, 0, 1000], [500, 0, 1003], [1000, 0, 1200], [2000, 0, 1100])], 30);
    const route = planRoute(network, [at(0, 0), at(2000, 0)], false);
    expect(Math.abs(route.ascent - 200)).toBeLessThan(10);
    expect(Math.abs(route.descent - 100)).toBeLessThan(10);
  });
});

// Cases found in a review of v0.2.23.
describe("network details", () => {
  const plan = (sources: Parameters<typeof buildNetwork>[0], stops: [number, number][], roundTrip = false, tolerance = 30) =>
    planRoute(buildNetwork(sources, tolerance), stops.map(([x, y]) => at(x, y)), roundTrip);
  const near = (value: number, expected: number, margin: number) => expect(Math.abs(value - expected), `${value} instead of ${expected}`).toBeLessThan(margin);

  it("keeps a short stretch that connects two paths", () => {
    const route = plan([source("A", [0, 0], [1000, 0]), source("B", [1100, 0], [1100, 1000]), source("C", [900, 0], [1100, 0], [1100, 100])], [[0, 0], [1100, 1000]]);
    expect(route.parts.every((part) => part.source)).toBe(true);
    near(route.length, 2100, 40);
  });

  it("does not cut switchbacks short", () => {
    const bends = source("E", [0, 0], [150, 10], [0, 20], [150, 30], [0, 40], [150, 50]);
    near(plan([bends], [[0, 0], [150, 50]]).length, 752, 15);
    // A second recording of the same path must not open shortcuts either.
    const again = source("F", [0, 3], [150, 13], [0, 23], [150, 33], [0, 43], [150, 53]);
    near(plan([bends, again], [[0, 0], [150, 50]]).length, 752, 40);
  });

  it("includes the step between two lines in length and points", () => {
    const route = plan([source("A", [0, 0], [500, 0]), source("B", [0, 25], [0, 500])], [[0, 0], [0, 500]], true);
    near(route.length, 1000, 3);
    expect(route.parts[0].points[0].lat).toBeCloseTo(at(0, 0).lat, 6);
  });

  it("finds crossings that are finer than the tolerance", () => {
    const route = plan([source("A", [-497.5, 0], [497.5, 0]), source("B", [0, -497.5], [0, 497.5])], [[-497.5, 0], [0, 497.5]], false, 10);
    near(route.length, 995, 20);
    expect(route.parts.every((part) => part.source)).toBe(true);
  });

  it("leads a side path up to the junction even with a wide tolerance", () => {
    // B runs 65 m beside A for a long time before it joins.
    const network = buildNetwork([A, source("B", [1500, 0], [1400, 65], [1000, 65], [900, 400], [900, 1000])], 75);
    expect(network.links).toHaveLength(1);
    expect(network.links[0].length).toBeLessThan(10);
  });

  it("does not connect paths that only pass each other", () => {
    const network = buildNetwork([A, source("B", [1000, 800], [1000, 60], [1200, 60], [1200, 800])], 75);
    expect(network.links).toEqual([]);
    near(network.length, 3000 + 1680, 10);
  });

  it("closes small loops", () => {
    near(plan([source("A", [0, 0], [50, 0], [50, 50], [0, 50], [0, 0])], [[0, 0], [0, 50]], true).length, 200, 5);
  });

  it("prefers a much longer way back over the same way", () => {
    near(plan([source("A", [0, 0], [1000, 0]), source("B", [0, 0], [0, 2000], [1000, 2000], [1000, 0])], [[0, 0], [1000, 0]], true).length, 6000, 60);
  });

  it("does not count the elevation offset between two recordings of one report", () => {
    const report = { id: "A", tracks: [{ points: [at(0, 0, 500), at(1000, 0, 500)] }, { points: [at(1000, 0, 1300), at(2000, 0, 1300)] }] };
    const route = planRoute(buildNetwork([report], 30), [at(0, 0), at(2000, 0)], false);
    expect([route.ascent, route.descent]).toEqual([0, 0]);
    near(route.length, 2000, 5);
  });

  it("names a source only where it runs along", () => {
    const network = buildNetwork([A, source("B", [1000, 0], [2000, 0])], 30);
    expect(network.sections.map((section) => section.sources)).toEqual([["A"], ["A", "B"], ["A"]]);
  });

  it("measures correctly when the places are far apart", () => {
    const north = { id: "N", tracks: [{ points: [{ lat: 60, lng: 8 }, { lat: 60, lng: 8 + 1000 * METRE / Math.cos(Math.PI / 3) }] }] };
    const route = planRoute(buildNetwork([A, north], 30), north.tracks[0].points, false);
    near(route.length, 1000, 2);
  });
});

describe("level of detail", () => {
  /** A winding path, recorded every few metres. */
  const winding = (step: number, from = 0, to = 4000): [number, number][] =>
    Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => [from + i * step, 12 * Math.sin((from + i * step) / 40)]);

  it("draws the track with the most points, not the longest one", () => {
    const rough = source("rough", ...winding(70, 0, 4200));
    const fine = source("fine", ...winding(5));
    const network = buildNetwork([rough, fine], 30);
    expect(sectionAt(network, nearestPosition(network, at(2000, 0))!)!.sources).toEqual(["fine", "rough"]);
  });

  it("decides section by section when only a part of a track is coarse", () => {
    const mixed = source("mixed", ...winding(4, 0, 2000), [3000, 0], [4000, 0], [5000, 0]);
    const plain = source("plain", ...winding(14, 1000, 4000));
    const network = buildNetwork([mixed, plain], 30);
    const sourcesAt = (x: number) => sectionAt(network, nearestPosition(network, at(x, 0))!)!;
    expect(sourcesAt(500).sources[0]).toBe("mixed");
    expect(sourcesAt(3000).sources[0]).toBe("plain");
    expect(sourcesAt(4600)).toMatchObject({ coarse: true, sources: ["mixed"] });
    const route = planRoute(network, [at(0, 0), at(5000, 0)], false);
    expect(route.parts.every((part) => part.source)).toBe(true);
    // The coarse line starts where it meets the detailed one, which is hard to tell on a straight path.
    expect(Math.abs(route.coarseLength - 1000)).toBeLessThan(150);
  });

  it("avoids a coarse line when a detailed path exists", () => {
    const coarse = source("coarse", [0, 0], [2000, 0]);
    const fine = source("fine", ...Array.from({ length: 251 }, (_, i): [number, number] => [i * 8, 400 * Math.sin(i / 250 * Math.PI)]));
    expect(mergeParts(planRoute(buildNetwork([coarse, fine], 30), [at(0, 0), at(2000, 0)], false).parts).map((part) => part.source)).toEqual(["fine"]);
  });
});

describe("route plan", () => {
  const detour = source("W", [0, 0], [0, 700], [800, 700], [800, 0], [1000, 0], [1000, 1000]);

  it("inserts a stop into the leg it lies on", () => {
    const network = buildNetwork([detour], 30);
    const plan = { stops: [at(0, 0), at(1000, 0), at(1000, 1000)], roundTrip: false, tolerance: 30 };
    const stop = nearestPosition(network, at(800, 700))!.coordinates;
    const stops = insertStop(network, plan, stop);
    expect(stops.indexOf(stop)).toBe(1);
    expect(Math.abs(planRoute(network, stops, false).length - 3400)).toBeLessThan(10);
  });

  const loop = buildNetwork([source("A", [0, 0], [1000, 0]), source("B", [0, 0], [0, 200], [1000, 200], [1000, 0])], 30);
  const round = { stops: [at(0, 0), at(1000, 0)], roundTrip: true, tolerance: 30 };

  it("keeps the direction of a round trip when a stop is added to the way back", () => {
    const stop = nearestPosition(loop, at(500, 200))!.coordinates;
    expect(insertStop(loop, round, stop).indexOf(stop)).toBe(2);
  });

  it("walks a round trip the other way and keeps its start", () => {
    const sourcesOf = (stops: typeof round.stops) => mergeParts(planRoute(loop, stops, true).parts).map((part) => part.source);
    expect(sourcesOf(round.stops)).toEqual(["A", "B"]);
    const once = reverseStops(loop, round).stops;
    expect(once[0]).toEqual(round.stops[0]);
    expect(sourcesOf(once)).toEqual(["B", "A"]);
    const twice = reverseStops(loop, { ...round, stops: once }).stops;
    expect(sourcesOf(twice)).toEqual(["A", "B"]);
    expect(reverseStops(loop, { ...round, stops: twice }).stops).toHaveLength(3);
    expect(reverseStops(loop, { ...round, roundTrip: false }).stops).toEqual([...round.stops].reverse());
  });

  it("notices a different way of the same length but not another track on the same way", () => {
    const stops = [at(0, 0), at(3000, 0)];
    const plan = (...sources: Parameters<typeof buildNetwork>[0]) => planRoute(buildNetwork(sources, 30), stops, false);
    expect(isSameWay(plan(A), plan(source("C", [0, 12], [3000, 12])), 30)).toBe(true);
    expect(isSameWay(plan(A), plan(source("C", [0, 85], [3000, 85])), 30)).toBe(false);
  });

  it("writes one continuous GPX track that can be read again", () => {
    const route = planRoute(buildNetwork([A, B], 30), [at(200, 0), at(1000, 700)], false);
    const gpx = routeGpx("Stock & Stein", route, (url) => ({ title: `<Tour ${url}>`, url: `https://www.hikr.org/tour/${url}`, grades: { hikingGrade: "T4" }, geodataCount: 1 }));
    expect(gpx).toContain("<text>&lt;Tour A&gt;</text>");
    expect(gpx).toContain("km 0.0–0.8: &lt;Tour A&gt;, T4, https://www.hikr.org/tour/A\n");
    const tracks = parseGeodata(gpx);
    expect(tracks).toHaveLength(1);
    expect(tracks[0].name).toBe("Stock & Stein");
    expect(tracks[0].points.at(-1)!.lat).toBeCloseTo(at(0, 700).lat, 3);
  });
});

describe("reportsGpx", () => {
  const route = planRoute(buildNetwork([A, B], 30), [at(200, 0), at(2600, 0)], false);

  it("splits the route where other reports lead along it", () => {
    const sections = routeSections(route);
    expect(sections.map(({ sources }) => [...sources].sort())).toEqual([["A"], ["A", "B"], ["A"]]);
    expect(sections[0].from).toBe(0);
    expect(sections.at(-1)!.to).toBeCloseTo(route.length, 3);
    expect(sections.slice(1).map(({ from }) => from)).toEqual(sections.slice(0, -1).map(({ to }) => to));
    expect(routeSections(route, true)).toHaveLength(1);
  });

  it("links every section to its reports and contains each text once", () => {
    const text = (id: string) => `Text ${id} <b> & "more"\u0007\nnext line`;
    const file = reportsGpx("Route", route, (id) => ({ url: id, title: `Tour ${id}`, author: "x", grades: { hikingGrade: "T5" }, geodataCount: 1, text: text(id) }), [{ name: "Top", coordinates: at(0, 0) }]);
    const doc = new DOMParser().parseFromString(file, "application/xml");
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    const links = [...doc.getElementsByTagName("trk")].map((track) => [...track.getElementsByTagName("link")].map((link) => link.getAttribute("href")!.at(-1)).sort().join(""));
    expect(links).toEqual(["A", "AB", "A"]);
    const reports = [...doc.getElementsByTagName("hikr:report")];
    expect(reports.map((report) => report.getElementsByTagName("hikr:sections")[0].textContent)).toEqual(["1, 2, 3", "2"]);
    expect(reports[0].getElementsByTagName("hikr:text")[0].textContent).toBe(text("A").replace("\u0007", ""));
    // The sections follow each other without a gap.
    const tracks = parseGeodata(file);
    expect(tracks).toHaveLength(3);
    tracks.slice(1).forEach((track, index) => expect(track.points[0]).toEqual(tracks[index].points.at(-1)));
  });
});

describe("tracksGpx", () => {
  it("keeps every track with its own name", () => {
    const tracks = parseGeodata(tracksGpx("All", [{ name: "One & two", points: A.tracks[0].points }, { points: B.tracks[0].points }], []));
    expect(tracks.map(({ name, points }) => [name, points.length])).toEqual([["One & two", 2], ["All", 4]]);
  });
});

describe("pencil", () => {
  // A straight path with a loop above it between x = 1000 and 2000, and a path that crosses at 500.
  const network = buildNetwork([A, source("L", [1000, 0], [1000, 400], [2000, 400], [2000, 0]), source("X", [500, -600], [500, 600])], 30);
  const draw = (...corners: [number, number][]) => {
    const trace = new Trace(network, 80);
    let shake = 1;
    corners.forEach(([x, y], index) => {
      const [fromX, fromY] = corners[Math.max(0, index - 1)];
      const steps = Math.max(1, Math.ceil(Math.hypot(x - fromX, y - fromY) / 30));
      for (let step = index ? 1 : steps; step <= steps; step++) {
        shake = -shake;
        trace.add(at(fromX + (x - fromX) * step / steps, fromY + (y - fromY) * step / steps + shake * 25));
      }
    });
    trace.add(at(...corners.at(-1)!), true);
    return trace.stops();
  };
  const plan = (stops: RouteStop[]) => ({ stops, roundTrip: false, tolerance: 30 });
  const lengthOf = (stops: RouteStop[]) => planRoute(network, stops, false).length;
  const near = (value: number, expected: number, margin: number) => expect(Math.abs(value - expected), `${value} instead of ${expected}`).toBeLessThan(margin);

  it("follows a shaky stroke past crossings without side trips", () => {
    const stops = draw([100, 0], [900, 0]);
    expect(stops).toHaveLength(2);
    near(lengthOf(stops), 800, 60);
  });

  it("takes the drawn way even when another one is shorter", () => {
    near(lengthOf(draw([700, 0], [1000, 0], [1000, 400], [2000, 400], [2000, 0], [2400, 0])), 2500, 80);
  });

  it("continues, reroutes and restarts the route", () => {
    const first = applyStroke(plan([]), undefined, draw([100, 0], [800, 0]), 60);
    const second = applyStroke(plan(first.stops), planRoute(network, first.stops, false), draw([790, 0], [2600, 0]), 60);
    expect(second.replaced).toBe(false);
    near(lengthOf(second.stops), 2500, 60);
    const route = planRoute(network, second.stops, false);
    for (const stroke of [draw([1000, 0], [1000, 400], [2000, 400], [2000, 0]), draw([2000, 0], [2000, 400], [1000, 400], [1000, 0])]) {
      const moved = applyStroke(plan(second.stops), route, stroke, 60);
      expect(moved.replaced).toBe(true);
      near(lengthOf(moved.stops), 3300, 90);
      expect(moved.stops.filter((stop) => !stop.via)).toHaveLength(3);
    }
  });

  it("keeps the route until a detour comes back to it", () => {
    const stops = draw([100, 0], [2600, 0]);
    const route = planRoute(network, stops, false);
    const open = applyStroke(plan(stops), route, draw([1000, 0], [1000, 300]), 60);
    expect(open.stops).toBe(stops);
    expect(open.draft).toHaveLength(2);
    const longer = applyStroke({ ...plan(stops), draft: open.draft }, route, draw([1000, 300], [1000, 400], [1500, 400]), 60);
    expect(longer.stops).toBe(stops);
    // The last piece may also be drawn from the other side.
    for (const stroke of [draw([1500, 400], [2000, 400], [2000, 0]), draw([2000, 0], [2000, 400], [1500, 400])]) {
      const done = applyStroke({ ...plan(stops), draft: longer.draft }, route, stroke, 60);
      expect(done.draft).toBeUndefined();
      near(lengthOf(done.stops), 3300, 90);
    }
    const waiting = { ...plan(stops), draft: longer.draft };
    near(lengthOf(finishDraft(waiting, route, 60, "end")), 1800, 60);
    const sideTrip = finishDraft(waiting, route, 60, "return");
    near(lengthOf(sideTrip), 2500 + 2 * 900, 90);
    expect(sideTrip.filter((stop) => !stop.via)).toEqual([stops[0], longer.draft!.at(-1), stops.at(-1)]);
  });

  it("moves the shorter side of a round trip and keeps the rest", () => {
    // A round trip along the loop and back on the straight path, started on the straight path.
    const circle = { stops: draw([1500, 0], [1000, 0], [1000, 400], [2000, 400], [2000, 0]), roundTrip: true, tolerance: 30 };
    const wide = buildNetwork([A, source("L", [1000, 0], [1000, 400], [2000, 400], [2000, 0]), source("M", [1000, 0], [1000, -300], [2000, -300], [2000, 0])], 30);
    const route = planRoute(wide, circle.stops, true);
    near(route.length, 2800, 90);
    const trace = new Trace(wide, 80);
    for (const [x, y] of [[1000, 0], [1000, -100], [1000, -200], [1000, -300], ...Array.from({ length: 10 }, (_, index) => [1100 + index * 100, -300]), [2000, -200], [2000, -100], [2000, 0]]) trace.add(at(x, y), true);
    const moved = applyStroke(circle, route, trace.stops(), 60);
    expect(moved.draft).toBeUndefined();
    near(planRoute(wide, moved.stops, true).length, 3400, 120);
  });

  it("extends the beginning of the route too", () => {
    const base = draw([1000, 0], [1000, 400]);
    const before = applyStroke(plan(base), planRoute(network, base, false), draw([1000, 0], [600, 0]), 60);
    near(lengthOf(before.stops), 800, 60);
    expect(before.stops.at(-1)).toMatchObject(base.at(-1)!);
  });

  it("keeps a side trip that was drawn on purpose", () => {
    near(lengthOf(draw([100, 0], [500, 0], [500, 200], [500, 0], [900, 0])), 1200, 80);
  });

  it("ignores points away from every path", () => {
    expect(draw([100, 3000], [900, 3000])).toEqual([]);
  });

  it("adds whole sections in the right direction", () => {
    const sectionNear = (x: number, y: number) => pathFinder(network).stretchAt(nearestPosition(network, at(x, y))!)!;
    const first = applySection(network, plan([]), sectionNear(1500, 400));
    near(lengthOf(first), 1800, 60);
    const second = applySection(network, plan(first), sectionNear(700, 0));
    near(lengthOf(second), 2300, 60);
    const third = applySection(network, plan(second), sectionNear(500, 300));
    near(lengthOf(third), 2900, 60);
  });
});

describe("eraser", () => {
  const network = buildNetwork([A, source("L", [1000, 0], [1000, 400], [2000, 400], [2000, 0]), source("X", [500, -600], [500, 600])], 30);
  const erase = (corners: [number, number][], from: [number, number], to: [number, number], roundTrip = false) => {
    const stops: RouteStop[] = corners.map(([x, y]) => at(x, y));
    const route = planRoute(network, stops, roundTrip);
    const eraser = new Eraser(route, 30);
    for (let step = 0; step <= 20; step++) eraser.add(at(from[0] + (to[0] - from[0]) * step / 20, from[1] + (to[1] - from[1]) * step / 20 + (step % 2) * 10));
    const result = eraseRoute(network, { stops, roundTrip }, eraser);
    const lengthOf = (list: RouteStop[] = []) => planRoute(network, list, result.roundTrip).length;
    return { ...result, length: lengthOf(result.stops), other: lengthOf(result.suggestion), pieces: piecesOf(result.stops).length, before: stops };
  };
  const near = (value: number, expected: number, margin: number) => expect(Math.abs(value - expected), `${value} instead of ${expected}`).toBeLessThan(margin);

  it("shortens the route at both ends", () => {
    near(erase([[100, 0], [2600, 0]], [2200, 0], [2650, 0]).length, 2070, 40);
    near(erase([[100, 0], [2600, 0]], [50, 0], [400, 0]).length, 2170, 40);
    expect(erase([[100, 0], [900, 0]], [50, 0], [950, 0]).stops).toEqual([]);
  });

  it("removes a side trip and keeps the rest", () => {
    for (const [from, to] of [[[500, 30], [500, 420]], [[500, 420], [500, 380]], [[500, 420], [500, 40]], [[500, 200], [500, 260]]] as [[number, number], [number, number]][]) {
      const result = erase([[100, 0], [500, 400], [900, 0]], from, to);
      expect(result.pieces).toBe(1);
      near(result.length, 800 + 2 * Math.max(0, Math.min(from[1], to[1]) - 30), 70);
      expect(result.stops[0]).toBe(result.before[0]);
      expect(result.stops.at(-1)).toBe(result.before[2]);
    }
  });

  it("leaves a gap in the middle and suggests another way", () => {
    // Exactly the piece, only a part of it, and a little too much.
    for (const [from, to] of [[1000, 2000], [1300, 1600], [940, 2060]]) {
      const result = erase([[100, 0], [700, 0], [2600, 0]], [from, 0], [to, 0]);
      expect(result.pieces).toBe(2);
      near(result.length, 2500 - (to - from) - 60, 40);
      expect(result.stops.filter((stop) => !stop.via)).toEqual(result.before);
      near(result.other, 3300, 90);
      expect(result.suggestion!.filter((stop) => !stop.via)).toEqual(result.before);
    }
  });

  it("goes back to the straight way when the detour is erased", () => {
    near(erase([[100, 0], [1500, 400], [2600, 0]], [1100, 400], [1900, 400]).other, 2500, 60);
  });

  it("makes no suggestion without an alternative", () => {
    const result = erase([[100, 0], [2600, 0]], [2200, 0], [2400, 0]);
    expect(result.pieces).toBe(2);
    expect(result.suggestion).toBeUndefined();
  });

  it("opens a round trip where its start is erased", () => {
    const result = erase([[1500, 0], [1500, 400]], [1400, 0], [1600, 0], true);
    expect(result.roundTrip).toBe(false);
    near(result.length, 2540, 120);
  });
});

describe("route with gaps", () => {
  const network = buildNetwork([A, source("L", [1000, 0], [1000, 400], [2000, 400], [2000, 0]), source("X", [500, -600], [500, 600])], 30);
  const gapAt = (x: number, y: number, via = false): RouteStop => ({ ...at(x, y), gap: true, ...(via ? { via } : {}) });
  // From 100 to 900 and from 2100 to 2800.
  const stops: RouteStop[] = [at(100, 0), at(900, 0), gapAt(2100, 0), at(2800, 0)];
  const plan = { stops, roundTrip: false, tolerance: 30 };
  const route = planRoute(network, stops, false);
  const stroke = (...corners: [number, number][]) => applyStroke(plan, route, corners.map(([x, y]) => at(x, y)), 60);
  const lengthOf = (list: RouteStop[]) => planRoute(network, list, false).length;
  const near = (value: number, expected: number, margin = 60) => expect(Math.abs(value - expected), `${value} instead of ${expected}`).toBeLessThan(margin);

  it("counts only what is connected", () => {
    near(route.length, 1500);
    expect(route.parts.map(({ gap }) => gap)).toEqual([undefined, true]);
    expect(route.legs[1]).toEqual([]);
    const file = routeGpx("R", route, () => undefined);
    expect(parseGeodata(file)).toHaveLength(2);
  });

  it("connects two pieces in either direction", () => {
    for (const result of [stroke([900, 0], [1000, 400], [2100, 0]), stroke([2100, 0], [1000, 400], [900, 0])]) {
      expect(piecesOf(result.stops)).toHaveLength(1);
      expect(result.stops[0]).toEqual(stops[0]);
      near(lengthOf(result.stops), 2700 + 800, 90);
    }
    // To the far end, so the second piece turns round.
    const far = stroke([900, 0], [2800, 0]);
    expect(piecesOf(far.stops)).toHaveLength(1);
    near(lengthOf(far.stops), 2700 + 700, 90);
  });

  it("goes on from every open end", () => {
    for (const [result, expected] of [[stroke([900, 0], [1000, 300]), 1900], [stroke([2100, 0], [2000, 300]), 1900], [stroke([2000, 300], [2100, 0]), 1900], [stroke([2800, 0], [2990, 0]), 1690]] as const) {
      expect(result.draft).toBeUndefined();
      expect(piecesOf(result.stops)).toHaveLength(2);
      near(lengthOf(result.stops), expected, 70);
    }
  });

  it("keeps a stroke elsewhere as a piece of its own", () => {
    const result = stroke([1300, 400], [1700, 400]);
    expect(piecesOf(result.stops)).toHaveLength(3);
    near(lengthOf(result.stops), 1900);
  });

  it("keeps the gap when stops are removed or the route is turned round", () => {
    expect(piecesOf(removeStop([...stops, at(2900, 0)], 2)).map((piece) => piece.length)).toEqual([2, 2]);
    expect(removeStop(stops.slice(1), 0)[0].gap).toBeUndefined();
    const turned = reverseStops(network, plan).stops;
    expect(turned.map(({ gap }) => Boolean(gap))).toEqual([false, false, true, false]);
    near(lengthOf(turned), 1500);
  });

  it("erases inside one piece only", () => {
    const eraser = new Eraser(route, 30);
    for (let x = 2500; x <= 2850; x += 20) eraser.add(at(x, 0));
    const result = eraseRoute(network, plan, eraser);
    expect(piecesOf(result.stops)).toHaveLength(2);
    near(lengthOf(result.stops), 1170);
    const all = new Eraser(route, 30);
    for (let x = 50; x <= 950; x += 20) all.add(at(x, 0));
    const rest = eraseRoute(network, plan, all).stops;
    expect(piecesOf(rest)).toHaveLength(1);
    near(lengthOf(rest), 700);
    const gap = [at(100, 0), { ...at(900, 0), via: true }, gapAt(2100, 0, true), at(2800, 0)];
    expect(removeStop(removeStop(gap, 3), 2).map(({ via }) => Boolean(via))).toEqual([false, false]);
  });

  it("walks out and back inside its piece", () => {
    const draft = [at(500, 0), at(500, 400)];
    const list = finishDraft({ ...plan, draft }, route, 60, "return");
    expect(piecesOf(list)).toHaveLength(2);
    near(lengthOf(list), 2300, 70);
    near(lengthOf(finishDraft({ ...plan, draft }, route, 60, "end")), 1500, 70);
  });
});

describe("findings of the review", () => {
  const near = (value: number, expected: number, margin = 60) => expect(Math.abs(value - expected), `${value} instead of ${expected}`).toBeLessThan(margin);
  const wipe = (network: ReturnType<typeof buildNetwork>, stops: RouteStop[], roundTrip: boolean, ...brush: [number, number][]) => {
    const eraser = new Eraser(planRoute(network, stops, roundTrip), 20);
    brush.forEach(([x, y]) => eraser.add(at(x, y)));
    const result = eraseRoute(network, { stops, roundTrip }, eraser);
    return { ...result, route: planRoute(network, result.stops, result.roundTrip), preview: eraser.preview() };
  };
  const square = source("S", [0, 0], [400, 0], [400, 400], [0, 400], [0, 0]);

  it("keeps a loop when its approach is erased", () => {
    // Out on the straight approach, round the loop and back on the approach.
    const network = buildNetwork([source("Z", [-1000, 0], [0, 0]), square], 15);
    const stops = [at(-1000, 0), at(400, 0), at(400, 400), at(0, 400), at(-1000, 0)];
    near(planRoute(network, stops, false).length, 3600);
    const result = wipe(network, stops, false, [-600, 0], [-450, 0]);
    near(result.route.length, 3600 - 2 * 190);
    expect(piecesOf(result.stops)).toHaveLength(3);
  });

  it("shows everything that disappears with a side trip", () => {
    const network = buildNetwork([A, source("X", [500, 0], [500, 600])], 15);
    const result = wipe(network, [at(0, 0), at(500, 500), at(1000, 0)], false, [500, 200], [500, 250]);
    near(result.route.length, 1000 + 2 * 180);
    expect(result.preview).toHaveLength(1);
    expect(Math.max(...result.preview[0].map(({ lat }) => lat))).toBeCloseTo(at(0, 500).lat, 4);
  });

  it("goes all the way round a closed track", () => {
    const network = buildNetwork([square], 15);
    const trace = new Trace(network, 60);
    for (const [x, y] of [[0, 0], [400, 0], [400, 400], [0, 400], [0, 0]]) trace.add(at(x, y), true);
    const sides = (stops: RouteStop[]) => {
      const route = planRoute(network, stops, false);
      near(route.length, 1600, 80);
      for (const [x, y] of [[200, 0], [400, 200], [200, 400], [0, 200]]) expect(route.legs.flat().some((point) => Math.hypot((point.lng - at(x, y).lng) / EAST, (point.lat - at(x, y).lat) / METRE) < 20), `${x},${y}`).toBe(true);
    };
    sides(trace.stops());
    sides(applySection(network, { stops: [], roundTrip: false, tolerance: 15 }, network.sections.reduce((a, b) => a.to - a.from > b.to - b.from ? a : b)));
  });

  it("suggests another way without cutting off the far end of a round trip", () => {
    const network = buildNetwork([source("D", [0, 0], [3000, 0]), source("U", [1000, 0], [1000, 400], [2000, 400], [2000, 0])], 30);
    // Out on the detour and back on the straight path, which is the other way as well.
    const stops = [at(500, 0), { ...at(1500, 400), via: true }, at(2500, 0)];
    const { suggestion } = wipe(network, stops, true, [1480, 400], [1520, 400]);
    near(planRoute(network, suggestion!, true).length, 4000);
  });

  it("suggests another way that still leads to a numbered stop next to the erased part", () => {
    // Up to the summit at 1500, on over the ridge, and a shortcut that leaves before the summit.
    const network = buildNetwork([source("D", [0, 0], [3000, 0]), source("U", [1000, 0], [1000, 400], [2000, 400], [2000, 0])], 30);
    for (const [summit, brush] of [[1500, [1600, 1900]], [1500, [1100, 1400]]] as const) {
      const { suggestion } = wipe(network, [at(0, 0), at(summit, 0), at(3000, 0)], false, [brush[0], 0], [brush[1], 0]);
      const route = planRoute(network, suggestion!, false);
      expect(route.legs.flat().some((point) => Math.hypot((point.lng - at(summit, 0).lng) / EAST, (point.lat - at(summit, 0).lat) / METRE) < 20)).toBe(true);
      expect(suggestion!.filter((stop) => !stop.via)).toHaveLength(3);
      near(route.length, 1000 + 1800 + 1000 + 2 * 500);
    }
    // A stop that only leads the way may be left out.
    const { suggestion } = wipe(network, [at(0, 0), { ...at(1500, 0), via: true }, at(3000, 0)], false, [1600, 0], [1900, 0]);
    near(planRoute(network, suggestion!, false).length, 3800);
  });

  it("keeps the way back of a round trip when the way out is erased", () => {
    const network = buildNetwork([source("D", [0, 0], [1000, 0]), source("U", [0, 0], [0, 400], [1000, 400], [1000, 0])], 15);
    const stops = [at(0, 0), at(1000, 0)];
    near(planRoute(network, stops, true).length, 2800);
    near(wipe(network, stops, true, [50, 0], [950, 0]).route.length, 1900, 80);
    near(wipe(network, stops, true, [300, 0], [700, 0]).route.length, 2360, 80);
    near(wipe(network, stops, true, [300, 400], [700, 400]).route.length, 2360, 80);
  });

  const network = buildNetwork([A, source("L", [1000, 0], [1000, 400], [2000, 400], [2000, 0])], 30);
  const gap = (x: number, y: number): RouteStop => ({ ...at(x, y), via: true, gap: true });
  const lengthOf = (stops: RouteStop[], roundTrip = false) => planRoute(network, stops, roundTrip).length;
  const draw = (plan: { stops: RouteStop[]; draft?: RouteStop[] }, ...corners: [number, number][]) =>
    applyStroke({ roundTrip: false, tolerance: 30, ...plan }, planRoute(network, plan.stops, false), corners.map(([x, y]) => at(x, y)), 60);

  it("keeps the gap when a detour starts right at it", () => {
    const result = draw({ stops: [at(0, 0), { ...at(700, 0), via: true }, gap(1000, 0), at(2800, 0)] }, [1000, 0], [1500, 400], [2000, 0]);
    expect(piecesOf(result.stops)).toHaveLength(2);
    near(lengthOf(result.stops), 700 + 1800 + 800);
  });

  it("connects both sides of a gap from junction to junction", () => {
    const stops: RouteStop[] = [at(100, 0), { ...at(1200, 0), via: true }, gap(1800, 0), at(2600, 0)];
    for (const corners of [[[1000, 0], [1500, 400], [2000, 0]], [[2000, 0], [1500, 400], [1000, 0]], [[1200, 0], [1000, 400], [2000, 400], [2000, 0]]] as [number, number][][]) {
      const result = draw({ stops }, ...corners);
      expect(piecesOf(result.stops)).toHaveLength(1);
      near(lengthOf(result.stops), corners.length === 3 ? 3300 : 3700, 90);
    }
  });

  it("turns a round trip with a gap behind its start", () => {
    const plan = { stops: [at(0, 0), { ...at(1000, 0), gap: true }, at(2000, 0)], roundTrip: true, tolerance: 30 };
    const turned = reverseStops(network, plan);
    near(lengthOf(turned.stops, turned.roundTrip), lengthOf(plan.stops, true));
  });

  it("does not use up or lose an open detour", () => {
    const stops = [at(100, 0), at(900, 0)];
    const draft = [at(500, 0), at(560, 0)];
    const far = draw({ stops, draft }, [1500, 400], [1900, 400]);
    expect(far.draft).toEqual(draft);
    expect(piecesOf(far.stops)).toHaveLength(2);
    const second = draw({ stops, draft: [at(700, 0), at(1000, 300)] }, [300, 0], [300, 200]);
    expect(second.draft![0]).toMatchObject(at(300, 0));
    expect(piecesOf(second.stops)).toHaveLength(2);
    expect(finishDraft({ stops: [], draft, roundTrip: false, tolerance: 30 }, undefined, 60, "return")).toHaveLength(2);
  });

  it("closes only gaps with a path across and goes on from the nearest end", () => {
    const apart = buildNetwork([A, source("F", [0, 3000], [1000, 3000])], 30);
    const stops: RouteStop[] = [at(0, 0), at(500, 0), { ...at(900, 0), gap: true }, at(1500, 0), { ...at(0, 3000), gap: true }, at(900, 3000)];
    expect(closeGaps(apart, stops).map(({ gap }) => Boolean(gap))).toEqual([false, false, false, false, true, false]);
    expect(nearestEnd(apart, stops, at(600, 0))).toBe(stops[1]);
    expect(nearestEnd(apart, stops, at(1700, 0))).toBe(stops[3]);
    expect(nearestEnd(apart, stops, at(1000, 3000))).toBe(stops[5]);
  });

  it("names a stretch without a track even when it is short", () => {
    const apart = buildNetwork([source("P", [0, 0], [1000, 0]), source("Q", [1040, 0], [2000, 0])], 10);
    const sections = routeSections(planRoute(apart, [at(0, 0), at(1000, 0), at(1040, 0), at(2000, 0)], false), true);
    expect(sections.map(({ source }) => source)).toEqual(["P", undefined, "Q"]);
    const file = reportsGpx("x", planRoute(apart, [at(0, 0), at(900, 0)], false), (url) => ({ url, title: "T", grades: {}, geodataCount: 1, text: "a\uFFFEb\uD800c" }), []);
    expect(file).toContain("<hikr:text>abc</hikr:text>");
  });

  it("stays fast with many tracks and a long route", () => {
    const many = Array.from({ length: 60 }, (_, row) => ({ id: `${row}`, tracks: [{ points: Array.from({ length: 700 }, (_, index) => at(index * 15, row * 150 + Math.sin(index / 9) * 20)) }] }));
    const large = buildNetwork(many, 30);
    const trace = new Trace(large, 8);
    trace.add(at(0, 0));
    let start = performance.now();
    for (let step = 1; step <= 100; step++) trace.add(at(step * 5, 75));
    const pencil = (performance.now() - start) / 100;
    const eraser = new Eraser(planRoute(large, Array.from({ length: 5 }, (_, row) => at(row % 2 ? 10000 : 0, 0)), false), 4);
    start = performance.now();
    for (let step = 1; step <= 100; step++) eraser.add(at(5000 + step, 0));
    expect(pencil).toBeLessThan(8);
    expect((performance.now() - start) / 100).toBeLessThan(4);
  });
});

describe("parseReportText", () => {
  it("keeps the line breaks of the description and drops markup", () => {
    const html = `<div>Menü</div><div id="main_text">Start in <b>Dalpe</b>\n bei&nbsp;Regen.<br>\n<br>\n<br>\n<strong>2. Tag:</strong><br>\nWeiter.<script>x()</script><p>Ende</p></div>`;
    expect(parseReportText(parseHtml(html, "https://www.hikr.org/tour/post1.html"))).toBe("Start in Dalpe bei Regen.\n\n2. Tag:\nWeiter.\nEnde");
    expect(parseReportText(parseHtml("<p>x</p>", "https://www.hikr.org/tour/post1.html"))).toBe("");
  });
});
