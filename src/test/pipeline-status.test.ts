import { expect, it } from "vitest";
import { beginWork, endWork, isIdle, listingReady } from "../content/pipeline-status";

it("allows sorting by tour details while driving times are still loading", () => {
  beginWork("pagination");
  beginWork("enrich");
  endWork("enrich");
  expect(listingReady()).toBe(false);
  expect(isIdle()).toBe(false);
  beginWork("enrich");
  endWork("pagination");
  beginWork("route");
  endWork("enrich");
  expect(listingReady()).toBe(true);
  expect(isIdle()).toBe(false);
  endWork("route");
  expect(isIdle()).toBe(true);
});
