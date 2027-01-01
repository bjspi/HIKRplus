import { CFB } from "xlsx";
import { describe, expect, it } from "vitest";
import { decodeGeodata } from "../background/geodata";
import { matchesGrades, parsePoiReports, type PoiReport } from "../content/poi-reports";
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
});
