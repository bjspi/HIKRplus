import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, SETTINGS_KEY } from "../shared/settings";

vi.mock("../shared/cache", () => ({ cache: { getRoute: vi.fn().mockResolvedValue(undefined), putRoute: vi.fn() } }));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.provider.apiKeys.ors = "test";
  vi.stubGlobal("chrome", { storage: {
    sync: { get: vi.fn().mockResolvedValue({ [SETTINGS_KEY]: settings }) },
    local: { get: vi.fn().mockResolvedValue({}), set: vi.fn() }
  } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const request = (index: number) => ({
  provider: "ors" as const, mode: "driving-car" as const, start: { lat: 47, lng: 8 }, target: { lat: 46, lng: 8 + index / 100 }
});
const ok = () => Response.json({ routes: [{ summary: { distance: 9000, duration: 900 } }] });

it("stays within 40 requests in the first minute", async () => {
  const fetchRoute = vi.fn().mockImplementation(async () => ok());
  vi.stubGlobal("fetch", fetchRoute);
  const { getRoute } = await import("../background/routing");
  const all = Promise.all(Array.from({ length: 60 }, (_, index) => getRoute(request(index))));
  await vi.advanceTimersByTimeAsync(59_900);
  expect(fetchRoute.mock.calls.length).toBeGreaterThan(30);
  expect(fetchRoute.mock.calls.length).toBeLessThanOrEqual(40);
  await vi.runAllTimersAsync();
  expect(await all).toHaveLength(60);
});

it("waits and retries after a rate limit", async () => {
  const fetchRoute = vi.fn()
    .mockResolvedValueOnce(Response.json({ error: "Rate Limit Exceeded" }, { status: 429, headers: { "Retry-After": "5" } }))
    .mockImplementation(async () => ok());
  vi.stubGlobal("fetch", fetchRoute);
  const { getRoute } = await import("../background/routing");
  const route = getRoute(request(1));
  await vi.advanceTimersByTimeAsync(4_900);
  expect(fetchRoute).toHaveBeenCalledTimes(1);
  await vi.runAllTimersAsync();
  expect(await route).toMatchObject({ route: { distanceText: "9.0 km" } });
});
