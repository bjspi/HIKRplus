import { DIFFICULTY_FIELDS, normalizeDifficultyGrade, type TourDifficulties } from "../shared/difficulty";
import type { Track, TrackPoint } from "../shared/geodata";
import type { Coordinates, GeodataLink } from "../shared/types";
import { isTourUrl, poiUrl } from "../shared/url";
import type { GradeFilter, PoiReport } from "./poi-reports";
import type { BuilderPlace } from "./route-collection";

const FORMAT = "hikr-route-builder";
const VERSION = 1;

export interface SharedReport extends PoiReport {
  color: string;
  shown: boolean;
  removed: boolean;
  /** URLs of the places whose lists contain this report. */
  places: string[];
  links: GeodataLink[];
  tracks: Track[];
}

/** Everything needed to rebuild the view elsewhere. Settings and API keys are not part of it. */
export interface SharedBuilder {
  places: (BuilderPlace & { coordinates?: Coordinates })[];
  reports: SharedReport[];
  filter: GradeFilter;
  layer?: string;
  opacity: number;
}

export class BuilderFileError extends Error {
  constructor(readonly reason: "invalid" | "newer") {
    super(`Route builder file: ${reason}`);
  }
}

const round = (value: number) => Number(value.toFixed(6));

export function serializeBuilder(builder: SharedBuilder): string {
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    places: builder.places.map(({ url, name, coordinates }) => ({ url, name, coordinates })),
    filter: builder.filter,
    map: { layer: builder.layer, opacity: builder.opacity },
    reports: builder.reports.map(({ url, title, date, author, grades, geodataCount, color, shown, removed, places, links, tracks }) => ({
      url, title, date, author, grades, geodataCount, color, shown, removed, places, links,
      // Plain number lists keep the file several times smaller than the original GPX.
      tracks: tracks.map(({ name, points }) => ({
        name, points: points.map(({ lat, lng, ele }) => ele === undefined ? [round(lat), round(lng)] : [round(lat), round(lng), Math.round(ele * 10) / 10])
      }))
    }))
  });
}

// The file may come from anyone, so nothing in it is used unchecked.
type Json = Record<string, unknown>;

function object(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function string(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function coordinates(lat: unknown, lng: unknown): Coordinates | undefined {
  const [y, x] = [finite(lat), finite(lng)];
  return y === undefined || x === undefined || Math.abs(y) > 90 || Math.abs(x) > 180 ? undefined : { lat: y, lng: x };
}

function readPlaceUrl(value: unknown): string | undefined {
  try {
    const url = new URL(string(value) ?? "");
    return url.origin === "https://www.hikr.org" ? poiUrl(url.href) : undefined;
  } catch {
    return undefined;
  }
}

function readLink(value: unknown): GeodataLink[] {
  const { url, format, label } = object(value);
  const formats: GeodataLink["format"][] = ["gpx", "kml", "kmz"];
  if (!/^https:\/\/(?:\w+\.)?hikr\.org\//.test(string(url) ?? "")) return [];
  return [{ url: url as string, format: formats.find((entry) => entry === format) ?? "unknown", label: string(label) ?? "" }];
}

function readTrack(value: unknown): Track[] {
  const { name, points } = object(value);
  const valid = array(points).flatMap((entry): TrackPoint[] => {
    const [lat, lng, ele] = array(entry);
    const point = coordinates(lat, lng);
    if (!point) return [];
    const elevation = finite(ele);
    return [elevation === undefined ? point : { ...point, ele: elevation }];
  });
  return valid.length > 1 ? [{ name: string(name), points: valid }] : [];
}

function readReport(value: unknown, places: Set<string>): SharedReport[] {
  const report = object(value);
  const url = string(report.url) ?? "";
  const owners = array(report.places).map(readPlaceUrl).filter((entry) => entry !== undefined).filter((entry) => places.has(entry));
  if (!isTourUrl(url) || !owners.length) return [];
  const source = object(report.grades);
  const grades: TourDifficulties = {};
  for (const field of DIFFICULTY_FIELDS) {
    const grade = normalizeDifficultyGrade(field, string(source[field]));
    if (grade) grades[field] = grade;
  }
  return [{
    url, grades,
    title: string(report.title) ?? url,
    date: string(report.date),
    author: string(report.author),
    geodataCount: finite(report.geodataCount) ?? 0,
    color: /^#[0-9a-f]{6}$/i.test(string(report.color) ?? "") ? report.color as string : "#0057ff",
    shown: report.shown !== false,
    removed: report.removed === true,
    places: owners,
    links: array(report.links).flatMap(readLink),
    tracks: array(report.tracks).flatMap(readTrack)
  }];
}

function readFilter(value: unknown): GradeFilter {
  const source = object(value);
  const filter: GradeFilter = {};
  for (const field of DIFFICULTY_FIELDS) {
    if (source[field] === false) filter[field] = false;
    else if (source[field]) {
      const { min, max } = object(source[field]);
      filter[field] = { min: finite(min), max: finite(max) };
    }
  }
  return filter;
}

export function parseBuilderFile(text: string): SharedBuilder {
  let file: Json;
  try {
    file = object(JSON.parse(text));
  } catch {
    throw new BuilderFileError("invalid");
  }
  if (file.format !== FORMAT) throw new BuilderFileError("invalid");
  if ((finite(file.version) ?? 0) > VERSION) throw new BuilderFileError("newer");
  const places = new Map<string, SharedBuilder["places"][number]>();
  for (const entry of array(file.places).map(object)) {
    const url = readPlaceUrl(entry.url);
    const position = object(entry.coordinates);
    if (url) places.set(url, { url, name: string(entry.name) ?? url, coordinates: coordinates(position.lat, position.lng) });
  }
  if (!places.size) throw new BuilderFileError("invalid");
  const known = new Set(places.keys());
  const reports = new Map(array(file.reports).flatMap((entry) => readReport(entry, known)).map((report) => [report.url, report]));
  const { layer, opacity } = object(file.map);
  return { places: [...places.values()], reports: [...reports.values()], filter: readFilter(file.filter), layer: string(layer), opacity: finite(opacity) ?? 100 };
}
