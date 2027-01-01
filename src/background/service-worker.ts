import { getRoute } from "./routing";
import { getGeodata } from "./geodata";
import { openInGpxStudio } from "./gpx-studio";
import { geocodeLocation, geocodeSuggestions } from "./geocoding";
import { cache } from "../shared/cache";
import { toursToExcel } from "../shared/excel";
import { devLog, devWarn, setDevLogging } from "../shared/dev-log";
import type { MessageRequest, MessageResponse } from "../shared/messages";
import { SETTINGS_KEY, loadSettings, patchSettings } from "../shared/settings";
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

// Address lookups, photo annotations and snap hints live outside IndexedDB and
// would otherwise grow until the storage quota makes every write fail.
const LOCAL_CACHE_PREFIXES = ["hikr.geocode.", "hikr.photo.annotations.", "hikr.route.snapRadius."];

async function pruneLocalCache(all = false): Promise<void> {
  const stored = await chrome.storage.local.get(null);
  const now = Date.now();
  const keys = Object.keys(stored).filter((key) => LOCAL_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix))
    && (all || !(Number(stored[key]?.expiresAt) > now)));
  if (keys.length) await chrome.storage.local.remove(keys);
}
void pruneLocalCache().catch((error) => console.warn("HIKR cache cleanup failed", error));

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
    await pruneLocalCache(true);
    return { ok: true };
  }
  if (message.type === "CLEAR_ROUTES") {
    await cache.clearRoutes();
    return { ok: true };
  }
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
  if (message.type === "GET_GEODATA") return { geodata: await getGeodata(message.url) };
  if (message.type === "GET_ROUTE") return getRoute(message.request);
  if (message.type === "EXPORT_EXCEL") {
    await downloadExcel(toursToExcel(message.request), message.request.filename ?? "HIKR_TOUREN.xlsx");
    return { ok: true };
  }
  if (message.type === "MIGRATE_USERSCRIPT_SETTINGS") return migrateUserscriptSettings(message.values);
  if (message.type === "OPEN_OPTIONS_PAGE") {
    if (message.section) await chrome.tabs.create({ url: chrome.runtime.getURL(`options.html#${encodeURIComponent(message.section)}`) });
    else await chrome.runtime.openOptionsPage();
    return { ok: true };
  }
  if (message.type === "OPEN_EXTERNAL_URL") {
    const url = new URL(message.url);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Unsupported external URL");
    await chrome.tabs.create({ url: url.href });
    return { ok: true };
  }
  if (message.type === "OPEN_IN_GPX_STUDIO") {
    await openInGpxStudio(message.files, message.language);
    return { ok: true };
  }
  throw new Error(`Unknown message: ${(message as MessageRequest).type}`);
}

chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());

chrome.runtime.onMessage.addListener((message: MessageRequest, _sender, sendResponse) => {
  handleMessage(message).then(sendResponse).catch((error) => {
    // The caller shows the error to the user.
    devWarn("msg", "handler threw", message.type, error);
    sendResponse({ ok: false, error: String(error?.message ?? error) });
  });
  return true;
});
