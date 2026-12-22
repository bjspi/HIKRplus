import { EVT_LISTING_DATA_CHANGED } from "../sort-data";
import { escapeHtml as esc } from "../../shared/html";
import { sendMessage } from "../../shared/messages";
import { type FuelConfig } from "../../shared/fuel-cost";
import type { Coordinates, RouteCacheRecord, RouteOption } from "../../shared/types";
import { parseCoordinateInput } from "../../shared/coordinates";
import { handleSuggestionKey } from "../../shared/suggestion-keys";
import { t } from "../../shared/i18n";
import { devWarn } from "../../shared/dev-log";
import { routeStartCell, routeTargetKey } from "../../shared/route-cache";
import { isFossgis, MATRIX_TARGETS } from "../../shared/fossgis";
import { createRouteLimiter } from "../../shared/route-limit";
import { normalizeHikrUrl, isAutoRoutePageType } from "../../shared/url";
import { getBrowserLocation } from "../dom";
import { ficheRouteRowsHtml, routeLinks, insertRoutePlaceholder, insertRouteResult, showRouteLinks } from "./route-view";
import { EVT_TOUR_READY, beginWork, endWork, isIdle, onPipelineChange, type TourReadyDetail } from "../pipeline-status";
import type { FeatureContext, HikrFeature } from "../feature-types";
import { ensureEnrichmentPipeline } from "./tour-details";
import { loadWaypoint } from "../waypoints";

async function getStart(settingsStart: Coordinates | undefined, preferBrowser: boolean): Promise<Coordinates | undefined> {
  if (preferBrowser) return (await getBrowserLocation()) ?? settingsStart;
  return settingsStart ?? (await getBrowserLocation());
}

function routeStartInput(): HTMLInputElement | undefined {
  return document.querySelector<HTMLInputElement>("#hikr-ext-route-start-input") ?? undefined;
}

function routeStartSuggestions(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>("#hikr-ext-route-start-suggestions") ?? undefined;
}

function routeStartClearBtn(): HTMLButtonElement | undefined {
  return document.querySelector<HTMLButtonElement>("#hikr-ext-route-start-clear") ?? undefined;
}

function routeAutoToggle(): HTMLInputElement | undefined {
  return document.querySelector<HTMLInputElement>("#hikr-ext-route-auto") ?? undefined;
}

function routeButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('button[data-hikr-action="routes"]')];
}

// Counts the per-tour route pills in the result list. Every routable tour (waypoint
// coordinates known) gets exactly one ".hikr-ext-route-result" — a pending one while
// its drive-time is computed, then a resolved/unavailable one. Non-routable tours
// (no waypoint) never get a pill, so they correctly stay out of the total. The fiche
// table and list-cell variants use different classes and are not counted here.
function countRoutePills(): { loaded: number; total: number } {
  const pills = document.querySelectorAll(".hikr-ext-route-result");
  let loaded = 0;
  for (const pill of pills) {
    if (!pill.classList.contains("hikr-ext-route-pending")) loaded++;
  }
  return { loaded, total: pills.length };
}

// Drives the spinner + "(loaded/total)" counter shown next to the auto-routes toggle.
// Both are visible only while auto-routing is on and the pipeline still has work in
// flight (pagination prefetch, enrichment or routing). The total climbs as enrichment
// turns prefetched tours into routable ones; loaded climbs as drive-times resolve and
// always catches up to total when the pipeline goes idle.
function syncRouteAutoStatus(): void {
  const toggle = routeAutoToggle();
  const active = Boolean(toggle?.checked) && !isIdle();
  const spinner = document.getElementById("hikr-ext-route-auto-spinner");
  if (spinner) (spinner as HTMLElement).hidden = !active;
  const counter = document.getElementById("hikr-ext-route-auto-count");
  if (counter && !active) counter.hidden = true;
  if (counter && active) {
    const { loaded, total } = countRoutePills();
    counter.textContent = `(${loaded}/${total})`;
    (counter as HTMLElement).hidden = !active || total === 0;
  }
}

