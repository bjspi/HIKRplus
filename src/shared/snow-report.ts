import type { Coordinates } from "./types";

// The report is a normal HIKR search address plus this fragment. Reloading,
// bookmarking and sharing therefore keep the place, radius and period.
const HASH = "hikr-snow";
export const SNOW_REPORT_START = `https://www.hikr.org/filter.php#${HASH}`;

export interface SnowReportQuery {
  place: string;
  coordinates?: Coordinates;
  radiusKm: number;
  days: number;
}

export const SNOW_DEFAULTS = { radiusKm: 30, days: 14 };

export interface SnowHistory {
  radiusKm: number;
  days: number;
  places: { name: string; coordinates: Coordinates }[];
}

const HISTORY_KEY = "hikr.snowReport.history";
const MAX_PLACES = 8;

/** Last used radius, period and places, newest first. Stays on this device. */
export async function loadSnowHistory(): Promise<SnowHistory> {
  const stored = (await chrome.storage.local.get(HISTORY_KEY))[HISTORY_KEY] as SnowHistory | undefined;
  return { ...SNOW_DEFAULTS, places: [], ...stored };
}

export async function rememberSnowReport({ place, coordinates, radiusKm, days }: SnowReportQuery): Promise<SnowHistory> {
  const { places } = await loadSnowHistory();
  const same = (entry: SnowHistory["places"][number]) => entry.name === place
    || (entry.coordinates.lat === coordinates?.lat && entry.coordinates.lng === coordinates?.lng);
  const history = {
    radiusKm,
    days,
    places: coordinates ? [{ name: place, coordinates }, ...places.filter((entry) => !same(entry))].slice(0, MAX_PLACES) : places
  };
  await chrome.storage.local.set({ [HISTORY_KEY]: history });
  return history;
}

export async function clearSnowPlaces(): Promise<void> {
  await chrome.storage.local.set({ [HISTORY_KEY]: { ...await loadSnowHistory(), places: [] } });
}

export function isSnowReport(url: URL): boolean {
  return url.pathname === "/filter.php" && new URLSearchParams(url.hash.slice(1)).has(HASH);
}

export function snowReportUrl({ place, coordinates, radiusKm, days }: SnowReportQuery): string {
  if (!coordinates) return SNOW_REPORT_START;
  const url = new URL("https://www.hikr.org/filter.php?act=filter");
  url.searchParams.set("co", [coordinates.lat, coordinates.lng, radiusKm].join(","));
  url.searchParams.set("dl", String(days));
  url.hash = new URLSearchParams({ [HASH]: place }).toString();
  return url.href;
}

/** Read a report address, or prefill one from an ordinary radius search. */
export function readSnowReport(url: URL, defaults: { radiusKm: number; days: number } = SNOW_DEFAULTS): SnowReportQuery {
  const [lat, lng, radius] = (url.searchParams.get("co") ?? "").split(",").map((part) => part.trim() ? Number(part) : Number.NaN);
  const valid = Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const days = Number(url.searchParams.get("dl"));
  const name = new URLSearchParams(url.hash.slice(1)).get(HASH);
  return {
    place: name || (valid ? `${lat}, ${lng}` : ""),
    coordinates: valid ? { lat, lng } : undefined,
    radiusKm: radius > 0 ? radius : defaults.radiusKm,
    days: Number.isInteger(days) && days > 0 ? days : defaults.days
  };
}
