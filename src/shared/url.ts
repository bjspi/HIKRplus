import type { PageContext, PageType } from "./types";

const TOUR_RE = /^https:\/\/www\.hikr\.org\/tour\/post\d+\.html(?:[?#]|$)/i;
const WAYPOINT_RE = /^https:\/\/www\.hikr\.org\/dir\/(?!tag\/?$)[^/"'?#\s]+\/?$/i;
const REGION_RE = /^\/region\d+\.html$/i;
// Any path ending in /tour/ is a tour listing — the global list (/tour/), a region's
// list (/region1179/tour/), a user's list (/leute/…/tour/), incl. ?skip= pagination.
// Single tours (/tour/postN.html) are matched earlier and never reach this.
const TOUR_LIST_RE = /\/tour\/?$/i;

export function absoluteUrl(value: string, base = location.href): string {
  return new URL(value, base).href;
}

export function normalizeHikrUrl(value: string): string {
  const url = new URL(value, "https://www.hikr.org/");
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/$/, "");
}

export function getTourId(url: string): string {
  return normalizeHikrUrl(url).match(/post(\d+)\.html/i)?.[1] ?? normalizeHikrUrl(url);
}

export function getWaypointId(url: string): string {
  const slug = normalizeHikrUrl(url).split("/dir/")[1]?.replace(/\//g, "");
  if (!slug) return normalizeHikrUrl(url);
  // hikr's numeric place id (piz_id) is the stable identity and always ends the
  // slug (e.g. /dir/Berggasthof_Oytalhaus_11039 → 11039). Key the waypoint cache
  // by it so harvested `pizs` and fetched pages share the same record.
  return slug.match(/(\d+)$/)?.[1] ?? slug;
}

/** The place behind a /dir/ page or one of its subpages such as /dir/Name_123/tour/. */
export function poiUrl(href: string): string | undefined {
  const [, section, place] = new URL(href).pathname.split("/");
  const last = place?.at(-1) ?? "";
  return section === "dir" && last >= "0" && last <= "9" ? `https://www.hikr.org/dir/${place}` : undefined;
}

export function isTourUrl(url: string): boolean {
  return TOUR_RE.test(url);
}

export function isWaypointUrl(url: string): boolean {
  return WAYPOINT_RE.test(url);
}

export function mainListingCards(root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(".content-list")]
    .filter((card) => !card.closest(".menu_right, #menu_rs_swiss"));
}

function collectUrls(root: ParentNode, baseUrl: string, matches: (href: string) => boolean, visibleListingsOnly = false): string[] {
  const urls = new Set<string>();
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (visibleListingsOnly) {
      const card = anchor.closest(".content-list");
      if (!card || card.closest(".menu_right, #menu_rs_swiss") ||
          card.matches(".hikr-ext-listing-filter-hidden, .hikr-ext-listing-filter-fade")) continue;
    }
    try {
      const url = normalizeHikrUrl(absoluteUrl(anchor.getAttribute("href")!, baseUrl));
      if (matches(url)) urls.add(url);
    } catch {
      // Ignore malformed page links.
    }
  }
  return [...urls];
}

export function collectHikrTourUrls(root: ParentNode, baseUrl = location.href): string[] {
  return collectUrls(root, baseUrl, isTourUrl);
}

export function collectVisibleListingTourUrls(root: ParentNode, baseUrl = location.href): string[] {
  return collectUrls(root, baseUrl, isTourUrl, true);
}

export function currentTourUrls(root: ParentNode = document, baseUrl = location.href): string[] {
  return mainListingCards(root).length ? collectVisibleListingTourUrls(root, baseUrl) : collectHikrTourUrls(root, baseUrl);
}

export function collectHikrWaypointUrls(root: ParentNode, baseUrl = location.href): string[] {
  return collectUrls(root, baseUrl, isWaypointUrl);
}

// Pages where automatic drive-time routing is allowed. Single source of truth
// shared by the behavioral gate (routes.ts) and the panel UI (panel.ts) so the
// toggle and the auto path can never disagree.
const AUTO_ROUTE_PAGE_TYPES = new Set<PageType>(["searchResults", "tour", "waypoint"]);

export function isAutoRoutePageType(pageType: PageType): boolean {
  return AUTO_ROUTE_PAGE_TYPES.has(pageType);
}

export function detectPageType(url: URL, documentRef: Document): PageType {
  if (url.pathname.includes("/filter.php")) return url.search ? "searchResults" : "explore";
  if (/\/tour\/post\d+\.html/i.test(url.pathname)) return "tour";
  // A region's tour list (/region127/tour/, incl. ?skip= / ?post_sort_dir= pages)
  // is treated as a region listing so the "region" autoload setting governs it.
  if (/^\/region\d+\/tour\/?$/i.test(url.pathname)) return "region";
  // Favourite / curated lists (/list/6942/, incl. ?skip= pagination) are tour lists.
  if (/^\/list\/\d+\/?$/i.test(url.pathname)) return "tourList";
  if (TOUR_LIST_RE.test(url.pathname)) return "tourList";
  if (url.pathname.includes("/dir/")) return "waypoint";
  if (REGION_RE.test(url.pathname)) return "region";
  if (url.pathname === "/" || url.pathname === "/index.html") return "home";
  if (documentRef.querySelector("#new_gallery")) return "gallery";
  return "hikr";
}

export function detectPageContext(documentRef: Document, href = location.href): PageContext {
  const url = new URL(href);
  const pageType: PageType = detectPageType(url, documentRef);

  return {
    url: href,
    pageType,
    isTopFrame: window.top === window,
    tourUrls: collectHikrTourUrls(documentRef, href),
    waypointUrls: collectHikrWaypointUrls(documentRef, href),
    hasListings: mainListingCards(documentRef).length > 0,
    hasGallery: Boolean(documentRef.querySelector("#new_gallery")),
    hasExploreForm: Boolean(documentRef.querySelector('form[action*="filter.php"]'))
  };
}
