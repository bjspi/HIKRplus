import { FOSSGIS, isFossgis } from "../shared/fossgis";
import { escapeHtml as esc } from "../shared/html";
import { DEFAULT_SETTINGS } from "../shared/settings";
import { FILTER_OPTIONS, resolveFilterVisibility, resolveFilterSliderRanges, SLIDER_SCALES, type SliderKey } from "../shared/filter-settings";
import { buildSortGridHtml } from "../shared/sort";
import { SNOW_REPORT_START } from "../shared/snow-report";
import { LOCALES, t } from "../shared/i18n";
import type { ExtensionSettings, FeatureSettings, TourListPageType } from "../shared/types";

export const FEATURE_KEYS_GENERAL: (keyof FeatureSettings)[] = [
  "galleryLightbox",
  "exploreFormRestore",
  "searchPaginationLoader",
  "excelExport",
  "hoverPreview",
  "hoverPreviewGallery",
  "waypointListMapLinks",
  "siteStyles",
  "savedLocations"
];

export const FEATURE_KEYS_TOURDETAILS: (keyof FeatureSettings)[] = [
  "tourDetailsEnrichment",
  "routeTravelTimes",
  "miniMapProfileLoader",
  "startpointMap",
  "routeBuilder"
];

export const AUTOLOAD_KEYS: TourListPageType[] = ["home", "region", "tourList", "searchResults", "waypoint"];

export type NavSection = "features" | "provider" | "saved_locations" | "tourdetails" | "autoload" | "cache_location" | "search" | "sort" | "filters" | "diagnose";

export const NAV_SECTIONS: NavSection[] = [
  "features", "provider", "saved_locations", "tourdetails",
  "autoload", "cache_location", "search", "sort", "filters", "diagnose"
];

export interface CacheStatsData {
  tours: number;
  waypoints: number;
  routes: number;
  bytesInUse: number;
}

function navLabel(section: NavSection): string {
  const map: Record<NavSection, string> = {
    features: t("section_features"),
    provider: t("section_provider"),
    saved_locations: t("section_saved_locations"),
    tourdetails: t("section_tourdetails"),
    autoload: t("section_autoload"),
    cache_location: t("section_cache_location"),
    search: t("section_search"),
    sort: "Sortierung",
    filters: t("section_filters"),
    diagnose: t("section_diagnose")
  };
  return map[section];
}

function sliderRangeOptions(settings: ExtensionSettings, key: SliderKey): string {
  const range = resolveFilterSliderRanges(settings.filterSliderRanges)[key];
  return `<div class="filter-slider-bounds" role="group" aria-label="${esc(t(key === "hike" ? "filter_hike" : "filter_climb"))}">${(["min", "max"] as const).map((bound) => `
    <div class="field"><label for="filter-range-${key}-${bound}">${esc(t(bound === "min" ? "filter_slider_min" : "filter_slider_max"))}</label>
      <select id="filter-range-${key}-${bound}" data-slider-key="${key}" data-slider-bound="${bound}">
        ${SLIDER_SCALES[key].map((step) => `<option value="${step.value}" ${step.value === range[bound] ? "selected" : ""}>${step.label}</option>`).join("")}
      </select>
    </div>`).join("")}</div>`;
}

export function formatDelay(ms: number): string {
  if (ms <= 0) return t("label_hover_delay_instant");
  return `${(ms / 1000).toFixed(2).replace(/\.?0+$/, "")} s`;
}

export function formatCount(value: number): string {
  return String(Math.max(0, Math.min(10, Math.round(value))));
}

