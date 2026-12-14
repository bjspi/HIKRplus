import { matrixRoute } from "../background/route-matrix";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../shared/settings";
import { parseCoordinateInput } from "../shared/coordinates";
import { routeCacheId, toRouteFailureCacheRecord, toRouteCacheRecord } from "../shared/route-cache";
import { sendMessage } from "../shared/messages";
import type { RouteRequest } from "../shared/types";
import { detectPageContext } from "../shared/url";
import { routesFeature } from "../content/features/routes";
import { EVT_TOUR_READY, outstanding } from "../content/pipeline-status";

vi.mock("../content/features/tour-details", () => ({ ensureEnrichmentPipeline: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const request: RouteRequest = {
  start: { lat: 47, lng: 8 }, target: { lat: 47.1, lng: 10.2 },
  provider: "ors", mode: "driving-car"
};

const result = { provider: request.provider, distanceMeters: 9000, durationSeconds: 900, distanceText: "9 km", durationText: "15min" };

it("uses the configured cluster for lookup and both cache record types", () => {
  const settings = { ...DEFAULT_SETTINGS, cache: { locationClusterMeters: 100, routeTtlDays: 2 } };
  const id = routeCacheId(request, settings);
  expect(id).not.toEqual(routeCacheId(request, DEFAULT_SETTINGS));
  const ok = toRouteCacheRecord(id, request, settings, result);
  const failure = toRouteFailureCacheRecord(id, request, settings, "unroutable");
  expect(ok.startCell).toMatch(/^100m:/);
  expect(id).toContain(ok.startCell);
  expect(failure.startCell).toEqual(ok.startCell);
});

it("does not mistake a street number and postal code for coordinates", () => {
  expect(parseCoordinateInput("Bahnhofstrasse 12, 8001 Zürich")).toBeUndefined();
  expect(parseCoordinateInput("47.1, 8")).toEqual({ lat: 47.1, lng: 8 });
});

it("propagates background errors to the UI", async () => {
  vi.stubGlobal("chrome", { runtime: { sendMessage: async () => ({ ok: false, error: "quota" }) } });
  await expect(sendMessage({ type: "SAVE_SETTINGS", settings: DEFAULT_SETTINGS })).rejects.toThrow("quota");
});

it("drops late results, stops routing on toggle-off and never falls back from an unknown address", async () => {
  vi.stubGlobal("localStorage", { setItem: vi.fn(), removeItem: vi.fn() });
  document.body.innerHTML = [
    '<input id="hikr-ext-route-start-input" value="47,8"><ul id="hikr-ext-route-start-suggestions"></ul>',
    '<input type="checkbox" id="hikr-ext-route-auto" checked>',
    '<div class="content-list"><div class="hikr-ext-tour-details" data-lat="47.1" data-lng="10.2"></div></div>'
  ].join("");
  const input = document.querySelector<HTMLInputElement>("#hikr-ext-route-start-input")!;
  const toggle = document.querySelector<HTMLInputElement>("#hikr-ext-route-auto")!;
  const detail = document.querySelector(".hikr-ext-tour-details")!;
  let finish!: (value: unknown) => void;
  const rpc = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ route: result }).mockResolvedValueOnce({ geocode: undefined });
  vi.stubGlobal("chrome", { runtime: { sendMessage: rpc } });
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.provider.apiKeys.ors = "test";
  settings.location = { fallbackStart: request.start, preferBrowserLocation: false };
  await routesFeature.run({ page: detectPageContext(document, "https://www.hikr.org/filter.php?q=1"), settings, root: document.body, log: vi.fn() });
  await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  input.value = "48,9";
  input.dispatchEvent(new Event("input"));
  input.dispatchEvent(new Event("change"));
  await vi.waitFor(() => expect(detail.textContent).toContain("9 km"));
  finish({ route: { ...result, distanceText: "old" } });
  await vi.waitFor(() => expect(outstanding()).toBe(0));
  expect(detail.textContent).not.toContain("old");
  toggle.click();
  document.dispatchEvent(new CustomEvent(EVT_TOUR_READY, { detail: { detail, target: request.target } }));
  await Promise.resolve();
  expect(rpc).toHaveBeenCalledTimes(2);
  input.value = "Unbekannt";
  input.dispatchEvent(new Event("input"));
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  toggle.click();
  await vi.waitFor(() => expect(outstanding()).toBe(0));
  expect(rpc).toHaveBeenCalledTimes(3);
  expect(rpc).toHaveBeenLastCalledWith({ type: "GEOCODE_LOCATION", query: "Unbekannt" });
  expect(document.querySelector("[data-hikr-drive-duration]")).toBeNull();
  toggle.click();
});

it("batches list destinations, converts Valhalla kilometres and keeps OSRM metres", async () => {
  const mock = vi.fn().mockResolvedValueOnce(Response.json({
    sources_to_targets: [[{ distance: 29.077, time: 2075 }, { distance: 11.516, time: 1458 }]]
  })).mockResolvedValueOnce(Response.json({ distances: [[28905.4]], durations: [[1729.8]] }));
  vi.stubGlobal("fetch", mock);
  vi.useFakeTimers();
  try {
    const results = Promise.all([
      matrixRoute("valhalla", request),
      matrixRoute("valhalla", { ...request, target: { lat: 46, lng: 9 } }),
      matrixRoute("osrm", request)
    ]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mock.mock.calls[0][0].searchParams.get("json")).targets).toEqual([
      { lat: 47.1, lon: 10.2 }, { lat: 46, lon: 9 }
    ]);
    await vi.runAllTimersAsync();
    expect((await results).map(r => [r.distanceText, r.durationText])).toEqual([
      ["29.1 km", "35min"], ["11.5 km", "24min"], ["28.9 km", "29min"]
    ]);
    expect(mock.mock.calls[1][0].pathname).toContain("/driving/8,47;10.2,47.1");
  } finally {
    vi.useRealTimers();
  }
});
