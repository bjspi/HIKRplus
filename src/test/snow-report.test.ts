import { afterEach, expect, it, vi } from "vitest";
import { clearSnowPlaces, isSnowReport, loadSnowHistory, readSnowReport, rememberSnowReport, SNOW_DEFAULTS, SNOW_REPORT_START, snowReportUrl } from "../shared/snow-report";

it("keeps place, radius and period in an address that survives a reload", () => {
  const query = { place: "Engelberg, Obwalden & Co", coordinates: { lat: 46.82, lng: 8.4 }, radiusKm: 25, days: 14 };
  const url = new URL(snowReportUrl(query));
  expect(url.search).toContain("act=filter");
  expect(url.searchParams.get("co")).toBe("46.82,8.4,25");
  expect(isSnowReport(url)).toBe(true);
  expect(readSnowReport(url)).toEqual(query);
});

it("starts empty and prefills from an ordinary radius search", () => {
  const start = new URL(SNOW_REPORT_START);
  expect(isSnowReport(start)).toBe(true);
  expect(readSnowReport(start)).toEqual({ place: "", coordinates: undefined, ...SNOW_DEFAULTS });
  const search = new URL("https://www.hikr.org/filter.php?act=filter&co=47.05%2C8.3%2C100&dl=30");
  expect(isSnowReport(search)).toBe(false);
  expect(readSnowReport(search)).toEqual({ place: "47.05, 8.3", coordinates: { lat: 47.05, lng: 8.3 }, radiusKm: 100, days: 30 });
});

afterEach(() => vi.unstubAllGlobals());

it("remembers the last radius, period and recent places, newest first", async () => {
  const store: Record<string, unknown> = {};
  vi.stubGlobal("chrome", { storage: { local: {
    get: async (key: string) => ({ [key]: store[key] }),
    set: async (values: object) => { Object.assign(store, values); }
  } } });
  expect(await loadSnowHistory()).toEqual({ ...SNOW_DEFAULTS, places: [] });
  const report = (place: string, lat: number, radiusKm = 30) => rememberSnowReport({ place, coordinates: { lat, lng: 8 }, radiusKm, days: 30 });
  for (let i = 0; i < 9; i++) await report(`Ort ${i}`, 46 + i / 10);
  await report("Ort 5", 46.5, 45);
  const history = await loadSnowHistory();
  expect(history.places.map((place) => place.name)).toEqual(["Ort 5", "Ort 8", "Ort 7", "Ort 6", "Ort 4", "Ort 3", "Ort 2", "Ort 1"]);
  expect(readSnowReport(new URL(SNOW_REPORT_START), history)).toMatchObject({ place: "", radiusKm: 45, days: 30 });
  await clearSnowPlaces();
  expect(await loadSnowHistory()).toEqual({ radiusKm: 45, days: 30, places: [] });
});

it("lists recent places on the page and reports around the clicked one", async () => {
  const places = [{ name: "Engelberg", coordinates: { lat: 46.82, lng: 8.4 } }];
  vi.stubGlobal("chrome", { storage: { local: {
    get: async (key: string) => ({ [key]: { radiusKm: 45, days: 30, places } }), set: async () => undefined
  } } });
  history.replaceState(null, "", "/filter.php#hikr-snow");
  const { runSnowPage } = await import("../content/snow-page");
  const { DEFAULT_SETTINGS } = await import("../shared/settings");
  await runSnowPage(document.body, DEFAULT_SETTINGS);
  const form = document.querySelector("form")!;
  expect(form.querySelector<HTMLInputElement>('[name="radius"]')!.value).toBe("45");
  const submit = vi.spyOn(form, "requestSubmit").mockImplementation(() => undefined);
  document.querySelector<HTMLElement>("[data-recent]")!.click();
  expect(form.querySelector<HTMLInputElement>('[name="place"]')!.value).toBe("Engelberg");
  expect(submit).toHaveBeenCalled();
  document.querySelector<HTMLElement>("[data-recent-clear]")!.click();
  await vi.waitFor(() => expect(document.querySelector("[data-recent]")).toBeNull());
});
