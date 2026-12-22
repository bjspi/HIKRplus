import { isFossgis, routingPermission } from "../shared/fossgis";
import {
  AUTOLOAD_KEYS, FEATURE_KEYS_GENERAL, FEATURE_KEYS_TOURDETAILS, NAV_SECTIONS,
  cacheStatsHtml, formatCount, formatDelay, render, type CacheStatsData, type NavSection
} from "./view";
import { escapeHtml as esc } from "../shared/html";
import { sendMessage } from "../shared/messages";
import { parseCoordinateField } from "../shared/coordinates";
import { handleSuggestionKey } from "../shared/suggestion-keys";
import { parseFuelInput } from "../shared/fuel-cost";
import { DEFAULT_SETTINGS } from "../shared/settings";
import { FILTER_OPTIONS, resolveFilterVisibility, resolveFilterSliderRanges } from "../shared/filter-settings";
import { type SortDir, buildSortGridHtml } from "../shared/sort";
import { detectLocaleFromBrowser, setLocale, t, type Locale } from "../shared/i18n";
import type {
  Coordinates,
  ExtensionSettings,
  ExternalMapProvider,
  MapProviderId,
  RouteOption,
  SavedLocation
} from "../shared/types";
import { UI_CSS } from "../styles/ui-css";

function css() {
  const style = document.createElement("style");
  style.textContent = UI_CSS;
  document.head.append(style);
}

function inputValue(id: string): string {
  return (document.getElementById(id) as HTMLInputElement | HTMLSelectElement).value;
}

function checked(id: string): boolean {
  return (document.getElementById(id) as HTMLInputElement).checked;
}

function parseCoords(raw: string): string | undefined {
  const parsed = parseCoordinateField(raw);
  return parsed && `${parsed.lat},${parsed.lng}`;
}

function numberInRange(id: string, fallback: number): number {
  const input = document.getElementById(id) as HTMLInputElement;
  const value = input.value.trim() === "" ? Number.NaN : Number(input.value);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Number(input.max), Math.max(Number(input.min), value));
}

// Keep the last valid value while the field holds something unreadable.
function readFallbackStart(current: Coordinates | undefined): Coordinates | undefined {
  const input = document.getElementById("fallbackStart") as HTMLInputElement;
  const raw = input.value.trim();
  const parsed = raw ? parseCoordinateField(raw) : undefined;
  input.setAttribute("aria-invalid", String(Boolean(raw && !parsed)));
  return raw ? parsed ?? current : undefined;
}

function newLocationId(): string {
  return `loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

async function verifyMapyKey(apiKey: string): Promise<boolean> {
  if (!apiKey.trim()) return false;
  const url = `https://api.mapy.com/v1/maptiles/outdoor/256/0/0/0?apikey=${encodeURIComponent(apiKey.trim())}`;
  try {
    const response = await fetch(url, { method: "GET", cache: "no-store" });
    return response.ok;
  } catch {
    return false;
  }
}

function syncGalleryPreloadAvailability(enabled: boolean): void {
  const field = document.querySelector<HTMLElement>("[data-gallery-preload-field]");
  const input = document.getElementById("galleryPreloadCount") as HTMLInputElement | null;
  field?.classList.toggle("is-disabled", !enabled);
  field?.setAttribute("aria-disabled", String(!enabled));
  if (input) input.disabled = !enabled;
}

async function loadCacheStats(): Promise<CacheStatsData> {
  const { stats } = await sendMessage<{ stats: { tours: number; waypoints: number; routes: number } }>({ type: "GET_CACHE_STATS" });
  let bytesInUse = 0;
  try {
    const estimate = await navigator.storage.estimate();
    bytesInUse = estimate.usage ?? 0;
  } catch { /* ignore */ }
  return { ...stats, bytesInUse };
}

