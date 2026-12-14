import { expect, it } from "vitest";
import { beginWork, endWork, isIdle } from "../content/pipeline-status";

it("waits for pagination, details and drive times before sorting", () => {
  beginWork("pagination");
  beginWork("enrich");
  endWork("enrich");
  expect(isIdle()).toBe(false);
  beginWork("enrich");
  endWork("pagination");
  beginWork("route");
  endWork("enrich");
  expect(isIdle()).toBe(false);
  endWork("route");
  expect(isIdle()).toBe(true);
});
