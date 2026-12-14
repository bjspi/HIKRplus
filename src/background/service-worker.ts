import { getRoute } from "./routing";
import { geocodeLocation, geocodeSuggestions } from "./geocoding";
import { DAY_MS } from "./time";
import { cache } from "../shared/cache";
import { toursToExcel } from "../shared/excel";
import { devLog, devWarn, setDevLogging } from "../shared/dev-log";
import type { MessageRequest, MessageResponse } from "../shared/messages";
import { buildPhotoPageUrl, parsePhotoAnnotations } from "../shared/photo-annotations";
import { SETTINGS_KEY, loadSettings, patchSettings } from "../shared/settings";
import type { PhotoAnnotationCache } from "../shared/types";
import { TOUR_CACHE_VERSION } from "../shared/types";

async function syncDevLogging(): Promise<void> {
  try {
    const settings = await loadSettings();
    setDevLogging(Boolean(settings.dev?.consoleLogging));
  } catch (error) {
    console.warn("HIKR settings load failed", error);
  }
}
void syncDevLogging();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes[SETTINGS_KEY]) void syncDevLogging();
});

async function migrateWaypointCache(): Promise<void> {
  try {
    const waypoints = await cache.getAllWaypoints();
    const dirty = waypoints.filter((wp) => "rawCoordinateText" in (wp as object));
    if (dirty.length === 0) return;
    await Promise.all(dirty.map((wp) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const clean = { ...wp } as any;
      delete clean.rawCoordinateText;
      return cache.putWaypoint(clean);
    }));
    devLog("migration", `removed rawCoordinateText from ${dirty.length} waypoints`);
  } catch (error) {
    console.warn("HIKR waypoint cache migration failed", error);
  }
}
void migrateWaypointCache();

async function fetchText(url: string): Promise<string> {
  devLog("fetch", "GET", url);
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) {
    devWarn("fetch", "non-OK", response.status, url);
    throw new Error(`Fetch failed ${response.status}: ${url}`);
  }
  const text = await response.text();
  devLog("fetch", "ok", url, `${text.length} bytes`);
  return text;
}

