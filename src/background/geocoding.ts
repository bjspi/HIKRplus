import { loadSettings } from "../shared/settings";
import { sleep, DAY_MS } from "./time";
import type { GeocodeResult } from "../shared/types";

let lastGeocodeFetchAt = 0;
let geocodeCooldownQueue = Promise.resolve();

function normalizeGeocodeQuery(query: string): string {
  return query.trim().replace(/\s+/g, " ").toLowerCase();
}

function geocodeStorageKey(query: string): string {
  return `hikr.geocode.photon.${normalizeGeocodeQuery(query)}`;
}

function geocodeSuggestionsStorageKey(query: string): string {
  return `hikr.geocode.photon.suggestions.${normalizeGeocodeQuery(query)}`;
}

async function waitForGeocodeCooldown(): Promise<void> {
  geocodeCooldownQueue = geocodeCooldownQueue.catch(() => undefined).then(async () => {
    const elapsed = Date.now() - lastGeocodeFetchAt;
    if (elapsed < 1000) await sleep(1000 - elapsed);
    lastGeocodeFetchAt = Date.now();
  });
  await geocodeCooldownQueue;
}

function photonDisplayName(properties: Record<string, unknown>): string {
  const parts = [
    properties.name,
    properties.street,
    properties.housenumber,
    properties.postcode,
    properties.city,
    properties.state,
    properties.country
  ].filter(Boolean);
  return [...new Set(parts.map(String))].join(", ");
}

function geocodeFromPhotonFeature(feature: unknown, query: string, id: string): GeocodeResult | undefined {
  const item = feature as {
    geometry?: { coordinates?: unknown[] };
    properties?: Record<string, unknown>;
  } | undefined;
  const coordinates = item?.geometry?.coordinates;
  const lng = Number(coordinates?.[0]);
  const lat = Number(coordinates?.[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  const now = Date.now();
  return {
    id,
    provider: "photon",
    query: query.trim(),
    displayName: photonDisplayName(item?.properties ?? {}) || query.trim(),
    coordinates: { lat, lng },
    fetchedAt: now,
    expiresAt: now + 30 * DAY_MS
  };
}

async function photonFeatures(query: string, limit: number): Promise<unknown[]> {
  const { language } = await loadSettings();
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", query.trim());
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("lang", language === "it" ? "default" : language ?? "de"); // Photon rejects "it"
  await waitForGeocodeCooldown();
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`Photon geocoding failed: ${response.status}`);
  return (await response.json()).features ?? [];
}

export async function geocodeLocation(query: string): Promise<GeocodeResult | undefined> {
  const normalized = normalizeGeocodeQuery(query);
  if (!normalized) return undefined;
  const key = geocodeStorageKey(normalized);
  const cached = (await chrome.storage.local.get(key))[key] as GeocodeResult | undefined;
  if (cached?.expiresAt && cached.expiresAt > Date.now()) return cached;

  const features = await photonFeatures(query, 1);
  const result = geocodeFromPhotonFeature(features[0], query, key);
  if (!result) return undefined;
  await chrome.storage.local.set({ [key]: result });
  return result;
}

export async function geocodeSuggestions(query: string): Promise<GeocodeResult[]> {
  const normalized = normalizeGeocodeQuery(query);
  if (normalized.length < 3) return [];
  const key = geocodeSuggestionsStorageKey(normalized);
  const cached = (await chrome.storage.local.get(key))[key] as { results: GeocodeResult[]; expiresAt: number } | undefined;
  if (cached?.expiresAt && cached.expiresAt > Date.now()) return cached.results;

  const features = await photonFeatures(query, 5);
  const seen = new Set<string>();
  const results = features
    .map((feature, index) => geocodeFromPhotonFeature(feature, query, `${key}.${index}`))
    .filter((item): item is GeocodeResult => Boolean(item))
    .filter((item) => {
      const dedupeKey = `${item.displayName}|${item.coordinates.lat.toFixed(5)},${item.coordinates.lng.toFixed(5)}`;
      if (seen.has(dedupeKey)) return false;
      seen.add(dedupeKey);
      return true;
    });
  const storagePatch: Record<string, unknown> = {
    [key]: { results, expiresAt: Date.now() + 7 * DAY_MS }
  };
  for (const result of results) storagePatch[geocodeStorageKey(result.displayName)] = result;
  await chrome.storage.local.set(storagePatch);
  return results;
}
