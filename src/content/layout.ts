import type { ExtensionSettings } from "../shared/types";
import { detectPageType } from "../shared/url";

const LAYOUT_KEY = "hikr.ext.layout";
const NAV_TOP_KEY = "hikr.ext.tourNavTop";
const DEFAULT_LAYOUT = { wide: true, theme: true, presets: true, locations: true, details: true };

// Reserve the same space for the floating tools as on the previous report.
export function positionTourNavigation(top: number): void {
  const root = document.documentElement;
  const value = Math.ceil(top) + "px";
  if (root.style.getPropertyValue("--hikr-nav-top") === value) return;
  root.style.setProperty("--hikr-nav-top", value);
  try { localStorage.setItem(NAV_TOP_KEY, String(Math.ceil(top))); } catch { /* storage disabled */ }
}

function cachedLayout(): typeof DEFAULT_LAYOUT {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (raw) return { ...DEFAULT_LAYOUT, ...JSON.parse(raw) };
    return { ...DEFAULT_LAYOUT, wide: localStorage.getItem("hikr-ext-wide-layout") !== "false" };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

// Keep the first paint synchronous, even when the background worker is asleep.
export function applyLayout(settings?: ExtensionSettings): void {
  const path = location.pathname;
  if (path.startsWith("/gallery/photo") || path === "/edit_rando.php") return;
  const layout = settings ? {
    wide: settings.ui.wideLayout,
    theme: settings.features.siteStyles,
    presets: settings.features.exploreFormRestore,
    locations: settings.features.exploreFormRestore && settings.features.savedLocations,
    details: settings.features.tourDetailsEnrichment && settings.tourDetailsAutoload.searchResults
  } : cachedLayout();
  if (settings) {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch { /* storage disabled */ }
  }
  const classes = document.documentElement.classList;
  const page = detectPageType(new URL(location.href), document);
  const search = page === "searchResults" || page === "explore";
  const tour = page === "tour";
  if (tour && !settings) {
    try {
      const top = Number(localStorage.getItem(NAV_TOP_KEY));
      if (top > 0 && top < window.innerHeight) {
        document.documentElement.style.setProperty("--hikr-nav-top", top + "px");
      }
    } catch { /* use CSS defaults */ }
  }
  classes.toggle("hikr-ext-wide-layout", layout.wide);
  classes.toggle("hikr-tour", layout.theme && tour);
  classes.toggle("hikr-search", layout.theme && search);
  classes.toggle("hikr-reserve-details", page === "searchResults" && layout.details && !settings);
  classes.toggle("hikr-presets", search && layout.presets);
  classes.toggle("hikr-locations", search && layout.locations);
}
