import type { Coordinates } from "./types";

const DD_PAIR_RE = /(?<![\d.])(-?\d{1,2}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)(?![\d.])/;
const DMS_RE =
  /(-?\d{1,2})\D+(\d{1,2})\D+(\d{1,2}(?:\.\d+)?)\D*([NS])\D+?(-?\d{1,3})\D+(\d{1,2})\D+(\d{1,2}(?:\.\d+)?)\D*([EW])/i;

export function roundTo(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}

export function convertDmsToDd(degrees: number, minutes: number, seconds: number, direction: string): number {
  // HIKR writes western longitudes as negative degrees with "E".
  const sign = degrees < 0 || Object.is(degrees, -0) || /[SW]/i.test(direction) ? -1 : 1;
  return roundTo(sign * (Math.abs(degrees) + minutes / 60 + seconds / 3600), 6);
}

export function parseCoordinates(text: string): Coordinates | undefined {
  const dms = text.match(DMS_RE);
  if (dms) {
    return {
      lat: convertDmsToDd(Number(dms[1]), Number(dms[2]), Number(dms[3]), dms[4]),
      lng: convertDmsToDd(Number(dms[5]), Number(dms[6]), Number(dms[7]), dms[8])
    };
  }

  const dd = text.match(DD_PAIR_RE);
  if (!dd) return undefined;
  const lat = Number(dd[1]);
  const lng = Number(dd[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return { lat: roundTo(lat, 6), lng: roundTo(lng, 6) };
}

/** Convert Swiss LV03 or LV95 metres to WGS84 with swisstopo's approximation (about 1 m). */
export function convertSwissToWgs84(easting: number, northing: number): Coordinates {
  const y = ((easting > 2_000_000 ? easting - 2_000_000 : easting) - 600_000) / 1_000_000;
  const x = ((northing > 1_000_000 ? northing - 1_000_000 : northing) - 200_000) / 1_000_000;
  const lng = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x ** 2 - 0.0436 * y ** 3;
  const lat = 16.9023892 + 3.238272 * x - 0.270978 * y ** 2 - 0.002528 * x ** 2 - 0.0447 * y ** 2 * x - 0.014 * x ** 3;
  return { lat: roundTo((lat * 100) / 36, 6), lng: roundTo((lng * 100) / 36, 6) };
}

export interface CoordinateMatch {
  coordinates: Coordinates;
  /** Offset directly after the matched text. */
  end: number;
}

// Stricter than parseCoordinates because these also run over free text.
const TEXT_DMS_RE =
  /(-?\d{1,2})\s*°\s*(\d{1,2}(?:\.\d+)?)\s*['’′]\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:''|’’|′′|["”″])\s*)?([NS])\s*[,;/]?\s*(-?\d{1,3})\s*°\s*(\d{1,2}(?:\.\d+)?)\s*['’′]\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:''|’’|′′|["”″])\s*)?([EW])(?![a-z])/gi;
const TEXT_DD_RE =
  /(?<![\d.])(-?\d{1,2}\.\d{4,})\s*°?\s*([NS])?\s*[,;/\s]\s*(-?\d{1,3}\.\d{4,})(?:\s*°?\s*([EW])(?![a-z]))?(?!\.?\d)/gi;
const TEXT_SWISS_RE =
  /(?<![\d.])(2['’. ]?)?([4-8]\d{2})['’. ]?(\d{3})\s*[/,]\s*(1['’. ]?)?([0-3]?\d{2})['’. ]?(\d{3})(?!\.?\d)/g;

/** Find every WGS84 or Swiss coordinate pair in a text, in reading order. */
export function findCoordinates(text: string): CoordinateMatch[] {
  const matches: CoordinateMatch[] = [];
  const add = (match: RegExpMatchArray, coordinates: Coordinates): void => {
    if (Math.abs(coordinates.lat) > 90 || Math.abs(coordinates.lng) > 180) return;
    matches.push({ coordinates, end: match.index! + match[0].length });
  };
  for (const m of text.matchAll(TEXT_DMS_RE)) {
    add(m, {
      lat: convertDmsToDd(Number(m[1]), Number(m[2]), Number(m[3] ?? 0), m[4]!),
      lng: convertDmsToDd(Number(m[5]), Number(m[6]), Number(m[7] ?? 0), m[8]!)
    });
  }
  for (const m of text.matchAll(TEXT_DD_RE)) {
    add(m, {
      lat: convertDmsToDd(Number(m[1]), 0, 0, m[2] ?? "N"),
      lng: convertDmsToDd(Number(m[3]), 0, 0, m[4] ?? "E")
    });
  }
  for (const m of text.matchAll(TEXT_SWISS_RE)) {
    if (Boolean(m[1]) !== Boolean(m[4])) continue;
    const easting = Number(m[2]! + m[3]!);
    const northing = Number(m[5]! + m[6]!);
    if (easting < 480_000 || easting > 850_000 || northing < 60_000 || northing > 310_000) continue;
    add(m, convertSwissToWgs84(easting, northing));
  }
  return matches.sort((a, b) => a.end - b.end);
}

/** Parse a coordinate form field: decimal, degrees/minutes/seconds or Swiss metres. */
export function parseCoordinateField(raw: string): Coordinates | undefined {
  const found = findCoordinates(raw);
  if (found.length === 1) return found[0].coordinates;
  const text = /[SW]/i.test(raw) ? raw.trim() : raw.replace(/[°NE\s]+/gi, " ").trim();
  const match = text.match(/^(-?\d+(?:[.,]\d+)?)\s*°?\s*([NS])?[\s,;]+(-?\d+(?:[.,]\d+)?)\s*°?\s*([EW])?$/i);
  if (!match) return undefined;
  const lat = convertDmsToDd(Number(match[1].replace(",", ".")), 0, 0, match[2] ?? "N");
  const lng = convertDmsToDd(Number(match[3].replace(",", ".")), 0, 0, match[4] ?? "E");
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : undefined;
}

export function clusterCoordinates(coordinates: Coordinates, meters: number): string {
  const latMeters = 111_320;
  const lngMeters = 111_320 * Math.cos((coordinates.lat * Math.PI) / 180);
  const latCell = Math.round((coordinates.lat * latMeters) / meters);
  const lngCell = Math.round((coordinates.lng * lngMeters) / meters);
  return `${meters}m:${latCell}:${lngCell}`;
}

export function parseCoordinateInput(value: string): Coordinates | undefined {
  const input = value.trim();
  const match = input.match(DD_PAIR_RE) ?? input.match(DMS_RE);
  return match?.[0] === input ? parseCoordinates(input) : undefined;
}
