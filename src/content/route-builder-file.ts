import { DIFFICULTY_FIELDS, normalizeDifficultyGrade, type TourDifficulties } from "../shared/difficulty";
import { trackLengthKm, type Track, type TrackPoint } from "../shared/geodata";
import type { Coordinates, GeodataLink } from "../shared/types";
import { isTourUrl, poiUrl } from "../shared/url";
import type { GradeFilter, PoiReport } from "./poi-reports";
import type { PlannedRoute } from "../shared/track-network";
import type { BuilderPlace } from "./route-collection";
import { EMPTY_PLAN, MAX_TOLERANCE, MIN_TOLERANCE, type RoutePlan, type RouteStop } from "./route-plan";

const FORMAT = "hikr-route-builder";
const VERSION = 1;
// Far beyond any real collection. A crafted file could otherwise freeze the page.
const MAX_POINTS = 5_000_000;
const MAX_LENGTH_KM = 50_000;
const MAX_STOPS = 2000;

export interface SharedReport extends PoiReport {
  color: string;
  shown: boolean;
  removed: boolean;
  /** URLs of the places whose lists contain this report. */
  places: string[];
  links: GeodataLink[];
  tracks: Track[];
  /** The author's full description. */
  text?: string;
}

/** Everything needed to rebuild the view elsewhere. Settings and API keys are not part of it. */
export interface SharedBuilder {
  places: (BuilderPlace & { coordinates?: Coordinates })[];
  reports: SharedReport[];
  filter: GradeFilter;
  layer?: string;
  opacity: number;
  route: RoutePlan;
}

export class BuilderFileError extends Error {
  constructor(readonly reason: "invalid" | "newer") {
    super(`Route builder file: ${reason}`);
  }
}

const round = (value: number) => Number(value.toFixed(6));

// Plain number lists keep the file several times smaller than the original GPX.
const compact = (points: TrackPoint[]) => points.map(({ lat, lng, ele }) => ele === undefined ? [round(lat), round(lng)] : [round(lat), round(lng), Math.round(ele * 10) / 10]);

/** Which reports describe each stretch of the route, so that their texts can be matched to it. The
 *  first one provides the line, no report means a straight connection, and a gap an interruption before it.
 *  Only meant for reading: an import works the route out again from the stops. */
function routeParts(route: PlannedRoute | undefined) {
  let start = 0;
  return (route?.parts ?? []).map(({ sources, points, length, gap }) => {
    const from = start;
    start += length;
    return { reports: sources, fromMetres: Math.round(from), toMetres: Math.round(start), gap, points: compact(points) };
  });
}

export function serializeBuilder(builder: SharedBuilder, route?: PlannedRoute): string {
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    places: builder.places.map(({ url, name, coordinates }) => ({ url, name, coordinates })),
    filter: builder.filter,
    map: { layer: builder.layer, opacity: builder.opacity },
    route: { ...builder.route, draft: undefined, suggestion: undefined, parts: routeParts(route) },
    reports: builder.reports.map(({ url, title, date, author, grades, geodataCount, color, shown, removed, places, links, tracks, text }) => ({
      url, title, date, author, grades, geodataCount, color, shown, removed, places, links, text,
      tracks: tracks.map(({ name, points }) => ({ name, points: compact(points) }))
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

function address(value: unknown): URL | undefined {
  try {
    return new URL(string(value) ?? "");
  } catch {
    return undefined;
  }
}

function readPlaceUrl(value: unknown): string | undefined {
  const url = address(value);
  return url?.origin === "https://www.hikr.org" ? poiUrl(url.href) : undefined;
}

function readLink(value: unknown): GeodataLink[] {
  const { url, format, label } = object(value);
  const formats: GeodataLink["format"][] = ["gpx", "kml", "kmz"];
  const target = address(url);
  if (target?.protocol !== "https:" || !target.hostname.endsWith(".hikr.org")) return [];
  return [{ url: target.href, format: formats.find((entry) => entry === format) ?? "unknown", label: string(label) ?? "" }];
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
    tracks: array(report.tracks).flatMap(readTrack),
    text: string(report.text)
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

function readStops(value: unknown): RouteStop[] {
  return array(value).slice(0, MAX_STOPS).map(object).flatMap(({ lat, lng, via, gap }, index) => {
    const place = coordinates(lat, lng);
    return place ? [{ ...place, ...(via === true ? { via } : {}), ...(gap === true && index ? { gap } : {}) }] : [];
  });
}

/** A plan from a file or the storage of the browser. */
export function readPlan(value: unknown): RoutePlan {
  const { stops, roundTrip, tolerance, draft, suggestion } = object(value);
  const [open, closed] = [readStops(draft), readStops(suggestion)];
  return {
    stops: readStops(stops),
    roundTrip: roundTrip === true,
    tolerance: Math.min(MAX_TOLERANCE, Math.max(MIN_TOLERANCE, finite(tolerance) ?? EMPTY_PLAN.tolerance)),
    ...(open.length > 1 ? { draft: open } : {}),
    ...(closed.length > 1 ? { suggestion: closed } : {})
  };
}

export interface WorkState {
  /** The places the map was showing. With other places the view no longer fits. */
  places: string;
  view?: Coordinates & { zoom: number };
  isBuilding: boolean;
  /** Earlier plans, which only fit the route they were made from. */
  history: RoutePlan[];
  route: string;
}

export function readWork(value: unknown): WorkState {
  const { places, view, isBuilding, history, route } = object(value);
  const { lat, lng, zoom } = object(view);
  const [center, level] = [coordinates(lat, lng), finite(zoom)];
  return {
    places: string(places) ?? "", isBuilding: isBuilding === true, route: string(route) ?? "",
    history: array(history).map(readPlan),
    ...(center && level !== undefined ? { view: { ...center, zoom: Math.min(22, Math.max(0, level)) } } : {})
  };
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
  const reports = new Map<string, SharedReport>();
  for (const report of array(file.reports).flatMap((entry) => readReport(entry, known))) {
    // Reports without a track are listed once per place.
    const earlier = reports.get(report.url);
    reports.set(report.url, { ...report, places: [...new Set([...earlier?.places ?? [], ...report.places])] });
  }
  const tracks = [...reports.values()].flatMap((report) => report.tracks);
  const points = tracks.reduce((sum, track) => sum + track.points.length, 0);
  if (points > MAX_POINTS || tracks.reduce((sum, track) => sum + trackLengthKm(track), 0) > MAX_LENGTH_KM) throw new BuilderFileError("invalid");
  const { layer, opacity } = object(file.map);
  return {
    places: [...places.values()], reports: [...reports.values()], filter: readFilter(file.filter),
    layer: string(layer), opacity: finite(opacity) ?? 100, route: readPlan(file.route)
  };
}
