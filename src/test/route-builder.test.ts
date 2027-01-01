import { CFB } from "xlsx";
import { describe, expect, it, vi } from "vitest";
import { decodeGeodata } from "../background/geodata";
import { matchesGrades, parsePoiReports, type PoiReport } from "../content/poi-reports";
import { parseBuilderFile, serializeBuilder, type SharedBuilder } from "../content/route-builder-file";
import { filterHtml, readFilter } from "../content/route-builder-view";
import { clearCollection, readCollection, saveCollection } from "../content/route-collection";
import { parseGeodata, trackLengthKm } from "../shared/geodata";
import { parseGeodataLinks, parseHtml } from "../shared/parser";
import { poiUrl } from "../shared/url";

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://earth.google.com/kml/2.0"><Folder><Placemark><name>Süd</name>
<Point><coordinates>8.8,46.9</coordinates></Point></Placemark>
<Placemark><name>Direttissima</name><LineString><coordinates>
8.80,46.90,1203 8.81,46.91,1300
</coordinates></LineString></Placemark></Folder></kml>`;

describe("geodata", () => {
  it("keeps GPX segments apart, reads elevations and ignores a duplicate route", () => {
    const tracks = parseGeodata(`\uFEFF<?xml version="1.0"?><gpx xmlns="http://www.topografix.com/GPX/1/1">
      <wpt lat="46" lon="8"/><rte><rtept lat="46" lon="8"/><rtept lat="47" lon="8"/></rte>
      <trk><name>Runde</name>
        <trkseg><trkpt lat="46" lon="8"><ele>1200.5</ele></trkpt><trkpt lat="47" lon="8"/></trkseg>
        <trkseg><trkpt lat="46.5" lon="8"/><trkpt lat="46.6" lon="8"/><trkpt lat="x" lon="8"/></trkseg>
      </trk></gpx>`);
    expect(tracks.map(({ name, points }) => [name, points.length])).toEqual([["Runde", 2], ["Runde", 2]]);
    expect(tracks[0].points).toEqual([{ lat: 46, lng: 8, ele: 1200.5 }, { lat: 47, lng: 8 }]);
    expect(trackLengthKm(tracks[0])).toBeCloseTo(111.2, 1);
  });

  it("reads planned routes, KML lines and recorded KML tracks", () => {
    expect(parseGeodata(`<gpx><rte><rtept lat="46" lon="8"/><rtept lat="47" lon="8"/></rte></gpx>`)).toHaveLength(1);
    expect(parseGeodata(KML)).toEqual([{
      name: "Direttissima", points: [{ lat: 46.9, lng: 8.8, ele: 1203 }, { lat: 46.91, lng: 8.81, ele: 1300 }]
    }]);
    const recorded = parseGeodata(`<kml xmlns:gx="http://www.google.com/kml/ext/2.2"><gx:Track>
      <gx:coord>8.8 46.9 1203</gx:coord><gx:coord>8.9 46.9 1210</gx:coord></gx:Track></kml>`);
    expect(recorded[0].points[1]).toEqual({ lat: 46.9, lng: 8.9, ele: 1210 });
  });

  it("rejects broken files but accepts files without a line", () => {
    expect(() => parseGeodata("<gpx><trk>")).toThrow();
    expect(parseGeodata(`<gpx><wpt lat="46" lon="8"/></gpx>`)).toEqual([]);
  });

  it("unpacks KMZ archives and rejects error pages", () => {
    const archive = CFB.utils.cfb_new();
    CFB.utils.cfb_add(archive, "/doc.kml", new TextEncoder().encode(KML));
    const kmz = new Uint8Array(CFB.write(archive, { type: "array", fileType: "zip", compression: true }) as ArrayLike<number>);
    expect([kmz[0], kmz[1]]).toEqual([0x50, 0x4b]);
    expect(decodeGeodata(kmz)).toBe(KML);
    expect(() => decodeGeodata(new TextEncoder().encode("<html>Blocked</html>"))).toThrow();
  });

  it("honours the declared encoding", () => {
    const bytes = Uint8Array.from('<?xml version="1.0" encoding="ISO-8859-1"?><gpx><name>S\u00fcd</name></gpx>', (char) => char.charCodeAt(0));
    expect(decodeGeodata(bytes)).toContain("Süd");
  });
});

describe("reports through a place", () => {
  it("finds the place for its page and subpages only", () => {
    const place = "https://www.hikr.org/dir/M%C3%BCrlenloch_10494";
    expect(poiUrl(`${place}/`)).toBe(place);
    expect(poiUrl(`${place}/tour/?skip=50`)).toBe(place);
    for (const path of ["dir/", "dir/tag/", "tour/post1.html", ""]) expect(poiUrl(`https://www.hikr.org/${path}`)).toBeUndefined();
  });

  it("reads grades, date, author and track count from the list", () => {
    const doc = parseHtml(`<div class="content-list"><table class="content-list-intern_table"><tr><td>Schwyz</td>
      <td><span title="Wandern Schwierigkeit"> T6-</span><span title="Klettern Schwierigkeit"> II</span></td><td><div> 17 Jun 17 </div></td></tr></table>
      <a href="/tour/post1.html"><img></a><strong><a href="/tour/post1.html">
      Druesberg</a></strong></div>
      <div style="clear:both">Publiziert von <a href="/user/Alpinist/"> Alpinist</a> (Fotos:73 | Geodaten:1)</div>
      <div class="menu_right"><div class="content-list"><a href="/tour/post2.html">Other</a></div></div>`, "https://www.hikr.org/dir/A_1/tour/");
    expect(parsePoiReports(doc, "https://www.hikr.org/dir/A_1/tour/")).toEqual([{
      url: "https://www.hikr.org/tour/post1.html", title: "Druesberg", date: "17 Jun 17", author: "Alpinist",
      grades: { hikingGrade: "T6-", climbingGrade: "II" }, geodataCount: 1
    }]);
  });

  it("filters by grade range and discipline and keeps ungraded reports", () => {
    const report = (grades: PoiReport["grades"]): PoiReport => ({ url: "", title: "", grades, geodataCount: 1 });
    const easy = { hikingGrade: { min: 100, max: 500 } };
    expect(matchesGrades(report({ hikingGrade: "T5" }), easy)).toBe(true);
    expect(matchesGrades(report({ hikingGrade: "T5+" }), easy)).toBe(false);
    expect(matchesGrades(report({}), easy)).toBe(true);
    expect(matchesGrades(report({ hikingGrade: "T3", skiGrade: "WS" }), { skiGrade: false })).toBe(false);
  });

  it("finds tracks below the report and skips the KML copy in the row menu", () => {
    const doc = parseHtml(`<table class="fiche_rando"><tr><td>Region:</td><td>Schweiz</td></tr></table>
      <table id="geo_table"><tr><td><a href="https://f.hikr.org/files/gps1.gpx">1.gpx</a></td>
      <td><ul class="mr"><li class="mr"><ul class="mr_in"><li class="mr_in"><a href="https://f.hikr.org/files/gps1.kml">KML</a></li></ul></li></ul></td></tr></table>`, "https://www.hikr.org/tour/post1.html");
    expect(parseGeodataLinks(doc, "https://www.hikr.org/tour/post1.html").map(({ url, format }) => [url, format]))
      .toEqual([["https://f.hikr.org/files/gps1.gpx", "gpx"]]);
  });

  it("keeps an open grade limit open when harder reports are added", () => {
    const report = (hikingGrade: string): PoiReport => ({ url: hikingGrade, title: "", grades: { hikingGrade }, geodataCount: 1 });
    const box = document.createElement("div");
    box.innerHTML = filterHtml([report("T3"), report("T4"), report("T5")], {});
    const [min] = box.querySelectorAll("select");
    min.selectedIndex = 1;
    const filter = readFilter(box);
    expect(filter).toEqual({ hikingGrade: { min: 400 } });
    expect(matchesGrades(report("T6"), filter)).toBe(true);
    expect(matchesGrades(report("T3"), filter)).toBe(false);
    // The limit survives a new set of reports that lacks this exact grade.
    box.innerHTML = filterHtml([report("T2"), report("T6")], filter);
    expect([...box.querySelectorAll("select")].map((select) => select.selectedOptions[0].text)).toEqual(["T4", "T6"]);
    expect(readFilter(box)).toEqual(filter);
  });

  it("remembers a collection and survives damaged storage", () => {
    // Recent Node versions shadow jsdom's localStorage with an unusable global.
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key)
    });
    const collection = { places: [{ url: "https://www.hikr.org/dir/A_1", name: "A" }], filter: { skiGrade: false as const }, removed: ["r"], hidden: [], loaded: ["l"], route: { stops: [{ lat: 46.9, lng: 8.8 }], roundTrip: true, tolerance: 45 } };
    expect(saveCollection(collection)).toBe(true);
    expect(readCollection()).toEqual(collection);
    clearCollection();
    expect(readCollection().places).toEqual([]);
    localStorage.setItem("hikr.ext.routeBuilder.collection", "{broken");
    expect(readCollection().places).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe("report pages", () => {
  it("finds the track although another link is broken", () => {
    const doc = parseHtml('<a href="https://">kaputt</a><table id="geo_table"><tr><td><a href="https://f.hikr.org/files/gps1.gpx">1.gpx</a></td></tr></table>', "https://www.hikr.org/tour/post1.html");
    expect(parseGeodataLinks(doc, "https://www.hikr.org/tour/post1.html").map((link) => link.url)).toEqual(["https://f.hikr.org/files/gps1.gpx"]);
  });
});