function downloadExcel(bytes: Uint8Array, filename: string): Promise<void> {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const dataUrl = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${btoa(binary)}`;
  return chrome.downloads.download({ url: dataUrl, filename, saveAs: false }).then(() => undefined);
}

async function migrateUserscriptSettings(values: Record<string, string | null>) {
  const settings = await loadSettings();
  if (settings.migration.userscriptMigratedAt) return { migrated: false, settings };

  const patch = {
    provider: {
      ...settings.provider,
      apiKeys: {
        ...settings.provider.apiKeys,
        ...(values.ors_apikey ? { ors: values.ors_apikey } : {}),
        ...(values.gm_apikey ? { google: values.gm_apikey } : {})
      }
    },
    search: {
      ...settings.search,
      extraPagesToLoad: Number(values.load_pages ?? settings.search.extraPagesToLoad) || settings.search.extraPagesToLoad
    },
    location: {
      ...settings.location,
      fallbackStart: values.start_co
        ? values.start_co.split(",").length >= 2
          ? { lat: Number(values.start_co.split(",")[0]), lng: Number(values.start_co.split(",")[1]) }
          : settings.location.fallbackStart
        : settings.location.fallbackStart
    },
    migration: { userscriptMigratedAt: Date.now() }
  };
  return { migrated: true, settings: await patchSettings(patch) };
}

async function handleMessage(message: MessageRequest): Promise<MessageResponse> {
  devLog("msg", message.type, "url" in message ? message.url : "");
  if (message.type === "GET_SETTINGS") return { settings: await loadSettings() };
  if (message.type === "SAVE_SETTINGS") {
    const { savedLocations, searchPresets, ...preferences } = message.settings;
    await patchSettings(preferences);
    return { ok: true };
  }
  if (message.type === "SAVE_SAVED_LOCATIONS") {
    const next = await patchSettings({ savedLocations: message.savedLocations });
    return { settings: next };
  }
  if (message.type === "SAVE_SEARCH_PRESETS") {
    const next = await patchSettings({ searchPresets: message.searchPresets });
    return { settings: next };
  }
  if (message.type === "GET_CACHE_STATS") return { stats: await cache.stats() };
  if (message.type === "CLEAR_CACHE") {
    await cache.clearAll();
    return { ok: true };
  }
  if (message.type === "CLEAR_ROUTES") {
    await cache.clearRoutes();
    return { ok: true };
  }
  if (message.type === "FETCH_HIKR_PAGE") return { html: await fetchText(message.url) };
  if (message.type === "GEOCODE_LOCATION") return { geocode: await geocodeLocation(message.query) };
  if (message.type === "GEOCODE_SUGGESTIONS") return { geocodes: await geocodeSuggestions(message.query) };
  if (message.type === "GET_CACHED_TOUR") {
    const cached = await cache.getTour(message.id);
    const fresh = cached && cached.cacheVersion === TOUR_CACHE_VERSION ? cached : undefined;
    devLog("cache", "GET tour", message.id, fresh ? "HIT" : cached ? `STALE v${cached.cacheVersion ?? "?"}` : "MISS");
    return { tour: fresh };
  }
  if (message.type === "PUT_CACHED_TOUR") {
    devLog("cache", "PUT tour", message.tour.id, { title: message.tour.title, missing: message.tour.missingFields });
    await cache.putTour(message.tour);
    return { ok: true };
  }
  if (message.type === "GET_CACHED_WAYPOINT") {
    const cached = await cache.getWaypoint(message.id);
    devLog("cache", "GET waypoint", message.id, cached ? "HIT" : "MISS");
    return { waypoint: cached };
  }
  if (message.type === "PUT_CACHED_WAYPOINT") {
    devLog("cache", "PUT waypoint", message.waypoint.id, { name: message.waypoint.name });
    await cache.putWaypoint(message.waypoint);
    return { ok: true };
  }
  if (message.type === "GET_ROUTE") return getRoute(message.request);
  if (message.type === "EXPORT_EXCEL") {
    await downloadExcel(toursToExcel(message.request), message.request.filename ?? "HIKR_TOUREN.xlsx");
    return { ok: true };
  }
  if (message.type === "FETCH_PHOTO_ANNOTATIONS") {
    const { photoId } = message;
    const cacheKey = `hikr.photo.annotations.${photoId}`;
    const cached = (await chrome.storage.local.get(cacheKey))[cacheKey] as PhotoAnnotationCache | undefined;
    if (cached?.expiresAt && cached.expiresAt > Date.now()) return { annotations: cached };
    const html = await fetchText(buildPhotoPageUrl(photoId));
    const peaks = parsePhotoAnnotations(html);
    const record: PhotoAnnotationCache = {
      photoId,
      peaks,
      fetchedAt: Date.now(),
      expiresAt: Date.now() + 30 * DAY_MS
    };
    await chrome.storage.local.set({ [cacheKey]: record });
    devLog("photo", "annotations fetched", { photoId, peaks: peaks.length });
    return { annotations: record };
  }
  if (message.type === "MIGRATE_USERSCRIPT_SETTINGS") return migrateUserscriptSettings(message.values);
  if (message.type === "OPEN_OPTIONS_PAGE") {
    await chrome.runtime.openOptionsPage();
    return { ok: true };
  }
  if (message.type === "OPEN_EXTERNAL_URL") {
    const url = new URL(message.url);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Unsupported external URL");
    await chrome.tabs.create({ url: url.href });
    return { ok: true };
  }
  throw new Error(`Unknown message: ${(message as MessageRequest).type}`);
}

chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());

chrome.runtime.onMessage.addListener((message: MessageRequest, _sender, sendResponse) => {
  handleMessage(message).then(sendResponse).catch((error) => {
    devWarn("msg", "handler threw", message.type, error);
    console.error("HIKR handler error", message.type, error);
    sendResponse({ ok: false, error: String(error?.message ?? error) });
  });
  return true;
});
