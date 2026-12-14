import { collectHikrTourUrls, getWaypointId, mainListingCards } from "../../shared/url";
import { devLog, devWarn } from "../../shared/dev-log";
import { t } from "../../shared/i18n";
import { loadTour, ENRICH_CONCURRENCY } from "../tour-data";
import type { ExtensionSettings, TourCacheRecord, WaypointCacheRecord } from "../../shared/types";
import { detailHtml, ensureTourPlaceholder, findTourContainer } from "../dom";
import { writeTourSortData } from "../sort-data";
import { EVT_TOUR_READY, EVT_TOURS_APPENDED, beginWork, endWork, type TourReadyDetail } from "../pipeline-status";
import { loadWaypoint } from "../waypoints";
import type { FeatureContext, HikrFeature } from "../feature-types";

function reserveTourPlaceholders(tourUrls: string[]): void {
  for (const url of tourUrls) {
    const parent = findTourContainer(url);
    if (parent) ensureTourPlaceholder(parent, url);
  }
}

function renderTourInto(tour: TourCacheRecord, waypoint: WaypointCacheRecord | undefined, settings: ExtensionSettings): void {
  const parent = findTourContainer(tour.url);
  if (!parent) {
    devWarn("render", "no container for", tour.url);
    return;
  }
  const details = ensureTourPlaceholder(parent, tour.url);
  if (!waypoint && parent.classList.contains("content-list")) writeTourSortData(parent, tour);
  const inline = details.classList.contains("hikr-ext-tour-inline");
  if (!waypoint || (settings.ui.waypointGmapsLinks && !inline)) {
    const open = details.querySelector("details[open]");
    details.innerHTML = detailHtml(tour, waypoint, settings, inline);
    if (open) details.querySelector("details")?.replaceWith(open);
  }
  details.classList.remove("hikr-ext-tour-pending");
  details.dataset.tourId = tour.id;
  details.dataset.waypointId = tour.startWaypointUrl ? getWaypointId(tour.startWaypointUrl) : "";
  if (!inline && waypoint?.coordinates) {
    details.dataset.lat = String(waypoint.coordinates.lat);
    details.dataset.lng = String(waypoint.coordinates.lng);
    // Waypoint coordinates are now known → let the routing feature compute this
    // tour's driving time immediately, without waiting for the rest of the page.
    const readyDetail: TourReadyDetail = { detail: details, tourUrl: tour.url, target: waypoint.coordinates };
    document.dispatchEvent(new CustomEvent(EVT_TOUR_READY, { detail: readyDetail }));
  }
  devLog("render", "tour", tour.id, { withWaypoint: Boolean(waypoint), missing: tour.missingFields });
}

const enrichmentSeen = new Set<string>();
const enrichmentQueue: string[] = [];
let enrichmentActive = 0;
let loaded = 0;

function pumpEnrichment(context: FeatureContext): void {
  while (enrichmentActive < ENRICH_CONCURRENCY && enrichmentQueue.length > 0) {
    const url = enrichmentQueue.shift();
    if (!url) return;
    enrichmentActive++;
    void enrichOne(url, false, context.settings).then((success) => {
      if (success) loaded++;
    }).catch((error) => devWarn("enrich", "tour load failed", error)).finally(() => {
      enrichmentActive--;
      endWork("enrich");
      if (!enrichmentActive && !enrichmentQueue.length) {
        context.log(t("tourdetails_loaded", { loaded, total: enrichmentSeen.size }));
      }
      pumpEnrichment(context);
    });
  }
}

function enqueueTours(urls: string[], context: FeatureContext): void {
  let added = 0;
  for (const url of urls) {
    const norm = url.replace(/\/$/, "");
    if (enrichmentSeen.has(norm)) continue;
    enrichmentSeen.add(norm);
    enrichmentQueue.push(url);
    added++;
  }
  beginWork("enrich", added);
  if (added > 0) devLog("enrich", "enqueued", { added, queueLength: enrichmentQueue.length });
  pumpEnrichment(context);
}

async function enrichOne(url: string, force: boolean, settings: ExtensionSettings): Promise<boolean> {
  const tour = await loadTour(url, force);
  if (!tour) {
    findTourContainer(url)?.querySelector(".hikr-ext-tour-pending")?.remove();
    return false;
  }
  try {
    renderTourInto(tour, undefined, settings);
  } catch (error) {
    devWarn("render", "first pass failed", url, error);
  }
  if (!tour.startWaypointUrl) return true;
  const waypoint = await loadWaypoint(tour.startWaypointUrl, force);
  if (waypoint) {
    try {
      renderTourInto(tour, waypoint, settings);
    } catch (error) {
      devWarn("render", "second pass failed", url, error);
    }
  }
  return true;
}

export async function enrichVisibleTours(tourUrls: string[], force: boolean, settings: ExtensionSettings): Promise<void> {
  let index = 0;
  async function worker() {
    while (index < tourUrls.length) await enrichOne(tourUrls[index++], force, settings);
  }
  await Promise.all(Array.from({ length: Math.min(ENRICH_CONCURRENCY, tourUrls.length) }, worker));
}

function autoloadAllowed(pageType: string, settings: { tourDetailsAutoload: Record<string, boolean> }): boolean {
  if (pageType === "tour") return false;
  const key = pageType in settings.tourDetailsAutoload ? pageType : undefined;
  return key ? Boolean(settings.tourDetailsAutoload[key]) : false;
}

let pipelineStarted = false;

// Idempotent: starts background enrichment for the initial tours and keeps enriching
// pages added later by the pagination loader. Callable from several features (auto
// details, auto routes, auto sort) — the first call wins, the rest are no-ops.
export function ensureEnrichmentPipeline(context: FeatureContext): void {
  if (pipelineStarted) return;
  pipelineStarted = true;
  const urls = context.page.hasListings
    ? [...new Set(mainListingCards().flatMap((card) => collectHikrTourUrls(card, context.page.url)))]
    : context.page.tourUrls;
  reserveTourPlaceholders(urls);
  enqueueTours(urls, context);
  document.addEventListener(EVT_TOURS_APPENDED, (event) => {
    const detail = (event as CustomEvent<{ tourUrls: string[] }>).detail;
    if (!detail?.tourUrls?.length) return;
    reserveTourPlaceholders(detail.tourUrls);
    enqueueTours(detail.tourUrls, context);
  });
}

export const tourDetailsFeature: HikrFeature = {
  id: "tourDetailsEnrichment",
  title: "Tour Details Enrichment",
  matchesPage: (context) => context.tourUrls.length > 0,
  run(context) {
    const { page, settings, log } = context;
    if (!autoloadAllowed(page.pageType, settings)) {
      log(t("autoload_off_for", { page: page.pageType }));
      return;
    }
    ensureEnrichmentPipeline(context);
    log(t("tourdetails_loaded", { loaded, total: enrichmentSeen.size }));
  }
};
