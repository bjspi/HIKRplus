import { describe, expect, it } from "vitest";
import { currentTourUrls, collectHikrTourUrls, collectHikrWaypointUrls, getTourId, getWaypointId, isAutoRoutePageType, normalizeHikrUrl } from "../shared/url";

describe("url helpers", () => {
  it("normalizes URLs and removes query/hash/trailing slash", () => {
    expect(normalizeHikrUrl("https://www.hikr.org/dir/Test_123/?x=1#top")).toBe("https://www.hikr.org/dir/Test_123");
  });

  it("extracts tour and waypoint ids", () => {
    expect(getTourId("https://www.hikr.org/tour/post12345.html")).toBe("12345");
    expect(getWaypointId("https://www.hikr.org/dir/Test_123/")).toBe("123");
  });

  it("allows automatic routes on search, tour, and waypoint pages", () => {
    expect(isAutoRoutePageType("searchResults")).toBe(true);
    expect(isAutoRoutePageType("tour")).toBe(true);
    expect(isAutoRoutePageType("waypoint")).toBe(true);
    expect(isAutoRoutePageType("home")).toBe(false);
  });

  it("collects normalized HIKR tour and waypoint URLs from the current DOM", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <a href="/tour/post12345.html?x=1#top">Tour</a>
      <a href="https://www.hikr.org/tour/post12345.html">Duplicate</a>
      <a href="/dir/Test_123/?foo=bar">Waypoint</a>
      <a href="mailto:test@example.com">Mail</a>
    `;

    expect(collectHikrTourUrls(root, "https://www.hikr.org/filter.php")).toEqual(["https://www.hikr.org/tour/post12345.html"]);
    expect(collectHikrWaypointUrls(root, "https://www.hikr.org/filter.php")).toEqual(["https://www.hikr.org/dir/Test_123"]);
  });

});

it("includes appended results and excludes filtered listings, sidebar tours and unrelated links", () => {
  const root = document.createElement("main");
  root.innerHTML = [
    '<a href="/tour/post1.html">outside</a>',
    '<div class="menu_right"><div class="content-list"><a href="/tour/post2.html"></a></div></div>',
    '<div class="content-list hikr-ext-listing-filter-fade"><a href="/tour/post3.html"></a></div>',
    '<div class="hikr-ext-extra-page"><div class="content-list"><a href="/tour/post4.html#x"></a></div></div>'
  ].join("");
  expect(currentTourUrls(root, "https://www.hikr.org/")).toEqual(["https://www.hikr.org/tour/post4.html"]);
  root.querySelector(".hikr-ext-extra-page .content-list")!.classList.add("hikr-ext-listing-filter-hidden");
  expect(currentTourUrls(root, "https://www.hikr.org/")).toEqual([]);
});
