import type { ExtensionSettings } from "./types";
import { DEFAULT_SORT } from "./sort";
import { detectLocaleFromBrowser } from "./i18n";
import { DEFAULT_FILTER_VISIBILITY, resolveFilterVisibility, resolveFilterSliderRanges } from "./filter-settings";

export const DEFAULT_SETTINGS: ExtensionSettings = {
  language: detectLocaleFromBrowser(),
  features: {
    galleryLightbox: true,
    exploreFormRestore: true,
    searchPaginationLoader: true,
    tourDetailsEnrichment: true,
    routeTravelTimes: true,
    excelExport: true,
    hoverPreview: true,
    miniMapProfileLoader: true,
    startpointMap: true,
    siteStyles: true,
    savedLocations: true,
    hoverPreviewGallery: true,
    waypointListMapLinks: true,
    snowResearch: true,
    routeBuilder: true
  },
  tourDetailsAutoload: {
    home: true,
    region: true,
    tourList: true,
    searchResults: true,
    waypoint: true
  },
  savedLocations: [],
  searchPresets: [],
  provider: {
    routeProvider: "ors",
    mapProvider: "osm",
    apiKeys: {},
    orsRateLimitPerMinute: 40,
    fuelPricePerLitre: 0,
    fuelConsumptionLPer100km: 0
  },
  cache: {
    routeTtlDays: 7,
    locationClusterMeters: 2000
  },
  search: {
    extraPagesToLoad: 10,
    homePagesToLoad: 3
  },
  location: {
    preferBrowserLocation: true
  },
  ui: {
    alwaysOpenMiniMaps: true,
    waypointGmapsLinks: true,
    wideLayout: true,
    externalMapProvider: "nakarte",
    externalMapZoom: 15,
    hoverPreviewDelay: 750,
    galleryPreloadCount: 3,
    snowHighestPeakOnly: true
  },
  dev: {
    consoleLogging: false
  },
  sort: {
    auto: false,
    key: DEFAULT_SORT.key,
    dir: DEFAULT_SORT.dir
  },
  filters: { ...DEFAULT_FILTER_VISIBILITY },
  filterSliderRanges: resolveFilterSliderRanges(),
  migration: {}
};

export const SETTINGS_KEY = "hikr.settings";

function mergeSettings(value?: Partial<ExtensionSettings>): ExtensionSettings {
  const merged = {
    ...DEFAULT_SETTINGS,
    ...value,
    features: { ...DEFAULT_SETTINGS.features, ...value?.features },
    provider: {
      ...DEFAULT_SETTINGS.provider,
      ...value?.provider,
      apiKeys: { ...DEFAULT_SETTINGS.provider.apiKeys, ...value?.provider?.apiKeys }
    },
    cache: { ...DEFAULT_SETTINGS.cache, ...value?.cache },
    search: { ...DEFAULT_SETTINGS.search, ...value?.search },
    location: { ...DEFAULT_SETTINGS.location, ...value?.location },
    ui: { ...DEFAULT_SETTINGS.ui, ...value?.ui },
    dev: { ...DEFAULT_SETTINGS.dev, ...value?.dev },
    sort: { ...DEFAULT_SETTINGS.sort, ...value?.sort },
    filters: resolveFilterVisibility(value?.filters),
    filterSliderRanges: resolveFilterSliderRanges(value?.filterSliderRanges),
    tourDetailsAutoload: { ...DEFAULT_SETTINGS.tourDetailsAutoload, ...value?.tourDetailsAutoload },
    savedLocations: value?.savedLocations ? [...value.savedLocations] : [...DEFAULT_SETTINGS.savedLocations],
    searchPresets: value?.searchPresets ? [...value.searchPresets] : [...DEFAULT_SETTINGS.searchPresets],
    migration: { ...DEFAULT_SETTINGS.migration, ...value?.migration }
  };
  if (merged.provider.mapProvider === "mapy" && !merged.provider.apiKeys.mapy) {
    merged.provider.mapProvider = "osm";
  }
  if (!Number.isFinite(merged.cache.locationClusterMeters) || merged.cache.locationClusterMeters <= 0) {
    merged.cache.locationClusterMeters = DEFAULT_SETTINGS.cache.locationClusterMeters;
  }
  return merged;
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.sync.get(SETTINGS_KEY);
  const settings = mergeSettings(stored[SETTINGS_KEY]);
  // Only legacy stored defaults need migration. A new explicit choice of Google Maps must survive saving.
  if (!settings.migration.externalMapDefaultMigratedAt && settings.ui.externalMapProvider === "gmaps") {
    settings.ui.externalMapProvider = "nakarte";
  }
  return settings;
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  const next = mergeSettings(settings);
  next.migration.externalMapDefaultMigratedAt ??= Date.now();
  await chrome.storage.sync.set({ [SETTINGS_KEY]: next });
}

// Options and HIKR tabs write different sections of the same sync item.
let writes = Promise.resolve();
export function patchSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const write = writes.then(async () => {
    const current = await loadSettings();
    const next = mergeSettings({ ...current, ...patch, migration: { ...current.migration, ...patch.migration } });
    await saveSettings(next);
    return next;
  });
  writes = write.then(() => undefined, () => undefined);
  return write;
}
