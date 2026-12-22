import { findCoordinates } from "../../shared/coordinates";
import { googleMapsUrl } from "../../shared/external-map";
import type { Coordinates } from "../../shared/types";
import type { HikrFeature } from "../feature-types";

const SKIP = 'a, script, style, textarea, select, button, [contenteditable], [class*="hikr-ext"], [id^="hikr-ext"]';
const LINK_ICON =
  '<svg aria-hidden="true" viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>';

function createLink(doc: Document, coordinates: Coordinates): HTMLAnchorElement {
  const link = doc.createElement("a");
  link.className = "hikr-ext-gmaps-link hikr-ext-coordinate-link";
  link.href = googleMapsUrl(coordinates);
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = "In Google Maps öffnen";
  link.setAttribute("aria-label", link.title);
  link.innerHTML = LINK_ICON;
  return link;
}

/** Add a Google Maps icon after each coordinate pair in the page text. */
export function linkCoordinates(root: HTMLElement): number {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) =>
    node.nodeType === Node.ELEMENT_NODE && (node as Element).matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  );
  // Compare node types: a preview frame has its own Element and Text classes.
  const texts: Text[] = [];
  while (walker.nextNode()) {
    if (walker.currentNode.nodeType === Node.TEXT_NODE) texts.push(walker.currentNode as Text);
  }
  let added = 0;
  for (const text of texts) {
    if ((text.nextSibling as Element | null)?.classList?.contains("hikr-ext-coordinate-link")) continue;
    // Insert from the end so earlier offsets stay valid.
    for (const match of findCoordinates(text.data).reverse()) {
      text.splitText(match.end).before(createLink(doc, match.coordinates));
      added++;
    }
  }
  return added;
}

export const coordinateLinksFeature: HikrFeature = {
  id: "siteStyles",
  title: "Coordinate Links",
  matchesPage: () => true,
  run({ settings }) {
    if (settings.ui.waypointGmapsLinks) linkCoordinates(document.body);
  }
};
