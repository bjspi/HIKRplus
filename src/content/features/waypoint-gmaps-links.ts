import { loadWaypoint } from "../waypoints";
import { externalMapUrl } from "../../shared/external-map";
import type { ExtensionSettings, WaypointCacheRecord } from "../../shared/types";
import { isWaypointUrl, normalizeHikrUrl } from "../../shared/url";
import type { HikrFeature } from "../feature-types";

function appendLink(doc: Document, anchor: HTMLAnchorElement, href: string, title: string): void {
  if (anchor.nextElementSibling?.classList.contains("hikr-ext-gmaps-link")) return;
  const link = doc.createElement("a");
  link.className = "hikr-ext-gmaps-link hikr-ext-external-map-link";
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = title;
  link.innerHTML = '<span aria-hidden="true">↗</span>';
  anchor.insertAdjacentElement("afterend", link);
}

export async function annotateWaypointAnchors(root: Document | Element, settings: ExtensionSettings): Promise<number> {
  const doc = (root as Document).documentElement ? (root as Document) : ((root as Element).ownerDocument ?? document);
  const anchors = [...root.querySelectorAll<HTMLAnchorElement>('a[href*="/dir/"]')]
    .filter((anchor) => !anchor.closest("li.right_list")); // page menu, not a waypoint list
  const uniqueUrls = [...new Set(anchors.map((anchor) => normalizeHikrUrl(anchor.href)).filter(isWaypointUrl))];
  if (uniqueUrls.length === 0) return 0;
  const waypoints = new Map<string, WaypointCacheRecord>();
  let next = 0;
  async function worker(): Promise<void> {
    while (next < uniqueUrls.length) {
      const url = uniqueUrls[next++]!;
      const waypoint = await loadWaypoint(url);
      if (waypoint) waypoints.set(url, waypoint);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, uniqueUrls.length) }, worker));
  let added = 0;
  for (const anchor of anchors) {
    const waypoint = waypoints.get(normalizeHikrUrl(anchor.href));
    if (!waypoint?.coordinates) continue;
    const map = externalMapUrl(waypoint.coordinates, settings);
    if (anchor.nextElementSibling?.classList.contains("hikr-ext-gmaps-link")) continue;
    appendLink(doc, anchor, map.href, `In ${map.label} öffnen`);
    added++;
  }
  return added;
}

export const waypointGmapsLinksFeature: HikrFeature = {
  id: "siteStyles",
  title: "Waypoint GMaps Links",
  matchesPage: (context) => context.waypointUrls.length > 0,
  run({ settings }) {
    if (!settings.ui.waypointGmapsLinks) return;
    void annotateWaypointAnchors(document, settings).catch((error) => console.warn("HIKR map links", error));
  }
};