describe("route builder file", () => {
  const place = "https://www.hikr.org/dir/M%C3%BCrlenloch_10494";
  const builder: SharedBuilder = {
    places: [{ url: place, name: "Mürlenloch", coordinates: { lat: 46.97, lng: 8.78 } }],
    filter: { hikingGrade: { min: 400 }, skiGrade: false },
    layer: "swisstopo", opacity: 40,
    route: { stops: [{ lat: 46.12, lng: 8.5 }, { lat: 46.15, lng: 8.55, via: true, gap: true }, { lat: 46.2, lng: 8.6 }], roundTrip: true, tolerance: 45 },
    reports: [{
      url: "https://www.hikr.org/tour/post1.html", title: "Runde", date: "18 Jul 25", author: "x", grades: { hikingGrade: "T6-" }, geodataCount: 1,
      color: "#e6003c", shown: false, removed: true, places: [place],
      links: [{ url: "https://f.hikr.org/files/gps1.gpx", format: "gpx", label: "1.gpx" }],
      tracks: [{ name: "A", points: [{ lat: 46.1234567, lng: 8.5, ele: 1200.04 }, { lat: 46.2, lng: 8.6 }] }],
      text: "Start um 7 Uhr.\n\nSteil & schön."
    }]
  };

  it("restores the exported view and writes nothing beyond it", () => {
    const withSecret = { ...builder, apiKeys: { mapy: "SECRET" } } as SharedBuilder;
    const text = serializeBuilder(withSecret);
    expect(text).not.toContain("SECRET");
    const expected = structuredClone(builder);
    expected.reports[0].tracks[0].points[0] = { lat: 46.123457, lng: 8.5, ele: 1200 };
    expect(parseBuilderFile(text)).toEqual(expected);
  });

  it("notes which report each stretch of the route comes from", () => {
    const [a, b, c] = [{ lat: 46, lng: 8 }, { lat: 46.1, lng: 8 }, { lat: 46.2, lng: 8 }];
    const url = builder.reports[0].url;
    const file = JSON.parse(serializeBuilder(builder, {
      length: 300, ascent: 0, descent: 0, coarseLength: 0, legs: [],
      parts: [{ source: url, sources: [url, "https://www.hikr.org/tour/post2.html"], points: [a, b], length: 150 }, { sources: [], points: [b, c], length: 150 }]
    }));
    expect(file.route.parts).toMatchObject([{ reports: [url, "https://www.hikr.org/tour/post2.html"], fromMetres: 0, toMetres: 150 }, { reports: [], fromMetres: 150, toMetres: 300 }]);
    expect(file.reports[0].text).toContain("Steil & schön.");
  });

  it("opens files written before routes existed", () => {
    const file = JSON.parse(serializeBuilder(builder));
    delete file.route;
    expect(parseBuilderFile(JSON.stringify(file)).route).toEqual({ stops: [], roundTrip: false, tolerance: 30 });
  });

  it("drops foreign addresses and invalid values", () => {
    const file = JSON.parse(serializeBuilder(builder));
    file.places.push({ url: "https://evil.example/dir/A_1", name: "evil" }, { url: "javascript:alert(1)", name: "evil" });
    file.reports[0].links.push({ url: "https://evil.example/hikr.org/a.gpx", format: "gpx" }, { url: "javascript:alert(1)", format: "gpx" });
    file.route = { stops: [{ lat: "x", lng: 8 }, { lat: 46, lng: 8 }], roundTrip: "yes", tolerance: 1e9 };
    file.reports[0].color = "red;background:url(https://evil.example)";
    file.reports[0].grades.climbingGrade = "<img>";
    file.reports[0].tracks[0].points.push(["x", 8], [91, 8], null);
    file.reports.push({ ...file.reports[0], url: "https://evil.example/tour/post1.html" });
    const result = parseBuilderFile(JSON.stringify(file));
    expect(JSON.stringify(result)).not.toMatch(/evil|javascript|<img/);
    expect(result.reports[0].tracks[0].points).toHaveLength(2);
    expect(result.route).toEqual({ stops: [{ lat: 46, lng: 8 }], roundTrip: false, tolerance: 80 });
  });

  it("keeps every place of a report and rejects files of absurd size", () => {
    const file = JSON.parse(serializeBuilder(builder));
    const other = "https://www.hikr.org/dir/B_2";
    file.places.push({ url: other, name: "B" });
    file.reports.push({ ...file.reports[0], places: [other] });
    expect(parseBuilderFile(JSON.stringify(file)).reports.map((report) => report.places)).toEqual([[place, other]]);
    file.reports[0].tracks = file.reports[1].tracks = [{ points: Array.from({ length: 20 }, (_, i) => [0, i % 2 ? 90 : -90]) }];
    expect(() => parseBuilderFile(JSON.stringify(file))).toThrow(/invalid/);
  });

  it("rejects other files and newer versions", () => {
    for (const text of ["", "[]", "{}", '{"format":"hikr-route-builder","version":1,"places":[]}']) expect(() => parseBuilderFile(text)).toThrow(/invalid/);
    expect(() => parseBuilderFile('{"format":"hikr-route-builder","version":2}')).toThrow(/newer/);
  });
});
