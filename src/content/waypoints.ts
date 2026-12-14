import { sendMessage } from "../shared/messages";
import { extractPizEntries, parseHtml, parseWaypointDocument } from "../shared/parser";
import { getWaypointId, normalizeHikrUrl } from "../shared/url";
import type { WaypointCacheRecord } from "../shared/types";
import { devLog, devWarn } from "../shared/dev-log";

function slugUrl(name: string | undefined, id: string): string {
  const slug = (name ?? "")
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");
  return `https://www.hikr.org/dir/${slug ? slug + "_" : ""}${id}`;
}

function buildPizWaypointRecords(source: string, waypointUrls: string[]): WaypointCacheRecord[] {
  const entries = extractPizEntries(source);
  if (entries.length === 0) return [];
  // Prefer the exact /dir/ URL from the page's anchors (keyed by the numeric id);
  // fall back to a synthesized slug URL for waypoints without an anchor.
  const urlById = new Map<string, string>();
  for (const url of waypointUrls) {
    const numeric = getWaypointId(url);
    if (numeric) urlById.set(numeric, normalizeHikrUrl(url));
  }
  // Round trips list waypoints twice (out and back) → dedupe by id.
  const byId = new Map<string, WaypointCacheRecord>();
  for (const piz of entries) {
    if (byId.has(piz.id)) continue;
    byId.set(piz.id, {
      id: piz.id,
      url: urlById.get(piz.id) ?? slugUrl(piz.name, piz.id),
      name: piz.name,
      coordinates: piz.coordinates,
      elevation: piz.elevation,
      parsedAt: Date.now(),
      missingFields: piz.name ? [] : ["name"]
    });
  }
  return [...byId.values()];
}

// Harvest waypoint coordinates/elevations from a tour's embedded `pizs` and store
// them in the waypoint cache. Works both on a live single-tour page and on tour
// HTML fetched while enriching a listing overlay.
export async function harvestPizWaypoints(source: string, waypointUrls: string[], label: string): Promise<number> {
  const records = buildPizWaypointRecords(source, waypointUrls);
  if (records.length === 0) return 0;
  let stored = 0;
  await Promise.all(records.map((record) =>
    sendMessage({ type: "PUT_CACHED_WAYPOINT", waypoint: record })
      .then(() => { stored++; })
      .catch((error) => devWarn("piz", "PUT_CACHED_WAYPOINT failed", record.id, error))
  ));
  devLog(
    "piz",
    `${stored} Wegpunkt(e) aus pizs gecached — ${label}`,
    records.map((r) => `#${r.id} ${r.name ?? "?"}${r.elevation != null ? ` ${r.elevation}m` : ""} → ${r.coordinates?.lat},${r.coordinates?.lng}`)
  );
  return stored;
}

async function loadOrFetchWaypoint(url: string, force: boolean): Promise<WaypointCacheRecord | undefined> {
  const id = getWaypointId(url);
  if (!force) {
    try {
      const { waypoint } = await sendMessage<{ waypoint: WaypointCacheRecord | undefined }>({ type: "GET_CACHED_WAYPOINT", id });
      if (waypoint?.coordinates) {
        devLog("enrich", "cache HIT waypoint", id);
        return waypoint;
      }
    } catch (error) {
      devWarn("enrich", "GET_CACHED_WAYPOINT failed", id, error);
    }
  }
  let html: string;
  try {
    const response = await sendMessage<{ html: string }>({ type: "FETCH_HIKR_PAGE", url });
    html = response.html;
  } catch (error) {
    devWarn("enrich", "FETCH_HIKR_PAGE waypoint failed", url, error);
    return undefined;
  }
  let waypoint: WaypointCacheRecord;
  try {
    waypoint = parseWaypointDocument(parseHtml(html, url), url);
  } catch (error) {
    devWarn("enrich", "parseWaypointDocument threw", url, error);
    return undefined;
  }
  if (!waypoint.coordinates) {
    devWarn("enrich", "waypoint not parseable, not caching", url);
    return waypoint;
  }
  try {
    await sendMessage({ type: "PUT_CACHED_WAYPOINT", waypoint });
  } catch (error) {
    devWarn("enrich", "PUT_CACHED_WAYPOINT failed", url, error);
  }
  return waypoint;
}

const pending = new Map<string, Promise<WaypointCacheRecord | undefined>>();

export function loadWaypoint(url: string, force = false): Promise<WaypointCacheRecord | undefined> {
  const key = getWaypointId(url);
  const current = pending.get(key);
  if (current) return current;
  const request = loadOrFetchWaypoint(url, force).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
