import { getTourId } from "../shared/url";
import { sendMessage } from "../shared/messages";
import { devLog, devWarn } from "../shared/dev-log";
import { parseHtml, parseTourDocument } from "../shared/parser";
import type { TourCacheRecord, WaypointCacheRecord } from "../shared/types";
import { harvestPizWaypoints, loadWaypoint } from "./waypoints";

function tourLooksParseable(tour: TourCacheRecord, html: string): boolean {
  if (tour.title) return true;
  if (tour.waypointUrls.length > 0) return true;
  if (tour.publishedBy) return true;
  if (tour.tourDuration || tour.heightGain || tour.routeLength) return true;
  return /class=["']?fiche_rando_b["']?|id=["']?fiche["']?/i.test(html);
}

async function loadOrFetchTour(url: string, force: boolean): Promise<TourCacheRecord | undefined> {
  const id = getTourId(url);
  if (!force) {
    try {
      const { tour } = await sendMessage<{ tour: TourCacheRecord | undefined }>({ type: "GET_CACHED_TOUR", id });
      if (tour) {
        devLog("enrich", "cache HIT tour", id, { missing: tour.missingFields });
        return tour;
      }
    } catch (error) {
      devWarn("enrich", "GET_CACHED_TOUR failed", id, error);
    }
  }
  let html: string;
  try {
    const response = await sendMessage<{ html: string }>({ type: "FETCH_HIKR_PAGE", url });
    html = response.html;
  } catch (error) {
    devWarn("enrich", "FETCH_HIKR_PAGE tour failed", url, error);
    return undefined;
  }
  let tour: TourCacheRecord;
  try {
    tour = parseTourDocument(parseHtml(html, url), url);
  } catch (error) {
    devWarn("enrich", "parseTourDocument threw", url, error);
    return undefined;
  }
  if (!tourLooksParseable(tour, html)) {
    devWarn("enrich", "tour not parseable, not caching", url, { missing: tour.missingFields });
    return undefined;
  }
  devLog("enrich", "parsed tour", url, {
    title: tour.title,
    duration: tour.tourDuration,
    gain: tour.heightGain,
    loss: tour.heightLoss,
    length: tour.routeLength,
    maxElev: tour.maxElevation,
    waypoints: tour.waypoints.length,
    geodata: tour.geodataCount,
    missing: tour.missingFields
  });
  // Harvest waypoint coordinates from the tour's embedded `pizs` — this also covers
  // tours enriched from a listing overlay, not just live single-tour pages. Awaited
  // so the waypoint cache is populated before the start-waypoint lookup below, which
  // then hits the cache instead of firing a per-waypoint request.
  await harvestPizWaypoints(html, tour.waypointUrls, tour.title ?? url);
  try {
    await sendMessage({ type: "PUT_CACHED_TOUR", tour });
  } catch (error) {
    devWarn("enrich", "PUT_CACHED_TOUR failed", url, error);
  }
  return tour;
}

export const ENRICH_CONCURRENCY = 4;
const pending = new Map<string, Promise<TourCacheRecord | undefined>>();

export function loadTour(url: string, force = false): Promise<TourCacheRecord | undefined> {
  const id = getTourId(url);
  const current = pending.get(id);
  if (current) return current;
  const request = loadOrFetchTour(url, force).finally(() => pending.delete(id));
  pending.set(id, request);
  return request;
}

// Read-only consumers must leave rendered details, open waypoints and route pills intact.
export async function loadTours(urls: string[], withWaypoints: boolean, concurrency = ENRICH_CONCURRENCY) {
  const tours: TourCacheRecord[] = [];
  const waypoints = new Map<string, WaypointCacheRecord>();
  let next = 0;
  async function worker() {
    while (next < urls.length) {
      const index = next++;
      const tour = await loadTour(urls[index]);
      if (!tour) continue;
      tours[index] = tour;
      if (!withWaypoints || !tour.startWaypointUrl) continue;
      const waypoint = await loadWaypoint(tour.startWaypointUrl);
      if (waypoint) waypoints.set(waypoint.id, waypoint);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));
  return { tours: tours.filter(Boolean), waypoints: [...waypoints.values()] };
}
