import { afterEach, expect, it, vi } from "vitest";
import { paginationFeature } from "../content/features/pagination";
import { DEFAULT_SETTINGS } from "../shared/settings";
import { detectPageContext, currentTourUrls } from "../shared/url";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("continues after preloading, keeps search filters, skips duplicates and stops at the last page", async () => {
  const url = "https://www.hikr.org/filter.php?act=filter&hi=500";
  const card = (id: number) => `<div class="content-list"><a href="/tour/post${id}.html">Tour</a></div>`;
  const pager = (skip: number) => `<div class="navigator"><a id="NextLink" href="?skip=${skip}&act=filter&hi=500">Vor</a></div>`;
  document.body.innerHTML = card(1) + pager(20);
  const fetchPage = vi.fn().mockResolvedValueOnce(new Response(card(2) + pager(40)))
    .mockResolvedValueOnce(new Response(card(2) + card(3)));
  vi.stubGlobal("fetch", fetchPage);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.callback([{ isIntersecting: true }]); }
    disconnect() {}
  });
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.search.extraPagesToLoad = 1;
  const page = detectPageContext(document, url);
  paginationFeature.run({ page, settings, root: document.body, log: vi.fn() });
  await vi.waitFor(() => expect(currentTourUrls(document, url)).toHaveLength(2));
  window.dispatchEvent(new Event("scroll"));
  await vi.waitFor(() => expect(currentTourUrls(document, url)).toHaveLength(3));
  expect(fetchPage.mock.calls.map(([link]) => link.search)).toEqual(["?skip=20&act=filter&hi=500", "?skip=40&act=filter&hi=500"]);
  expect(document.querySelector(".hikr-ext-load-more")).toBeNull();
});
