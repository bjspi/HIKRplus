import { describe, expect, it } from "vitest";
import { insertStop, routeGpx } from "../content/route-plan";
import { parseGeodata, type TrackPoint } from "../shared/geodata";
import { parseHtml, parseReportText } from "../shared/parser";
import { buildNetwork, mergeParts, nearestPosition, planRoute, sectionAt } from "../shared/track-network";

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

describe("route plan", () => {
  it("inserts a stop where the detour is smallest", () => {
    const [a, b, c] = [at(0, 0), at(1000, 0), at(1000, 1000)];
    const between = at(500, 50);
    expect(insertStop([a, b, c], between, false)).toEqual([a, between, b, c]);
    const back = at(480, 520);
    expect(insertStop([a, b, c], back, true)).toEqual([a, b, c, back]);
    expect(insertStop([a], b, false)).toEqual([a, b]);
  });

  it("writes one continuous GPX track that can be read again", () => {
    const route = planRoute(buildNetwork([A, B], 30), [at(200, 0), at(1000, 700)], false);
    const gpx = routeGpx("Stock & Stein", route, [{ title: "<Tour>", url: "https://www.hikr.org/tour/post1.html" }]);
    expect(gpx).toContain("<text>&lt;Tour&gt;</text>");
    const tracks = parseGeodata(gpx);
    expect(tracks).toHaveLength(1);
    expect(tracks[0].name).toBe("Stock & Stein");
    expect(tracks[0].points.at(-1)!.lat).toBeCloseTo(at(0, 700).lat, 3);
  });
});

describe("parseReportText", () => {
  it("keeps the line breaks of the description and drops markup", () => {
    const html = `<div>Menü</div><div id="main_text">Start in <b>Dalpe</b>\n bei&nbsp;Regen.<br>\n<br>\n<br>\n<strong>2. Tag:</strong><br>\nWeiter.<script>x()</script><p>Ende</p></div>`;
    expect(parseReportText(parseHtml(html, "https://www.hikr.org/tour/post1.html"))).toBe("Start in Dalpe bei Regen.\n\n2. Tag:\nWeiter.\nEnde");
    expect(parseReportText(parseHtml("<p>x</p>", "https://www.hikr.org/tour/post1.html"))).toBe("");
  });
});