function fuelConfigFromProvider(provider: { fuelPricePerLitre: number; fuelConsumptionLPer100km: number }): FuelConfig {
  return {
    pricePerLitre: provider.fuelPricePerLitre,
    consumptionLPer100km: provider.fuelConsumptionLPer100km
  };
}

let suggestTimer: number | undefined;
let suggestSeq = 0;

function setupRouteStartSuggestions(onEdit: () => void, onCommit: () => void): void {
  const input = routeStartInput();
  const list = routeStartSuggestions();
  const clearBtn = routeStartClearBtn();
  if (!input || !list || input.dataset.hikrSuggestReady) return;
  input.dataset.hikrSuggestReady = "true";

  const safeList = list;
  const safeInput = input;
  function hideSuggestions() {
    window.clearTimeout(suggestTimer);
    suggestSeq++;
    safeList.hidden = true;
    safeList.innerHTML = "";
  }

  function syncClearBtn() {
    if (clearBtn) clearBtn.hidden = !safeInput.value;
  }

  clearBtn?.addEventListener("click", () => {
    onEdit();
    input.value = "";
    localStorage.removeItem("hikr.ext.route.start");
    hideSuggestions();
    syncClearBtn();
    input.focus();
    onCommit();
  });

  input.addEventListener("input", () => {
    onEdit();
    hideSuggestions();
    localStorage.setItem("hikr.ext.route.start", input.value.trim());
    syncClearBtn();
    const query = input.value.trim();
    if (parseCoordinateInput(query) || query.length < 3) { hideSuggestions(); return; }
    const seq = ++suggestSeq;
    suggestTimer = window.setTimeout(async () => {
      try {
        const response = await sendMessage({ type: "GEOCODE_SUGGESTIONS", query });
        if (seq !== suggestSeq) return;
        const geocodes = "geocodes" in response ? response.geocodes : [];
        if (geocodes.length === 0) { hideSuggestions(); return; }
        safeList.innerHTML = geocodes.map((item) =>
          `<li><button type="button" data-lat="${item.coordinates.lat}" data-lng="${item.coordinates.lng}" data-name="${esc(item.displayName)}">${esc(item.displayName)}</button></li>`
        ).join("");
        safeList.hidden = false;
      } catch (error) {
        console.warn("HIKR geocode suggestions failed", error);
      }
    }, 650);
  });

  safeList.addEventListener("mousedown", (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-name]");
    if (!btn) return;
    event.preventDefault();
    onEdit();
    input.value = btn.dataset.name ?? "";
    localStorage.setItem("hikr.ext.route.start", input.value);
    hideSuggestions();
    syncClearBtn();
    input.focus();
    onCommit();
  });

  input.addEventListener("change", onCommit);
  input.addEventListener("blur", () => window.setTimeout(hideSuggestions, 150));
  input.addEventListener("keydown", (event) => {
    if (handleSuggestionKey(event, safeList)) return;
    if (event.key === "Enter") { hideSuggestions(); onCommit(); }
    if (event.key === "Escape") hideSuggestions();
  });
}

async function getCustomStart(context: FeatureContext, signal: AbortSignal): Promise<Coordinates | undefined> {
  const input = routeStartInput();
  const raw = input?.value.trim() ?? "";
  localStorage.setItem("hikr.ext.route.start", raw);
  if (!raw) return getStart(context.settings.location.fallbackStart, context.settings.location.preferBrowserLocation);
  const parsed = parseCoordinateInput(raw);
  if (parsed) return parsed;
  context.log("Startpunkt wird gesucht...");
  const response = await sendMessage({ type: "GEOCODE_LOCATION", query: raw });
  if (signal.aborted) return undefined;
  const geocode = "geocode" in response ? response.geocode : undefined;
  if (!geocode) {
    context.log(t("route_start_not_found", { query: raw }));
    return undefined;
  }
  context.log(t("route_start_found", { place: geocode.displayName }));
  return geocode.coordinates;
}

