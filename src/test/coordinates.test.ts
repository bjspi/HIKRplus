import { describe, expect, it } from "vitest";
import { linkCoordinates } from "../content/features/coordinate-links";
import { clusterCoordinates, findCoordinates, parseCoordinateField, parseCoordinates } from "../shared/coordinates";

describe("coordinates", () => {
  it("parses decimal degree coordinate pairs", () => {
    expect(parseCoordinates("47.654619,10.364131")).toEqual({ lat: 47.654619, lng: 10.364131 });
  });

  it("parses DMS coordinates", () => {
    expect(parseCoordinates('47°39\'16" N, 10°21\'50" E')).toEqual({ lat: 47.654444, lng: 10.363889 });
  });

  it("clusters nearby coordinates into stable cells", () => {
    const a = clusterCoordinates({ lat: 48.897, lng: 9.19 }, 1000);
    const b = clusterCoordinates({ lat: 48.898, lng: 9.191 }, 1000);
    expect(a).toBe(b);
  });

  it("keeps the sign of western longitudes written with E", () => {
    const expected = { lat: 17.107222, lng: -26.754444 };
    expect(parseCoordinates("17°6'26'' N, -26°45'16'' E")).toEqual(expected);
    expect(findCoordinates("17°6'26'' N, -26°45'16'' E")[0]?.coordinates).toEqual(expected);
  });

  it.each(["624874 / 247632", "2'624'874 / 1'247'632"])("converts Swiss coordinates %s", (text) => {
    const [match] = findCoordinates(text);
    expect(match!.coordinates.lat).toBeCloseTo(47.37917, 3);
    expect(match!.coordinates.lng).toBeCloseTo(7.76806, 3);
  });

  it("reads form fields without guessing at unfinished input", () => {
    expect(parseCoordinateField("47.5, 8.3")).toEqual({ lat: 47.5, lng: 8.3 });
    expect(parseCoordinateField("47,5; 8,3")).toEqual({ lat: 47.5, lng: 8.3 });
    expect(parseCoordinateField("N 47.5 E 8.3")).toEqual({ lat: 47.5, lng: 8.3 });
    expect(parseCoordinateField("17.1 N, 26.7 W")).toEqual({ lat: 17.1, lng: -26.7 });
    expect(parseCoordinateField("47,")).toBeUndefined();
    expect(parseCoordinateField("Zürich")).toBeUndefined();
  });

  it("ignores ordinary numbers and dates", () => {
    expect(findCoordinates("12.05.2026, 1250 / 929 m, 4.5 / 12.3 km, 100000 / 200000")).toEqual([]);
  });

  it("links each coordinate once and leaves existing links alone", () => {
    document.body.innerHTML = `<table><tr><td>47°22'45'' N, 7°46'5'' E</td></tr><tr><td>624874 / 247632</td></tr></table>
      <p>Start 47.3791, 7.7680 und Ziel 47.3801, 7.7690.</p><a href="#">47.3791, 7.7680</a>`;
    const before = document.body.textContent;
    expect(linkCoordinates(document.body)).toBe(4);
    expect(linkCoordinates(document.body)).toBe(0);
    const links = [...document.querySelectorAll<HTMLAnchorElement>(".hikr-ext-coordinate-link")];
    expect(links[0]!.href).toBe("https://www.google.com/maps/search/?api=1&query=47.379167,7.768056");
    expect(links.every((link) => link.target === "_blank")).toBe(true);
    expect(document.body.textContent).toBe(before);
  });
});
