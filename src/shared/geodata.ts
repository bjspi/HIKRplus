import { collapseSpaces } from "./html";
import type { Coordinates } from "./types";

export interface TrackPoint extends Coordinates {
  ele?: number;
}

export interface Track {
  name?: string;
  points: TrackPoint[];
}

function toPoint(lat: number, lng: number, ele: number): TrackPoint | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return Number.isFinite(ele) ? { lat, lng, ele } : { lat, lng };
}

function elements(root: Document | Element, name: string): Element[] {
  return [...root.getElementsByTagNameNS("*", name)];
}

function childText(element: Element | null | undefined, name: string): string | undefined {
  const child = element && [...element.children].find((entry) => entry.localName === name);
  return child?.textContent?.trim() || undefined;
}

function number(value: string | null | undefined): number {
  return value ? Number(value) : Number.NaN;
}

function gpxLine(source: Element, pointTag: string, name: string | undefined): Track {
  const points = elements(source, pointTag)
    .map((point) => toPoint(number(point.getAttribute("lat")), number(point.getAttribute("lon")), number(childText(point, "ele"))));
  return { name, points: points.filter((point) => point !== undefined) };
}

function kmlLine(source: Element, tuples: string[][]): Track {
  const points = tuples.map(([lng, lat, ele]) => toPoint(number(lat), number(lng), number(ele)));
  return { name: childText(source.closest("Placemark"), "name"), points: points.filter((point) => point !== undefined) };
}

/** Read every line of a GPX or KML file. Single waypoints are ignored. */
export function parseGeodata(text: string): Track[] {
  const doc = new DOMParser().parseFromString(text.trim(), "application/xml");
  // Each segment is its own line, so pauses in a recording are not bridged.
  const tracks = elements(doc, "trk").flatMap((trk) =>
    elements(trk, "trkseg").map((segment) => gpxLine(segment, "trkpt", childText(trk, "name"))));
  // Files with both usually repeat the recorded track as a simplified route.
  const routes = tracks.length ? [] : elements(doc, "rte").map((rte) => gpxLine(rte, "rtept", childText(rte, "name")));
  const lines = elements(doc, "LineString").map((line) =>
    kmlLine(line, collapseSpaces(childText(line, "coordinates") ?? "").split(" ").map((tuple) => tuple.split(","))));
  const timed = elements(doc, "Track").map((track) =>
    kmlLine(track, elements(track, "coord").map((coord) => collapseSpaces(coord.textContent ?? "").split(" "))));
  const result = [...tracks, ...routes, ...lines, ...timed].filter((track) => track.points.length > 1);
  if (!result.length && doc.getElementsByTagName("parsererror").length) throw new Error("Invalid GPX or KML file");
  return result;
}

const EARTH_RADIUS_KM = 6371;

export function trackLengthKm({ points }: Track): number {
  const rad = Math.PI / 180;
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2
      + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
    length += 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
  }
  return length;
}