function readSettings(current: ExtensionSettings): ExtensionSettings {
  const features = { ...current.features };
  const selectedProvider = inputValue("routeProvider") as RouteOption;
  for (const key of [...FEATURE_KEYS_GENERAL, ...FEATURE_KEYS_TOURDETAILS]) {
    features[key] = checked(`feature-${key}`);
  }
  const autoload = { ...current.tourDetailsAutoload };
  const filters = resolveFilterVisibility(current.filters);
  for (const { key } of FILTER_OPTIONS) filters[key] = checked(`filter-visible-${key}`);
  for (const key of AUTOLOAD_KEYS) autoload[key] = checked(`autoload-${key}`);
  const fuelPricePerLitre = parseFuelInput(inputValue("fuelPricePerLitre"));
  const fuelConsumptionLPer100km = parseFuelInput(inputValue("fuelConsumptionLPer100km"));
  return {
    ...current,
    language: inputValue("language") as Locale,
    features,
    filters,
    filterSliderRanges: resolveFilterSliderRanges({
      hike: { min: Number(inputValue("filter-range-hike-min")), max: Number(inputValue("filter-range-hike-max")) },
      climb: { min: Number(inputValue("filter-range-climb-min")), max: Number(inputValue("filter-range-climb-max")) }
    }),
    tourDetailsAutoload: autoload,
    provider: {
      ...current.provider,
      // Online demo routing is only activated after the explicit host grant.
      routeProvider: isFossgis(selectedProvider) ? current.provider.routeProvider : selectedProvider,
      mapProvider: inputValue("mapProvider") as MapProviderId,
      fuelPricePerLitre: Number.isFinite(fuelPricePerLitre) && fuelPricePerLitre > 0 ? fuelPricePerLitre : 0,
      fuelConsumptionLPer100km: Number.isFinite(fuelConsumptionLPer100km) && fuelConsumptionLPer100km > 0 ? fuelConsumptionLPer100km : 0,
      apiKeys: {
        ors: inputValue("orsKey") || undefined,
        google: inputValue("googleKey") || undefined,
        mapy: inputValue("mapyKey") || undefined
      }
    },
    cache: {
      routeTtlDays: numberInRange("routeTtlDays", DEFAULT_SETTINGS.cache.routeTtlDays),
      locationClusterMeters: Math.round(numberInRange("clusterKm", DEFAULT_SETTINGS.cache.locationClusterMeters / 1000) * 1000)
    },
    search: {
      extraPagesToLoad: Math.round(numberInRange("extraPages", 0)),
      homePagesToLoad: Math.round(numberInRange("homePages", DEFAULT_SETTINGS.search.homePagesToLoad))
    },
    location: {
      preferBrowserLocation: checked("preferBrowserLocation"),
      fallbackStart: readFallbackStart(current.location.fallbackStart)
    },
    ui: {
      alwaysOpenMiniMaps: checked("alwaysOpenMiniMaps"),
      waypointGmapsLinks: checked("waypointGmapsLinks"),
      wideLayout: checked("wideLayout"),
      externalMapProvider: (inputValue("externalMapProvider") as ExternalMapProvider) || "gmaps",
      externalMapZoom: numberInRange("externalMapZoom", 15),
      externalMapCustomTemplate: inputValue("externalMapCustom").trim() || undefined,
      hoverPreviewDelay: Number(inputValue("hoverDelay")) || 0,
      galleryPreloadCount: Math.max(0, Math.min(10, Math.round(Number(inputValue("galleryPreloadCount")) || 0))),
      snowHighestPeakOnly: checked("snowHighestPeakOnly")
    },
    dev: {
      consoleLogging: checked("devLogging")
    },
    sort: {
      auto: checked("sortAuto"),
      key: current.sort.key,
      dir: current.sort.dir
    }
  };
}

async function readSettingsWithMapValidation(current: ExtensionSettings): Promise<ExtensionSettings> {
  const next = readSettings(current);
  if (next.provider.mapProvider !== "mapy") return next;
  const ok = await verifyMapyKey(next.provider.apiKeys.mapy ?? "");
  if (ok) return next;
  return { ...next, provider: { ...next.provider, mapProvider: "osm" } };
}

function getActiveSection(): NavSection {
  const linked = location.hash.slice(1) as NavSection;
  if (NAV_SECTIONS.includes(linked)) return linked;
  try {
    const stored = localStorage.getItem("hikr.options.tab") as NavSection | null;
    if (stored && NAV_SECTIONS.includes(stored)) return stored;
  } catch { /* ignore */ }
  return "features";
}

function setActiveSection(section: NavSection) {
  if (location.hash) history.replaceState(null, "", location.pathname); // otherwise a reload jumps back
  try { localStorage.setItem("hikr.options.tab", section); } catch { /* ignore */ }
}

function switchSection(next: NavSection, current: NavSection) {
  document.querySelector<HTMLElement>(`[data-nav="${current}"]`)?.classList.remove("active");
  document.querySelector<HTMLElement>(`[data-panel="${current}"]`)?.setAttribute("hidden", "");
  document.querySelector<HTMLElement>(`[data-nav="${next}"]`)?.classList.add("active");
  document.querySelector<HTMLElement>(`[data-panel="${next}"]`)?.removeAttribute("hidden");
}

