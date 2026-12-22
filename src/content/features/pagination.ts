import { t } from "../../shared/i18n";
import { collectHikrTourUrls, mainListingCards } from "../../shared/url";
import type { HikrFeature } from "../feature-types";
import { fetchHikrPage } from "../hikr-page";
import { findAuthorFooter } from "../listing-dom";
import { EVT_TOURS_APPENDED, beginWork, endWork } from "../pipeline-status";

const LOAD_AHEAD_PX = 600;

export function nextPage(doc: Document, pageUrl: string): string | undefined {
  const current = new URL(pageUrl);
  const explicit = doc.querySelector("#NextLink[href]") ?? doc.querySelector("a[rel~=next][href]");
  const links = explicit ? [explicit] : doc.querySelectorAll(".navigator a[href]");
  for (const link of links) {
    const next = new URL(link.getAttribute("href")!, current);
    if (next.origin !== current.origin) continue;
    if (next.searchParams.has("skip")) {
      if (Number(next.searchParams.get("skip")) <= Number(current.searchParams.get("skip"))) continue;
    } else if (!explicit) continue;
    return next.href;
  }
}

function listingItems(doc: Document, compact: boolean): HTMLElement[] {
  return compact
    ? [...doc.querySelectorAll<HTMLElement>("#contentmain_swiss li")].filter(li => li.querySelector('a[href*="/tour/post"]'))
    : mainListingCards(doc);
}

function updatePager(doc: Document, pageUrl: string) {
  const pager = document.querySelector("#NextLink")?.closest(".navigator");
  if (!pager) return;
  const replacement = doc.querySelector(".navigator");
  if (!replacement) return pager.remove();
  for (const link of replacement.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    link.href = new URL(link.getAttribute("href")!, pageUrl).href;
  }
  pager.replaceWith(replacement);
}

function appendTours(doc: Document, pageUrl: string, button: HTMLElement, seen: Set<string>, compactList?: HTMLElement): string[] {
  const fragment = document.createDocumentFragment();
  const added: string[] = [];
  for (const item of listingItems(doc, Boolean(compactList))) {
    const [url] = collectHikrTourUrls(item, pageUrl);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    added.push(url);
    const footer = compactList ? undefined : findAuthorFooter(item);
    fragment.append(item);
    if (footer) fragment.append(footer);
  }
  fragment.querySelectorAll("script, style").forEach((el) => el.remove());
  if (compactList) compactList.append(fragment);
  else button.before(fragment);
  return added;
}

export const paginationFeature: HikrFeature = {
  id: "searchPaginationLoader",
  title: "Tour pagination",
  matchesPage: (page) => page.isTopFrame && page.pageType !== "tour" &&
    (page.hasListings || page.pageType === "tourList"),
  run({ page, settings, log }) {
    let next = nextPage(document, page.url);
    if (!next || document.querySelector(".hikr-ext-load-more")) return;
    const compact = !page.hasListings;
    const items = listingItems(document, compact);
    const last = items.at(-1);
    if (!last) return;

    const seen = new Set(items.flatMap(item => collectHikrTourUrls(item, page.url).slice(0, 1)));
    const visited = new Set([page.url]);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hikr-ext-load-more";
    button.setAttribute("aria-live", "polite");
    button.textContent = t("pagination_more");
    const compactList = compact ? last.parentElement! : undefined;
    const tail = compactList ?? findAuthorFooter(last) ?? last;
    tail.after(button);

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void load(1);
    }, { rootMargin: "0px 0px " + LOAD_AHEAD_PX + "px" });
    // Re-arm only on user movement. A strict filter can hide a whole page.
    const arm = () => observer.observe(button);
    const waitForScroll = () => window.addEventListener("scroll", arm, { once: true, passive: true });

    async function load(count: number) {
      if (button.disabled || !next) return;
      window.removeEventListener("scroll", arm);
      observer.disconnect();
      button.disabled = true;
      button.textContent = t("pagination_loading");
      beginWork("pagination");
      try {
        for (let i = 0; i < count && next; i++) {
          const url: string = next;
          const html = await fetchHikrPage(url);
          const doc = new DOMParser().parseFromString(html, "text/html");
          const following = nextPage(doc, url);
          const tourUrls = appendTours(doc, url, button, seen, compactList);
          // A page of known tours is fine as long as another page follows.
          if (!tourUrls.length && !following) {
            button.textContent = t("pagination_retry");
            return;
          }
          visited.add(url);
          next = following && !visited.has(following) ? following : undefined;
          updatePager(doc, url);
          if (!tourUrls.length) continue;
          document.dispatchEvent(new CustomEvent(EVT_TOURS_APPENDED, { detail: { tourUrls } }));
          log(t("pagination_added", { count: tourUrls.length }));
        }
        if (!next) button.remove();
        else {
          button.textContent = t("pagination_more");
          waitForScroll();
        }
      } catch {
        button.textContent = t("pagination_retry");
      } finally {
        button.disabled = false;
        endWork("pagination");
      }
    }

    button.addEventListener("click", () => void load(1));
    const prefetch = page.pageType === "home" ? settings.search.homePagesToLoad - 1
      : page.pageType === "searchResults" ? settings.search.extraPagesToLoad : 0;
    if (prefetch > 0) void load(prefetch);
    else waitForScroll();
  }
};