interface RouteCtx {
  start: Coordinates;
  provider: RouteOption;
  startCell: string;
  fuel: FuelConfig;
}

const MAX_PENDING_PER_TAB = 4;

// Each activation owns its listener and pending results. A late response from
// a previous origin must never update the new origin's cards or sort values.
interface RouteRun {
  controller: AbortController;
  schedule: ReturnType<typeof createRouteLimiter>;
  log: FeatureContext["log"];
  routes: Map<string, Promise<RouteCacheRecord | undefined>>;
  context: Promise<RouteCtx | undefined>;
  blocked: boolean; // key or address rejected, or still rate limited after retries
}

let activeRun: RouteRun | undefined;
const displayed = new Map<string, RouteCacheRecord>();

export function displayedRoutes(): RouteCacheRecord[] {
  return [...displayed.values()];
}

function stopRouting(clearResults = false): void {
  activeRun?.controller.abort();
  activeRun = undefined;
  document.querySelectorAll(".hikr-ext-route-pending").forEach((el) => el.remove());
  if (!clearResults) return;
  displayed.clear();
  document.querySelectorAll(".hikr-ext-route-result, .hikr-ext-list-route, .hikr-ext-fiche-route-row").forEach((el) => el.remove());
  const cards = document.querySelectorAll<HTMLElement>("[data-hikr-drive-duration]");
  for (const card of cards) {
    delete card.dataset.hikrDriveDuration;
    delete card.dataset.hikrDriveDistance;
  }
  if (cards.length) document.dispatchEvent(new Event(EVT_LISTING_DATA_CHANGED));
}

async function resolveRouteContext(context: FeatureContext, signal: AbortSignal): Promise<RouteCtx | undefined> {
  const { provider } = context.settings;
  if (provider.routeProvider !== "brouter" && !isFossgis(provider.routeProvider) && !provider.apiKeys[provider.routeProvider]) {
    context.log("Kein API-Key für die Routenberechnung verfügbar");
    return;
  }
  const start = await getCustomStart(context, signal);
  if (signal.aborted) return undefined;
  if (!start) {
    if (!routeStartInput()?.value.trim()) context.log("Kein Startpunkt verfügbar");
    return;
  }
  return {
    start, provider: provider.routeProvider,
    startCell: routeStartCell({ start }, context.settings),
    fuel: fuelConfigFromProvider(provider)
  };
}

