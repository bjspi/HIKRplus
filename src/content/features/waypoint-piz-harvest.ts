import { harvestPizWaypoints } from "../waypoints";
import type { HikrFeature } from "../feature-types";

// Collect inline scripts that carry the minimap's `pizs.push({...})` waypoint data.
function collectPizSource(): string {
  let source = "";
  for (const script of document.querySelectorAll("script:not([src])")) {
    const text = script.textContent;
    if (text && text.includes("pizs.push(")) source += text + "\n";
  }
  return source;
}

export const waypointPizHarvestFeature: HikrFeature = {
  // Reuses the tour-details enrichment toggle — no separate setting required.
  id: "tourDetailsEnrichment",
  title: "Waypoint Coordinate Harvest",
  matchesPage: (context) => context.pageType === "tour",
  async run(context) {
    await harvestPizWaypoints(collectPizSource(), context.page.waypointUrls, "Einzeltour (Live)");
  }
};
