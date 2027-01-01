import { DIFFICULTY_FIELDS } from "../shared/difficulty";
import type { Track, TrackPoint } from "../shared/geodata";
import { escapeHtml } from "../shared/html";
import { t } from "../shared/i18n";
import type { PlannedRoute } from "../shared/track-network";
import type { Coordinates } from "../shared/types";
import type { PoiReport } from "./poi-reports";

/** Shorter pieces are mere changes from one track to the next. */
const MIN_SECTION = 50;
const NAMESPACE = "https://github.com/bjspi/HIKRplus";

export interface GpxReport extends PoiReport {
  /** The author's full description. */
  text?: string;
}

type FindReport = (url: string) => GpxReport | undefined;

export interface RouteSection {
  /** The report whose track is followed, none on a straight connection. */
  source?: string;
  /** Every report that leads along here, the followed one first. */
  sources: string[];
  points: TrackPoint[];
  /** Metres from the start of the route. */
  from: number;
  to: number;
  /** The route is interrupted before this section. */
  gap?: boolean;
}

/** XML does not allow control characters and halves of characters, not even escaped. */
const esc = (text: string) => escapeHtml([...text].filter((char) => {
  const code = char.codePointAt(0)!;
  return code >= 0x10000 || (code >= 0x20 && code < 0xd800) || (code >= 0xe000 && code <= 0xfffd) || char === "\n" || char === "\t";
}).join(""));

const isSamePlace = (a: Coordinates | undefined, b: Coordinates) => a?.lat === b.lat && a.lng === b.lng;
const joined = (points: TrackPoint[]) => points.filter((point, index) => !isSamePlace(points[index - 1], point));

/** The route in walking order, split where other reports lead along it. With onlyFollowed
 *  it is split only where it changes to the track of another report. */
export function routeSections(route: PlannedRoute, onlyFollowed = false): RouteSection[] {
  const sections: RouteSection[] = [];
  const keyOf = ({ source, sources }: { source?: string; sources: string[] }) => onlyFollowed ? source : JSON.stringify([source, [...sources].sort()]);
  let at = 0;
  for (const { source, sources, points, length, gap } of route.parts) {
    const part: RouteSection = { source, sources: source ? [source, ...sources.filter((url) => url !== source)] : [], points, from: at, to: at + length, gap };
    at += length;
    const last = sections.at(-1);
    const isShort = (section: RouteSection) => section.to - section.from < MIN_SECTION;
    // A stretch without a track is never hidden in its neighbours.
    const isAlike = Boolean(last?.source) === Boolean(source);
    if (last && !gap && isAlike && (isShort(part) || isShort(last) || keyOf(last) === keyOf(part))) {
      // The longer piece says what the section is about.
      const main = last.to - last.from >= length ? last : part;
      sections[sections.length - 1] = { ...main, points: [...last.points, ...points], from: last.from, to: part.to, gap: last.gap };
    } else sections.push(part);
  }
  // Joining short pieces can bring equal neighbours together.
  return sections.reduce<RouteSection[]>((all, section) => {
    const last = all.at(-1);
    if (last && !section.gap && keyOf(last) === keyOf(section)) all[all.length - 1] = { ...last, points: [...last.points, ...section.points], to: section.to };
    else all.push(section);
    return all;
  }, []).map((section) => ({ ...section, points: joined(section.points) }));
}

const gradesOf = (report: PoiReport) => DIFFICULTY_FIELDS.flatMap((field) => report.grades[field] ?? []).join(" / ");
const km = (metres: number) => (metres / 1000).toFixed(1);
const rangeOf = ({ from, to }: RouteSection) => `km ${km(from)}–${km(to)}`;
const linkTo = (report: PoiReport, indent: string) => `${indent}<link href="${esc(report.url)}"><text>${esc(report.title)}</text></link>\n`;

function segment(points: TrackPoint[]): string {
  return `    <trkseg>
${points.map(({ lat, lng, ele }) => `      <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}">${ele === undefined ? "" : `<ele>${ele.toFixed(1)}</ele>`}</trkpt>`).join("\n")}
    </trkseg>