function fetchRoute(run: RouteRun, ctx: RouteCtx, target: Coordinates) {
  const { provider } = ctx;
  if (provider === "brouter") return undefined;
  const key = routeTargetKey(target);
  const pending = run.routes.get(key);
  if (pending) return pending;
  // Keep the backlog in this tab so a changed origin or disabled toggle cancels it.
  const request = run.schedule(async () => {
    if (run.controller.signal.aborted || run.blocked) return undefined;
    const response = await sendMessage({
      type: "GET_ROUTE",
      request: { provider, mode: "driving-car", start: ctx.start, target }
    });
    return "route" in response ? response.route : undefined;
  })
    .catch((error) => {
      const message = String((error as Error)?.message ?? error);
      // Every further request would fail the same way.
      if (/failed[ :(]+(?:401|403|410|429)\b/.test(message)) run.blocked = true;
      if (run === activeRun) run.log(`${t("routing_failed")} (${message})`);
      devWarn("route", "GET_ROUTE failed", error);
      return undefined;
    })
    .finally(() => run.routes.delete(key));
  run.routes.set(key, request);
  return request;
}

async function routeDetail(run: RouteRun, detail: HTMLElement, target: Coordinates): Promise<void> {
  const ctx = await run.context;
  if (!ctx || run !== activeRun || !detail.isConnected) return;
  detail.querySelector(".hikr-ext-route-result")?.remove();
  insertRoutePlaceholder(detail);
  syncRouteAutoStatus();
  const route = await fetchRoute(run, ctx, target);
  if (run !== activeRun || !detail.isConnected) return;
  if (!route) return showRouteLinks(detail, ctx.start, target, ctx.provider === "brouter");
  displayed.set(routeTargetKey(target), route);
  insertRouteResult(detail, route, ctx.provider, ctx.startCell, ctx.fuel, ctx.start, target);
}

async function routeTourPage(run: RouteRun): Promise<void> {
  const tbody = document.querySelector<HTMLTableSectionElement>("table.fiche_rando tbody");
  const anchor = tbody?.querySelector<HTMLAnchorElement>('a[href*="/dir/"]');
  if (!anchor || !tbody) return;
  const ctx = await run.context;
  if (!ctx || run !== activeRun) return;
  const waypoint = await loadWaypoint(normalizeHikrUrl(anchor.href));
  if (!waypoint?.coordinates || run !== activeRun) return;
  const route = await fetchRoute(run, ctx, waypoint.coordinates);
  if (run !== activeRun) return;
  const link = routeLinks(ctx.start, waypoint.coordinates);
  tbody.insertAdjacentHTML("beforeend", ficheRouteRowsHtml(route, link, ctx.fuel));
}

function trackRoute(work: Promise<void>): void {
  beginWork("route");
  void work.catch((error) => devWarn("route", "routing failed", error)).finally(() => endWork("route"));
}

export function startAutoRouting(context: FeatureContext): void {
  if (activeRun || !context.settings.features.routeTravelTimes) return;
  stopRouting(true);
  const controller = new AbortController();
  const run: RouteRun = {
    controller,
    schedule: createRouteLimiter(isFossgis(context.settings.provider.routeProvider) ? MATRIX_TARGETS : MAX_PENDING_PER_TAB),
    log: context.log,
    routes: new Map(),
    blocked: false,
    context: resolveRouteContext(context, controller.signal).catch((error) => {
      if (activeRun === run) context.log(String(error));
      return undefined;
    })
  };
  activeRun = run;
  if (context.page.pageType === "tour") {
    trackRoute(routeTourPage(run));
    return;
  }
  document.addEventListener(EVT_TOUR_READY, (event) => {
    const ready = (event as CustomEvent<TourReadyDetail>).detail;
    if (ready?.detail && ready.target) trackRoute(routeDetail(run, ready.detail, ready.target));
  }, { signal: run.controller.signal });
  ensureEnrichmentPipeline(context);
  for (const detail of document.querySelectorAll<HTMLElement>(".hikr-ext-tour-details[data-lat][data-lng]")) {
    const target = { lat: Number(detail.dataset.lat), lng: Number(detail.dataset.lng) };
    if (Number.isFinite(target.lat) && Number.isFinite(target.lng)) trackRoute(routeDetail(run, detail, target));
  }
}

export const routesFeature: HikrFeature = {
  id: "routeTravelTimes",
  title: "Route Travel Times",
  matchesPage: (page) => page.pageType === "tour" || page.tourUrls.length > 0,
  run(context) {
    const toggle = isAutoRoutePageType(context.page.pageType) ? routeAutoToggle() : undefined;
    const commit = () => { if (toggle?.checked) startAutoRouting(context); };
    setupRouteStartSuggestions(() => stopRouting(true), commit);
    onPipelineChange(syncRouteAutoStatus);
    toggle?.addEventListener("change", () => {
      localStorage.setItem("hikr.ext.route.auto", String(toggle.checked));
      for (const button of routeButtons()) button.hidden = toggle.checked;
      if (toggle.checked) commit();
      else stopRouting();
      syncRouteAutoStatus();
    });
    for (const button of routeButtons()) {
      button.addEventListener("click", () => {
        stopRouting();
        startAutoRouting(context);
      });
    }
    commit();
  }
};
