import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../shared/settings";
import { DEFAULT_LISTING_FILTER_STATE } from "../shared/listing-filter";
import { HIKE_FILTER_STEPS } from "../shared/difficulty";
import { detectPageContext } from "../shared/url";
import { outstanding } from "../content/pipeline-status";
import { openListingFilterMenu, prepareListingFilter } from "../content/features/listing-filter";
import { ensureEnrichmentPipeline } from "../content/features/tour-details";

const loadTour = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("../content/tour-data", () => ({ loadTour, ENRICH_CONCURRENCY: 4 }));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("fetches reports hidden by a saved grade filter only after the filter is relaxed", async () => {
  const card = (id: number, grade: string) => `<div class="content-list"><strong><a href="https://www.hikr.org/tour/post${id}.html">Tour</a></strong>
    <span title="Wandern Schwierigkeit">${grade}</span></div>`;
  document.body.innerHTML = card(1, "T2") + card(2, "T5") + '<div id="root"></div>';
  // Newer Node versions shadow jsdom's localStorage with an unusable global.
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key)
  });
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  localStorage.setItem("hikr.ext.listingFilter.state", JSON.stringify({
    ...DEFAULT_LISTING_FILTER_STATE, persist: true, version: 3,
    hikeMin: HIKE_FILTER_STEPS.findIndex((step) => step.label === "T4")
  }));
  const log = vi.fn();
  const context = {
    page: detectPageContext(document, "https://www.hikr.org/filter.php?a=1"),
    settings: structuredClone(DEFAULT_SETTINGS), root: document.querySelector<HTMLElement>("#root")!, log
  };
  const fetched = () => loadTour.mock.calls.map(([url]) => url.match(/post(\d+)/)[1]);

  prepareListingFilter(context);
  ensureEnrichmentPipeline(context);
  await vi.waitFor(() => expect(outstanding()).toBe(0));
  expect(fetched()).toEqual(["2"]);

  openListingFilterMenu(context);
  expect(fetched()).toEqual(["2"]);
  expect(document.querySelector(".hikr-ext-filter-empty")).toBeNull();
  const lowest = document.querySelector<HTMLInputElement>('[data-hikr-filter="hike-min"]')!;
  lowest.value = lowest.max;
  lowest.dispatchEvent(new Event("input", { bubbles: true }));
  document.querySelector<HTMLElement>(".hikr-ext-filter-empty button")!.click();
  expect(document.querySelector(".hikr-ext-filter-empty")).toBeNull();
  await vi.waitFor(() => expect(outstanding()).toBe(0));
  expect(fetched()).toEqual(["2", "1"]);
});