async function refreshCacheStats() {
  const stats = await loadCacheStats();
  const block = document.getElementById("cacheStatsBlock");
  if (block) block.innerHTML = cacheStatsHtml(stats);
}

function setRowMode(row: HTMLElement, mode: "view" | "edit") {
  row.dataset.mode = mode;
  const editing = mode === "edit";
  row.querySelector<HTMLElement>(".saved-location-view")?.toggleAttribute("hidden", editing);
  row.querySelector<HTMLElement>(".saved-location-edit")?.toggleAttribute("hidden", !editing);
  row.querySelector<HTMLElement>("[data-edit-location]")?.toggleAttribute("hidden", editing);
  row.querySelector<HTMLElement>("[data-save-location]")?.toggleAttribute("hidden", !editing);
  row.querySelector<HTMLElement>("[data-cancel-location]")?.toggleAttribute("hidden", !editing);
  row.querySelector<HTMLElement>("[data-delete-location]")?.toggleAttribute("hidden", editing);
}

async function boot() {
  css();
  let { settings } = await sendMessage<{ settings: ExtensionSettings }>({ type: "GET_SETTINGS" });
  setLocale(settings.language ?? detectLocaleFromBrowser());
  let activeSection = getActiveSection();
  render(settings, activeSection);
  void refreshCacheStats();

  let autosaveTimer: number | undefined;
  const statusTimers = new Map<string, number>();

  function flashStatus(id: string, message: string) {
    const el = document.querySelector<HTMLElement>(`#${id}`);
    if (!el) return;
    el.textContent = message;
    window.clearTimeout(statusTimers.get(id));
    statusTimers.set(id, window.setTimeout(() => { el.textContent = ""; }, 1600));
  }

  async function autosave(rerender: boolean) {
    try {
      settings = readSettings(settings);
      await sendMessage({ type: "SAVE_SETTINGS", settings });
      flashStatus("status", t("btn_save") + " ✓");
      if (rerender) {
        render(settings, activeSection);
        void refreshCacheStats();
      }
    } catch (error) {
      flashStatus("status", String(error));
    }
  }

  let locSuggestTimer: number | undefined;
  let locSuggestSeq = 0;

  function hidLocSuggestions() {
    window.clearTimeout(locSuggestTimer);
    locSuggestSeq++;
    const list = document.getElementById("locNameSuggestions");
    if (list) { list.setAttribute("hidden", ""); list.innerHTML = ""; }
  }

  document.addEventListener("input", (event) => {
    const target = event.target as HTMLElement;
    if (target.id !== "newLocName") return;
    const input = target as HTMLInputElement;
    hidLocSuggestions();
    const query = input.value.trim();
    if (query.length < 3) { hidLocSuggestions(); return; }
    const seq = ++locSuggestSeq;
    locSuggestTimer = window.setTimeout(async () => {
      try {
        const response = await sendMessage({ type: "GEOCODE_SUGGESTIONS", query });
        if (seq !== locSuggestSeq) return;
        const geocodes = "geocodes" in response ? response.geocodes : [];
        const list = document.getElementById("locNameSuggestions");
        if (!list) return;
        if (geocodes.length === 0) { hidLocSuggestions(); return; }
        list.innerHTML = geocodes.map((item) =>
          `<li><button type="button" data-name="${esc(item.displayName)}" data-lat="${item.coordinates.lat}" data-lng="${item.coordinates.lng}">${esc(item.displayName)}</button></li>`
        ).join("");
        list.removeAttribute("hidden");
      } catch { if (seq === locSuggestSeq) hidLocSuggestions(); }
    }, 600);
  });

  document.addEventListener("click", (event) => {
    const suggestBtn = (event.target as HTMLElement).closest<HTMLButtonElement>("#locNameSuggestions button[data-name]");
    if (suggestBtn) {
      event.preventDefault();
      const nameInput = document.getElementById("newLocName") as HTMLInputElement | null;
      const coordsInput = document.getElementById("newLocCoords") as HTMLInputElement | null;
      if (nameInput) nameInput.value = suggestBtn.dataset.name ?? "";
      if (coordsInput) coordsInput.value = `${suggestBtn.dataset.lat},${suggestBtn.dataset.lng}`;
      hidLocSuggestions();
      return;
    }
    if (!(event.target as HTMLElement).closest("#newLocName, #locNameSuggestions")) hidLocSuggestions();
  });

  document.addEventListener("keydown", (event) => {
    if ((event.target as HTMLElement).id === "newLocName"
      && handleSuggestionKey(event, document.getElementById("locNameSuggestions"))) return;
    if (event.key === "Escape") hidLocSuggestions();
  });

  document.addEventListener("change", (event) => {
    const target = event.target as HTMLElement;
    if (!target) return;
    if (target.closest(".saved-location-edit, .saved-location-add")) return;
    if (target.id === "routeProvider") {
      const configuring = isFossgis(inputValue("routeProvider") as RouteOption);
      document.getElementById("communityFields")!.hidden = !configuring;
      document.getElementById("routingStatus")!.textContent = "";
      if (configuring) return;
    }
    if (target.dataset.sliderKey) {
      const key = target.dataset.sliderKey;
      const min = document.getElementById(`filter-range-${key}-min`) as HTMLSelectElement;
      const max = document.getElementById(`filter-range-${key}-max`) as HTMLSelectElement;
      if (Number(min.value) > Number(max.value)) {
        if (target.dataset.sliderBound === "min") max.value = min.value;
        else min.value = max.value;
      }
    }
    if (target.id === "language") {
      setLocale((target as HTMLSelectElement).value as Locale);
      void autosave(true);
      return;
    }
    if (target.id === "feature-galleryLightbox") {
      syncGalleryPreloadAvailability((target as HTMLInputElement).checked);
    }
    if (target.matches("input, select")) void autosave(false);
  });

  document.addEventListener("input", (event) => {
    const target = event.target as HTMLElement;
    if (!target) return;
    if (target.closest(".saved-location-edit, .saved-location-add")) return;
    if (target.id === "hoverDelay") {
      const display = document.getElementById("hoverDelayValue");
      if (display) display.textContent = formatDelay(Number((target as HTMLInputElement).value));
      window.clearTimeout(autosaveTimer);
      autosaveTimer = window.setTimeout(() => void autosave(false), 300);
      return;
    }
    if (target.id === "galleryPreloadCount") {
      const display = document.getElementById("galleryPreloadCountValue");
      if (display) display.textContent = formatCount(Number((target as HTMLInputElement).value));
      window.clearTimeout(autosaveTimer);
      autosaveTimer = window.setTimeout(() => void autosave(false), 300);
      return;
    }
    if (target.matches('input[type="number"], input[type="password"], input[type="text"]:not([data-edit-name]):not([data-edit-coords]):not(#newLocName):not(#newLocCoords)')) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = window.setTimeout(() => void autosave(false), 500);
    }
  });

  async function handleAction(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (!target) return;

    const navEl = target.closest<HTMLElement>("[data-nav]");
    if (navEl?.dataset.nav) {
      const next = navEl.dataset.nav as NavSection;
      if (next !== activeSection) {
        switchSection(next, activeSection);
        activeSection = next;
        setActiveSection(activeSection);
      }
      return;
    }

    const sortBtn = target.closest<HTMLElement>("[data-sort-grid] [data-sort-key]");
    if (sortBtn) {
      const key = sortBtn.dataset.sortKey ?? "";
      const dir: SortDir = key === settings.sort.key
        ? (settings.sort.dir === "asc" ? "desc" : "asc")
        : "asc";
      settings = { ...readSettings(settings), sort: { auto: checked("sortAuto"), key, dir } };
      await sendMessage({ type: "SAVE_SETTINGS", settings });
      const grid = document.querySelector<HTMLElement>("[data-sort-grid] .hikr-ext-sort-list");
      if (grid) grid.innerHTML = buildSortGridHtml(settings.sort.key, settings.sort.dir, true);
      flashStatus("status", t("btn_save") + " ✓");
      return;
    }

    if (target.id === "activateOnline") {
      const provider = inputValue("routeProvider") as RouteOption;
      if (!isFossgis(provider)) return;
      const status = document.getElementById("routingStatus")!;
      const granted = await chrome.permissions.request(routingPermission(provider));
      if (inputValue("routeProvider") !== provider) return;
      if (!granted) {
        status.textContent = t("routing_denied");
        return;
      }
      const next = readSettings(settings);
      next.provider.routeProvider = provider;
      await sendMessage({ type: "SAVE_SETTINGS", settings: next });
      settings = next;
      status.textContent = t("routing_enabled");
      return;
    }

    if (target.id === "verifyMapy") {
      const statusEl = document.querySelector("#mapyStatus")!;
      statusEl.textContent = t("mapy_checking");
      const ok = await verifyMapyKey(inputValue("mapyKey"));
      statusEl.textContent = ok ? t("mapy_valid") : t("mapy_invalid");
      if (!ok) {
        (document.getElementById("mapProvider") as HTMLSelectElement).value = "osm";
        await autosave(false);
      }
      return;
    }
    if (target.id === "save") {
      settings = await readSettingsWithMapValidation(settings);
      await sendMessage({ type: "SAVE_SETTINGS", settings });
      flashStatus("status", settings.provider.mapProvider === "mapy" ? t("saved_mapy_ok") : t("saved_osm"));
      void refreshCacheStats();
      return;
    }
    if (target.id === "clearCacheLocal") {
      await sendMessage({ type: "CLEAR_CACHE" });
      flashStatus("cacheLocalStatus", t("btn_clear_cache") + " ✓");
      void refreshCacheStats();
      return;
    }
    if (target.id === "clearRoutes") {
      await sendMessage({ type: "CLEAR_ROUTES" });
      flashStatus("cacheLocalStatus", t("label_clear_routes") + " ✓");
      void refreshCacheStats();
      return;
    }

    const deleteId = target.getAttribute("data-delete-location");
    if (deleteId) {
      const removed = settings.savedLocations.find((e) => e.id === deleteId);
      if (!removed) return;
      if (!confirm(t("saved_location_confirm_delete", { name: removed.name }))) return;
      const next = settings.savedLocations.filter((e) => e.id !== deleteId);
      const response = await sendMessage<{ settings: ExtensionSettings }>({ type: "SAVE_SAVED_LOCATIONS", savedLocations: next });
      settings = response.settings;
      render(settings, activeSection);
      void refreshCacheStats();
      return;
    }
    const editId = target.getAttribute("data-edit-location");
    if (editId) {
      const row = document.querySelector<HTMLElement>(`.saved-location-row[data-id="${CSS.escape(editId)}"]`);
      if (row) setRowMode(row, "edit");
      return;
    }
    const cancelId = target.getAttribute("data-cancel-location");
    if (cancelId) {
      const row = document.querySelector<HTMLElement>(`.saved-location-row[data-id="${CSS.escape(cancelId)}"]`);
      if (row) setRowMode(row, "view");
      return;
    }
    const saveId = target.getAttribute("data-save-location");
    if (saveId) {
      const row = document.querySelector<HTMLElement>(`.saved-location-row[data-id="${CSS.escape(saveId)}"]`);
      if (!row) return;
      const name = row.querySelector<HTMLInputElement>("[data-edit-name]")!.value.trim();
      const coords = row.querySelector<HTMLInputElement>("[data-edit-coords]")!.value;
      if (!name) { alert(t("saved_location_name_required")); return; }
      const normalized = parseCoords(coords);
      if (!normalized) { alert(t("saved_location_invalid")); return; }
      const duplicate = settings.savedLocations.find((e) => e.id !== saveId && e.name.toLowerCase() === name.toLowerCase());
      if (duplicate) { alert(t("saved_location_duplicate_name", { name })); return; }
      const next = settings.savedLocations.map((e) => e.id === saveId ? { ...e, name, coordinates: normalized } : e);
      const response = await sendMessage<{ settings: ExtensionSettings }>({ type: "SAVE_SAVED_LOCATIONS", savedLocations: next });
      settings = response.settings;
      render(settings, activeSection);
      void refreshCacheStats();
      return;
    }
    if (target.id === "addLocation") {
      const nameInput = document.getElementById("newLocName") as HTMLInputElement;
      const coordsInput = document.getElementById("newLocCoords") as HTMLInputElement;
      const name = nameInput.value.trim();
      const coords = coordsInput.value;
      if (!name) { alert(t("saved_location_name_required")); nameInput.focus(); return; }
      const normalized = parseCoords(coords);
      if (!normalized) { alert(t("saved_location_invalid")); coordsInput.focus(); return; }
      const duplicate = settings.savedLocations.find((e) => e.name.toLowerCase() === name.toLowerCase());
      if (duplicate) { alert(t("saved_location_duplicate_name", { name })); nameInput.focus(); return; }
      const entry: SavedLocation = { id: newLocationId(), name, coordinates: normalized, createdAt: Date.now() };
      const response = await sendMessage<{ settings: ExtensionSettings }>({ type: "SAVE_SAVED_LOCATIONS", savedLocations: [...settings.savedLocations, entry] });
      settings = response.settings;
      render(settings, activeSection);
      void refreshCacheStats();
      return;
    }
  }
  document.addEventListener("click", (event) => {
    void handleAction(event).catch((error) => flashStatus("status", String(error)));
  });
}

void boot();