function formatFuelSetting(value: number): string {
  return value > 0 ? String(value).replace(".", ",") : "";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function cacheStatsHtml(stats: CacheStatsData): string {
  return `
    <div class="cache-stat-grid">
      <span>${esc(t("cache_stats", { tours: stats.tours, waypoints: stats.waypoints, routes: stats.routes }))}</span>
      <span class="muted">${stats.bytesInUse > 0 ? `ca. ${formatBytes(stats.bytesInUse)}` : ""}</span>
    </div>
  `;
}

function renderSavedLocations(settings: ExtensionSettings): string {
  const sorted = [...settings.savedLocations].sort((a, b) => a.name.localeCompare(b.name));
  const list = sorted.length === 0
    ? `<p class="muted">${esc(t("saved_location_no_entries"))}</p>`
    : sorted.map((entry) => `
        <div class="saved-location-row" data-id="${esc(entry.id)}" data-mode="view">
          <div class="saved-location-view">
            <strong>${esc(entry.name)}</strong>
            <span class="muted">${esc(entry.coordinates)}</span>
          </div>
          <div class="saved-location-edit" hidden>
            <input type="text" data-edit-name placeholder="${esc(t("saved_location_name_placeholder"))}" value="${esc(entry.name)}" />
            <input type="text" data-edit-coords placeholder="${esc(t("saved_location_coords_placeholder"))}" value="${esc(entry.coordinates)}" />
          </div>
          <div class="saved-location-actions">
            <button type="button" data-edit-location="${esc(entry.id)}">${esc(t("saved_location_edit"))}</button>
            <button type="button" data-save-location="${esc(entry.id)}" hidden>${esc(t("saved_location_save_changes"))}</button>
            <button type="button" data-cancel-location="${esc(entry.id)}" hidden>${esc(t("saved_location_cancel"))}</button>
            <button type="button" data-delete-location="${esc(entry.id)}">${esc(t("saved_location_delete"))}</button>
          </div>
        </div>
      `).join("");
  return `
    <p class="muted">${esc(t("section_saved_locations_hint"))}</p>
    <div class="saved-location-add">
      <div class="opt-suggest-wrap">
        <input type="text" id="newLocName" placeholder="${esc(t("saved_location_name_placeholder"))}" autocomplete="off" />
        <ul class="opt-suggest-list" id="locNameSuggestions" hidden></ul>
      </div>
      <input type="text" id="newLocCoords" placeholder="${esc(t("saved_location_coords_placeholder"))}" />
      <button type="button" class="btn" id="addLocation">${esc(t("saved_location_add"))}</button>
    </div>
    <div class="saved-location-list">${list}</div>
  `;
}

function renderAllPanels(settings: ExtensionSettings, activeSection: NavSection): string {
  const languageOptions = LOCALES.map(
    (e) => `<option value="${e.value}" ${settings.language === e.value ? "selected" : ""}>${e.label}</option>`
  ).join("");

  const galleryPreloadEnabled = settings.features.galleryLightbox;
  const galleryPreloadCount = settings.ui.galleryPreloadCount ?? DEFAULT_SETTINGS.ui.galleryPreloadCount;
  const galleryPreloadField = `
    <div class="field hikr-ext-option-subfield ${galleryPreloadEnabled ? "" : "is-disabled"}" data-gallery-preload-field aria-disabled="${galleryPreloadEnabled ? "false" : "true"}">
      <label for="galleryPreloadCount">${esc(t("label_gallery_preload_count"))} — <span id="galleryPreloadCountValue">${formatCount(galleryPreloadCount)}</span></label>
      <input id="galleryPreloadCount" type="range" min="0" max="10" step="1" value="${galleryPreloadCount}" style="width:100%;accent-color:var(--accent)" ${galleryPreloadEnabled ? "" : "disabled"} />
      <small>${esc(t("label_gallery_preload_count_hint"))}</small>
    </div>
  `;

  const featureToggles = (keys: (keyof FeatureSettings)[]) =>
    keys.map((key) => {
      const toggle = `
        <div class="toggle">
          <input id="feature-${key}" type="checkbox" ${settings.features[key] ? "checked" : ""} />
          <div>
            <label for="feature-${key}">${esc(t(`feature_${key}_title`))}</label>
            <small>${esc(t(`feature_${key}_desc`))}</small>
          </div>
        </div>
      `;
      return key === "galleryLightbox" ? `${toggle}${galleryPreloadField}` : toggle;
    }).join("");

  const autoloadToggles = AUTOLOAD_KEYS.map((key) => `
    <div class="toggle">
      <input id="autoload-${key}" type="checkbox" ${settings.tourDetailsAutoload[key] ? "checked" : ""} />
      <div><label for="autoload-${key}">${esc(t(`autoload_${key}`))}</label></div>
    </div>
  `).join("");

  const clusterKm = (settings.cache.locationClusterMeters / 1000).toFixed(1);

  const sections: Record<NavSection, string> = {
    features: `
      ${featureToggles(FEATURE_KEYS_GENERAL)}
    `,

    provider: `
      <div class="field">
        <label for="routeProvider">${esc(t("label_route_provider"))}</label>
        <select id="routeProvider">
          <option value="ors" ${settings.provider.routeProvider === "ors" ? "selected" : ""}>OpenRouteService</option>
          <option value="google" ${settings.provider.routeProvider === "google" ? "selected" : ""}>Google Routes</option>
          ${Object.entries(FOSSGIS).map(([id, host]) =>
            `<option value="${id}" ${settings.provider.routeProvider === id ? "selected" : ""}>${host.name} · FOSSGIS</option>`
          ).join("")}
          <option value="brouter" ${settings.provider.routeProvider === "brouter" ? "selected" : ""}>BRouter Web ↗ · ${esc(t("brouter_links"))}</option>
        </select>
      </div>
      <div id="communityFields" ${isFossgis(settings.provider.routeProvider) ? "" : "hidden"}>
        <div class="field">
          <small>${esc(t("routing_online_hint"))}</small>
          <div class="actions">
            <button type="button" class="btn" id="activateOnline">${esc(t("routing_enable"))}</button>
          </div>
          <small role="status" id="routingStatus"></small>
        </div>
      </div>
      <div class="field">
        <label for="mapProvider">${esc(t("label_map_provider"))}</label>
        <select id="mapProvider">
          <option value="osm" ${settings.provider.mapProvider === "osm" ? "selected" : ""}>OSM Standard</option>
          <option value="mapy" ${settings.provider.mapProvider === "mapy" ? "selected" : ""}>Mapy.com</option>
        </select>
      </div>
      <div class="field">
        <label for="orsKey">${esc(t("label_ors_key"))}</label>
        <input id="orsKey" type="password" autocomplete="off" value="${esc(settings.provider.apiKeys.ors ?? "")}" />
      </div>
      <div class="field">
        <label for="googleKey">${esc(t("label_google_key"))}</label>
        <input id="googleKey" type="password" autocomplete="off" value="${esc(settings.provider.apiKeys.google ?? "")}" />
      </div>
      <div class="field">
        <label for="mapyKey">${esc(t("label_mapy_key"))}</label>
        <input id="mapyKey" type="password" autocomplete="off" value="${esc(settings.provider.apiKeys.mapy ?? "")}" />
        <small id="mapyStatus">${esc(t("mapy_default"))}</small>
        <div class="actions">
          <button class="btn secondary" id="verifyMapy" type="button">${esc(t("label_verify_mapy"))}</button>
        </div>
      </div>
      <div class="field">
        <label for="fuelPricePerLitre">${esc(t("label_fuel_price"))}</label>
        <input id="fuelPricePerLitre" type="text" inputmode="decimal" placeholder="${esc(t("fuel_price_ph"))}" value="${esc(formatFuelSetting(settings.provider.fuelPricePerLitre))}" />
      </div>
      <div class="field">
        <label for="fuelConsumptionLPer100km">${esc(t("label_fuel_consumption"))}</label>
        <input id="fuelConsumptionLPer100km" type="text" inputmode="decimal" placeholder="${esc(t("fuel_consumption_ph"))}" value="${esc(formatFuelSetting(settings.provider.fuelConsumptionLPer100km))}" />
        <small>${esc(t("fuel_reactivity_hint"))}</small>
      </div>
    `,

    saved_locations: renderSavedLocations(settings),

    tourdetails: `
      ${featureToggles(FEATURE_KEYS_TOURDETAILS)}
      <div class="field">
        <label for="hoverDelay">${esc(t("label_hover_delay"))} — <span id="hoverDelayValue">${formatDelay(settings.ui.hoverPreviewDelay)}</span></label>
        <input id="hoverDelay" type="range" min="0" max="3000" step="250" value="${settings.ui.hoverPreviewDelay ?? 2000}" style="width:100%;accent-color:var(--accent)" />
        <small>${esc(t("label_hover_delay_hint"))}</small>
      </div>
      <div class="toggle">
        <input id="alwaysOpenMiniMaps" type="checkbox" ${settings.ui.alwaysOpenMiniMaps ? "checked" : ""} />
        <div>
          <label for="alwaysOpenMiniMaps">${esc(t("label_always_open_minimaps"))}</label>
          <small>${esc(t("label_always_open_minimaps_hint"))}</small>
        </div>
      </div>
      <div class="toggle">
        <input id="waypointGmapsLinks" type="checkbox" ${settings.ui.waypointGmapsLinks ? "checked" : ""} />
        <div>
          <label for="waypointGmapsLinks">${esc(t("label_waypoint_gmaps"))}</label>
          <small>${esc(t("label_waypoint_gmaps_hint"))}</small>
        </div>
      </div>
      <div class="field">
        <label for="externalMapProvider">${esc(t("label_external_map_provider"))}</label>
        <select id="externalMapProvider">
          <option value="nakarte" ${settings.ui.externalMapProvider === "nakarte" ? "selected" : ""}>nakarte.me</option>
          <option value="ppete" ${settings.ui.externalMapProvider === "ppete" ? "selected" : ""}>ppete (Hybrid map)</option>
          <option value="gmaps" ${settings.ui.externalMapProvider === "gmaps" ? "selected" : ""}>Google Maps</option>
          <option value="osm" ${settings.ui.externalMapProvider === "osm" ? "selected" : ""}>OpenStreetMap</option>
          <option value="openTopoMap" ${settings.ui.externalMapProvider === "openTopoMap" ? "selected" : ""}>OpenTopoMap</option>
          <option value="mapy" ${settings.ui.externalMapProvider === "mapy" ? "selected" : ""}>Mapy.cz</option>
          <option value="swisstopo" ${settings.ui.externalMapProvider === "swisstopo" ? "selected" : ""}>swisstopo</option>
          <option value="bergfex" ${settings.ui.externalMapProvider === "bergfex" ? "selected" : ""}>BergFex</option>
          <option value="custom" ${settings.ui.externalMapProvider === "custom" ? "selected" : ""}>Custom</option>
        </select>
        <small>${esc(t("label_external_map_provider_hint"))}</small>
      </div>
      <div class="field">
        <label for="externalMapZoom">${esc(t("label_external_map_zoom"))}</label>
        <input id="externalMapZoom" type="number" min="3" max="19" value="${settings.ui.externalMapZoom ?? 15}" />
      </div>
      <div class="field">
        <label for="externalMapCustom">${esc(t("label_external_map_custom"))}</label>
        <input id="externalMapCustom" type="text" placeholder="https://example.com/?lat={lat}&amp;lng={lng}&amp;z={zoom}" value="${esc(settings.ui.externalMapCustomTemplate ?? "")}" />
        <small>${esc(t("label_external_map_custom_hint"))}</small>
      </div>
    `,

    autoload: `
      <p class="muted">${esc(t("section_autoload_hint"))}</p>
      ${autoloadToggles}
    `,

    cache_location: `
      <div class="field">
        <label for="routeTtlDays">${esc(t("label_route_ttl"))}</label>
        <input id="routeTtlDays" type="number" min="1" max="90" value="${settings.cache.routeTtlDays}" />
        <div class="actions" style="margin-top:8px">
          <button class="btn secondary" id="clearRoutes" type="button">${esc(t("label_clear_routes"))}</button>
        </div>
      </div>
      <div class="field">
        <label for="clusterKm">${esc(t("label_cluster"))}</label>
        <input id="clusterKm" type="number" min="0.1" max="20" step="0.1" value="${clusterKm}" />
        <small>${esc(t("label_cluster_hint"))}</small>
      </div>
      <div class="field">
        <label for="fallbackStart">${esc(t("label_fallback_start"))}</label>
        <input id="fallbackStart" placeholder="47.654619,10.364131" value="${settings.location.fallbackStart ? `${settings.location.fallbackStart.lat},${settings.location.fallbackStart.lng}` : ""}" />
      </div>
      <div class="toggle">
        <input id="preferBrowserLocation" type="checkbox" ${settings.location.preferBrowserLocation ? "checked" : ""} />
        <div>
          <label for="preferBrowserLocation">${esc(t("label_prefer_browser"))}</label>
          <small>${esc(t("label_prefer_browser_hint"))}</small>
        </div>
      </div>
      <div class="cache-stats-section">
        <h3>${esc(t("label_cache_status"))}</h3>
        <div id="cacheStatsBlock" class="muted">${esc(t("cache_stats_placeholder"))}</div>
        <div class="actions" style="margin-top:8px">
          <button class="btn secondary" id="clearCacheLocal" type="button">${esc(t("btn_clear_cache"))}</button>
        </div>
        <p class="status" id="cacheLocalStatus"></p>
      </div>
    `,

    search: `
      <div class="field">
        <label for="language">${esc(t("label_language"))}</label>
        <select id="language">${languageOptions}</select>
      </div>
      <div class="toggle">
        <input id="wideLayout" type="checkbox" ${settings.ui.wideLayout ? "checked" : ""} />
        <div>
          <label for="wideLayout">${esc(t("label_wide_layout"))}</label>
          <small>${esc(t("label_wide_layout_hint"))}</small>
        </div>
      </div>
      <div class="field">
        <label for="extraPages">${esc(t("label_extra_pages"))}</label>
        <input id="extraPages" type="number" min="0" max="20" value="${settings.search.extraPagesToLoad}" />
      </div>
      <div class="field">
        <label for="homePages">${esc(t("label_home_pages"))}</label>
        <input id="homePages" type="number" min="1" max="20" value="${settings.search.homePagesToLoad}" />
        <small>${esc(t("label_home_pages_hint"))}</small>
      </div>
      <h3 style="margin:20px 0 8px;font-size:13px;color:var(--muted)">❄ Schneelagenrecherche</h3>
      <p><a href="${SNOW_REPORT_START}" target="_blank" rel="noopener noreferrer">Schneelagenbericht im Umkreis eines Ortes öffnen ↗</a></p>
      <div class="toggle">
        <input id="snowHighestPeakOnly" type="checkbox" ${settings.ui.snowHighestPeakOnly ? "checked" : ""} />
        <div>
          <label for="snowHighestPeakOnly">Nur höchsten Gipfel pro Bild anzeigen</label>
          <small>Ein Bild mit mehreren annotierten Gipfeln erscheint nur einmal – beim höchsten.</small>
        </div>
      </div>
    `,

    filters: `
      <p class="muted">${esc(t("section_filters_hint"))}</p>
      ${FILTER_OPTIONS.map(({ key, labelKey }) => `
        <div class="toggle">
          <input id="filter-visible-${key}" type="checkbox" ${resolveFilterVisibility(settings.filters)[key] ? "checked" : ""} />
          <div><label for="filter-visible-${key}">${esc(t(labelKey))}</label></div>
        </div>
        ${key === "hike" || key === "climb" ? sliderRangeOptions(settings, key) : ""}
      `).join("")}
      <p class="muted">${esc(t("filter_slider_hint"))}</p>
      <p class="muted">${esc(t("section_filters_note"))}</p>
    `,

    sort: `
      <p class="muted">Standardsortierung für die Trefferliste in Suchergebnissen. Dieselben Optionen wie im Overlay – ein Klick sortiert aufsteigend, ein erneuter Klick auf dasselbe Kriterium dreht auf absteigend (▲/▼).</p>
      <div class="toggle">
        <input id="sortAuto" type="checkbox" ${settings.sort.auto ? "checked" : ""} />
        <div>
          <label for="sortAuto">Automatisch sortieren</label>
          <small>Sortiert die Trefferliste automatisch, sobald alle Seiten geladen und – bei Fahrtzeit/Fahrtstrecke – alle Fahrzeiten berechnet sind. Bis dahin zeigt das Overlay einen Ladeindikator.</small>
        </div>
      </div>
      <div class="hikr-ext-sort-menu hikr-ext-sort-menu--options" data-sort-grid>
        <div class="hikr-ext-sort-head">Sortieren nach</div>
        <div class="hikr-ext-sort-list">${buildSortGridHtml(settings.sort.key, settings.sort.dir, true)}</div>
      </div>
    `,

    diagnose: `
      <div class="toggle">
        <input id="devLogging" type="checkbox" ${settings.dev?.consoleLogging ? "checked" : ""} />
        <div>
          <label for="devLogging">${esc(t("label_dev_logging"))}</label>
          <small>${esc(t("label_dev_logging_hint"))}</small>
        </div>
      </div>
      <div class="actions" style="margin-top:18px">
        <button class="btn" id="save">${esc(t("btn_save"))}</button>
      </div>
    `
  };

  return NAV_SECTIONS.map((section) => `
    <div class="panel-section" data-panel="${section}"${section !== activeSection ? ' hidden' : ''}>
      <h2 class="panel-title">${esc(navLabel(section))}</h2>
      ${sections[section]}
    </div>
  `).join("");
}

export function render(settings: ExtensionSettings, activeSection: NavSection) {
  const app = document.querySelector("#app")!;

  const navItems = NAV_SECTIONS.map((section) => `
    <button class="nav-item${section === activeSection ? " active" : ""}" data-nav="${section}" type="button">
      ${esc(navLabel(section))}
    </button>
  `).join("");

  app.innerHTML = `
    <div class="app-shell">
      <header class="hero">
        <img class="hero-logo-wide" src="${chrome.runtime.getURL("icons/hikr-logo-wide.png")}" alt="HIKR Enhancements" />
        <p class="hero-tagline">${esc(t("extension_tagline"))}</p>
      </header>
      <div class="options-layout">
        <nav class="options-sidebar">${navItems}</nav>
        <main class="options-main"><p class="status" role="status" id="status"></p>${renderAllPanels(settings, activeSection)}</main>
      </div>
    </div>
  `;
}