`;
}

// The order of the elements is fixed by the GPX format.
function gpx(name: string, head: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="HikrPlus" xmlns="http://www.topografix.com/GPX/1/1" xmlns:hikr="${NAMESPACE}">
  <metadata>
    <name>${esc(name)}</name>
${head}  </metadata>
${body}</gpx>
`;
}

/** A GPX file with the given tracks and links to the reports they come from. */
export function tracksGpx(name: string, tracks: Track[], reports: PoiReport[]): string {
  return gpx(name, reports.map((report) => linkTo(report, "    ")).join(""), tracks.map((track) => `  <trk>
    <name>${esc(track.name ?? name)}</name>
${segment(track.points)}  </trk>
`).join(""));
}

/** The route as one track, with a segment for every connected piece. Its description tells which report each section comes from. */
export function routeGpx(name: string, route: PlannedRoute, find: FindReport): string {
  const sections = routeSections(route, true);
  const reports = [...new Set(sections.flatMap(({ source }) => source ?? []))].flatMap((url) => find(url) ?? []);
  const lines = sections.map((section) => {
    const report = section.source ? find(section.source) : undefined;
    return `${rangeOf(section)}: ${report ? [report.title, gradesOf(report), report.url].filter(Boolean).join(", ") : t("builder_gpx_straight")}`;
  });
  const connected: TrackPoint[][] = [];
  for (const { points, gap } of route.parts) {
    if (gap || !connected.length) connected.push([]);
    connected.at(-1)!.push(...points);
  }
  return gpx(name, reports.map((report) => linkTo(report, "    ")).join(""), `  <trk>
    <name>${esc(name)}</name>
    <desc>${esc(lines.join("\n"))}</desc>
${connected.map((points) => segment(joined(points))).join("")}  </trk>
`);
}

/** The route with one track per section, linked to every report that leads along it, and the full
 *  text of these reports. Meant for matching the descriptions to the sections later. */
export function reportsGpx(name: string, route: PlannedRoute, find: FindReport, places: { name: string; coordinates?: Coordinates }[]): string {
  const sections = routeSections(route);
  const reports = [...new Set(sections.flatMap(({ sources }) => sources))].flatMap((url) => find(url) ?? []);
  const tracks = sections.map((section, index) => {
    const described = section.sources.flatMap((url) => find(url) ?? []);
    const heights = section.points.flatMap(({ ele }) => ele ?? []);
    const facts = [
      rangeOf(section),
      heights.length ? `${Math.round(heights[0])} → ${Math.round(heights.at(-1)!)} m (min ${Math.round(heights.reduce((a, b) => Math.min(a, b)))}, max ${Math.round(heights.reduce((a, b) => Math.max(a, b)))})` : "",
      described.length ? gradesOf(described[0]) : t("builder_gpx_straight")
    ];
    const before = sections[index - 1]?.points.at(-1);
    return `  <trk>
    <name>${index + 1}. ${esc(described[0]?.title ?? t("builder_gpx_straight"))}</name>
    <desc>${esc(facts.filter(Boolean).join(" · "))}</desc>
${described.map((report) => linkTo(report, "    ")).join("")}    <number>${index + 1}</number>
${segment(before && !section.gap && !isSamePlace(before, section.points[0]) ? [before, ...section.points] : section.points)}  </trk>
`;
  });
  const element = (tag: string, value: string | undefined) => value ? `      <hikr:${tag}>${esc(value)}</hikr:${tag}>\n` : "";
  const texts = reports.map((report) => `    <hikr:report url="${esc(report.url)}">
${element("title", report.title)}${element("author", report.author)}${element("date", report.date)}${element("difficulty", gradesOf(report))}${element("sections", sections.flatMap(({ sources }, index) => sources.includes(report.url) ? index + 1 : []).join(", "))}${element("text", report.text)}    </hikr:report>
`);
  const points = places.flatMap((place) => place.coordinates ? `  <wpt lat="${place.coordinates.lat.toFixed(6)}" lon="${place.coordinates.lng.toFixed(6)}"><name>${esc(place.name)}</name></wpt>\n` : []);
  return gpx(name, `    <desc>${esc(t("builder_gpx_about"))}</desc>\n`, `${points.join("")}${tracks.join("")}  <extensions>
${texts.join("")}  </extensions>
`);
}
