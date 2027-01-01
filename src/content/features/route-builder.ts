import L from "leaflet";
import { devWarn } from "../../shared/dev-log";
import { parseGeodata, trackLengthKm, type Track } from "../../shared/geodata";
import { COARSE_SPACING } from "../../shared/track-network";
import { collapseSpaces, escapeHtml as esc } from "../../shared/html";
import { getLocale, t } from "../../shared/i18n";
import { sendMessage } from "../../shared/messages";
import type { Coordinates, GeodataCacheRecord, GeodataLink, NamedFile } from "../../shared/types";
import { poiUrl } from "../../shared/url";
import type { FeatureContext, HikrFeature } from "../feature-types";
import { isOnSwissMap, mapyLayer, osmLayer, swisstopoLayer } from "../map-layers";
import { loadPoiReports, matchesGrades, type GradeFilter, type PoiReport } from "../poi-reports";
import { BuilderFileError, parseBuilderFile, readPlan, serializeBuilder, type SharedBuilder } from "../route-builder-file";
import { filterHtml, gradeText, placesHtml, readFilter, reportLink, rowHtml, shellHtml, startDialogHtml } from "../route-builder-view";
import { reportsGpx, routeGpx, tracksGpx } from "../route-gpx";
import { createRoutePlanner } from "../route-planner";
import { clearCollection, COLLECTION_KEY, readCollection, loadWork, saveCollection, saveWork, type BuilderPlace, type RouteCollection } from "../route-collection";
import { ENRICH_CONCURRENCY, loadTour } from "../tour-data";
import { loadWaypoint } from "../waypoints";

// Popular places have hundreds of reports. Above this number the user filters
// first and starts loading explicitly.
const AUTO_LOAD_LIMIT = 10;
const LAYER_KEY = "hikr.ext.routeBuilder.layer";
const OPACITY_KEY = "hikr.ext.routeBuilder.mapOpacity";
const MIN_OPACITY = 10;
// Part of the address while the builder is open, so that reloading the page opens it again.
const HASH = "#builder";
// Saturated hues that stand out from the greens, browns and greys of hiking maps.
const COLORS = ["#e6003c", "#0057ff", "#b100e8", "#e65c00", "#008f8f", "#d6009a", "#5b2be0", "#8f1d00", "#0091e6", "#1f7a00", "#8a5a00", "#111111"];

type LoadState = "idle" | "loading" | "ready" | "empty" | "error";
type LayerId = "swisstopo" | "mapy" | "osm";

interface BuilderReport extends PoiReport {
  color: string;
  state: LoadState;
  shown: boolean;
  removed: boolean;
  /** Places whose lists contain this report. */
  places: Set<ActivePlace>;
  links: GeodataLink[];
  tracks: Track[];
  lengthKm: number;
  text?: string;
  /** Files that could not be loaded although others of the same report could. */
  missing: number;
  /** The user has loaded this report before, so it loads again when the builder opens. */
  wanted: boolean;
  row: HTMLLIElement;
  layer?: L.FeatureGroup;
}

interface ActivePlace extends BuilderPlace {
  coordinates?: Coordinates;
  failed: boolean;
  withoutTrack: PoiReport[];
  marker?: L.Marker;
}

let activeBuilder: HTMLElement | undefined;

function clampOpacity(value: number): number {
  return Math.min(100, Math.max(MIN_OPACITY, value));
}

function savedOpacity(): number {
  return clampOpacity(Number(localStorage.getItem(OPACITY_KEY)) || 100);
}

function download(text: string, type: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function remember(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage may be full or blocked */ }
}

function popupHtml(report: BuilderReport): string {
  return `<div class="hikr-ext-map-popup">
    <strong>${reportLink(report)}</strong>
    <div>${esc(gradeText(report))}</div>
    <div>${esc([report.date, report.author, `${report.lengthKm.toFixed(1)} km`].filter(Boolean).join(" · "))}</div>
    <div>${report.links.map((link) => `<a href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">⤓ ${esc(link.format.toUpperCase())}</a>`).join(" · ")}</div>
  </div>`;
}

async function loadTracks(report: BuilderReport): Promise<void> {
  report.state = "loading";
  let tour = await loadTour(report.url);
  if (tour && tour.reportText === undefined) tour = await loadTour(report.url, true) ?? tour;
  const links = tour?.geodataLinks ?? [];
  const tracks: Track[] = [];
  let missing = 0;
  for (const link of links) {
    try {
      const { geodata } = await sendMessage<{ geodata: GeodataCacheRecord }>({ type: "GET_GEODATA", url: link.url });
      tracks.push(...parseGeodata(geodata.text));
    } catch (error) {
      missing++;
      devWarn("builder", "track failed", link.url, error);
    }
  }
  report.links = links;
  report.text = tour?.reportText || undefined;
  report.tracks = tracks;
  report.lengthKm = tracks.reduce((sum, track) => sum + trackLengthKm(track), 0);
  report.missing = missing;
  report.state = tracks.length ? "ready" : missing || !links.length ? "error" : "empty";
}

function toPlace({ url, name }: BuilderPlace): ActivePlace {
  return { url, name, failed: false, withoutTrack: [] };
}

function placeName(url: string): string {
  // "Name_of_the_place_123": the number at the end is the ID.
  const words = decodeURIComponent(url.split("/dir/")[1]).split("_");
  return (words.length > 1 ? words.slice(0, -1) : words).join(" ");
}

/** Why a loaded track deserves a second look. */
function trackNote(report: BuilderReport): string {
  if (report.state === "error") return t("builder_track_error");
  if (report.state === "empty") return t("builder_track_empty");
  if (report.missing) return t("builder_track_partial", { count: report.missing });
  const points = report.tracks.reduce((sum, track) => sum + track.points.length, 0);
  return report.lengthKm * 1000 > points * COARSE_SPACING ? t("builder_track_coarse", { points, length: report.lengthKm.toFixed(1) }) : "";
}

/** Keep the keyboard inside a dialog. */
function trapFocus(dialog: HTMLElement): void {
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const buttons = [...dialog.querySelectorAll<HTMLElement>("button:not([hidden])")];
    const index = buttons.indexOf(document.activeElement as HTMLElement) + (event.shiftKey ? -1 : 1);
    event.preventDefault();
    buttons.at(index % buttons.length)?.focus();
  });
}

/** The panel button shows how many places the builder holds. */
export function builderButtonLabel(): string {
  const count = readCollection().places.length;
  return t("panel_btn_builder") + (count ? ` (${count})` : "");
}

type StartChoice = "add" | "fresh" | "open" | "cancel";

function askHowToStart(context: FeatureContext, name: string, count: number): Promise<StartChoice> {
  const dialog = document.createElement("div");
  dialog.className = "hikr-ext-builder-start";
  dialog.innerHTML = startDialogHtml(name, count);
  context.root.append(dialog);
  trapFocus(dialog);
  dialog.querySelector<HTMLElement>('[data-builder-start="add"]')!.focus();
  return new Promise((resolve) => {
    const finish = (choice: StartChoice) => {
      dialog.remove();
      resolve(choice);
    };
    dialog.addEventListener("keydown", (event) => { if (event.key === "Escape") finish("cancel"); });
    dialog.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>("[data-builder-start]");
      const choice = button?.dataset.builderStart as StartChoice | undefined;
      // Starting over deletes everything, so it takes a second click.
      if (choice === "fresh" && !button!.dataset.armed) {
        button!.dataset.armed = "true";
        button!.textContent = t("builder_start_fresh_confirm", { count });
        return;
      }
      if (choice) finish(choice);
    });
  });
}

function setHash(hash: string): void {
  // Replacing keeps the back button free of extra steps.
  window.history.replaceState(window.history.state, "", location.pathname + location.search + hash);
}

function isReload(): boolean {
  const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return navigation?.type === "reload";
}

/** ask: false just opens the saved content, even on the page of a new place. */
async function startBuilder(context: FeatureContext, ask = true): Promise<void> {
  if (activeBuilder || context.root.querySelector(".hikr-ext-builder-start")) return;
  const saved = readCollection();
  const url = poiUrl(context.page.url);
  // The heading has the proper spelling, the address only an approximation.
  const heading = url && new URL(context.page.url).pathname.split("/").filter(Boolean).length === 2 ? collapseSpaces(document.querySelector("h1.title")?.textContent ?? "") : "";
  const isNew = url !== undefined && !saved.places.some((place) => place.url === url);
  const choice = isNew && saved.places.length ? !ask ? "open" : await askHowToStart(context, heading || placeName(url), saved.places.length) : "add";
  if (choice === "cancel") {
    if (location.hash === HASH) setHash("");
    return;
  }
  if (choice === "fresh") clearCollection();
  const collection = readCollection();
  if (isNew && choice !== "open") collection.places = [...collection.places, { url, name: heading || placeName(url) }];
  openBuilder(context, collection, isNew && choice === "open" ? undefined : url);
}

function openBuilder(context: FeatureContext, saved: RouteCollection, currentUrl: string | undefined): void {
  const focusUrl = currentUrl ?? saved.places[0]?.url;
  const mapyKey = context.settings.provider.apiKeys.mapy;
  const layers: [LayerId, string][] = [["swisstopo", "swisstopo"], ...(mapyKey ? [["mapy", "Mapy Outdoor"] as [LayerId, string]] : []), ["osm", "OpenStreetMap"]];
  const overlay = document.createElement("section");
  overlay.className = "hikr-ext-builder";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", t("builder_title"));
  overlay.innerHTML = shellHtml(layers, savedOpacity(), MIN_OPACITY);
  context.root.append(overlay);
  activeBuilder = overlay;
  document.documentElement.classList.add("hikr-ext-builder-open");
  setHash(HASH);

  const $ = <T extends HTMLElement>(selector: string) => overlay.querySelector<T>(selector)!;
  const list = $(".hikr-ext-builder-list");
  const filterBox = $(".hikr-ext-builder-filter");
  const placeBox = $(".hikr-ext-builder-places");
  const action = (name: string) => $<HTMLButtonElement>(`[data-builder="${name}"]`);
  const confirm = $(".hikr-ext-builder-confirm");
  const isClosed = () => activeBuilder !== overlay;
  const setStatus = (message: string) => { $(".hikr-ext-builder-status").textContent = message; };

  // Keep the keyboard inside the overlay while it covers the page.
  const covered = [...document.body.children, ...context.root.children]
    .filter((element) => element !== context.root && element !== overlay && !element.hasAttribute("inert"));
  for (const element of covered) element.setAttribute("inert", "");
  action("close").focus();

  const placeKey = (list: BuilderPlace[]) => list.map((place) => place.url).sort().join("\n");
  const work = loadWork();
  const lastView = work.places === placeKey(saved.places) ? work.view : undefined;
  // Until everything is loaded again, the earlier view and tools are kept.
  let isRestoring = true;

  // A whole level doubles the scale, which is too much for one notch of the mouse wheel.
  const zoomSteps = { zoomSnap: .25, zoomDelta: .5, wheelPxPerZoomLevel: 120 };
  const map = L.map($(".hikr-ext-builder-map"), { renderer: L.canvas({ tolerance: 8 }), ...zoomSteps }).setView(lastView ?? [46.9, 8.3], lastView?.zoom ?? 9);
  map.on("moveend", storeWork);
  const resized = new ResizeObserver(() => map.invalidateSize());
  resized.observe(map.getContainer());

  let baseLayer: L.TileLayer | undefined;
  let layerId: LayerId | undefined;
  function showLayer(id: LayerId): void {
    layerId = id;
    baseLayer?.remove();
    baseLayer = (id === "mapy" && mapyKey ? mapyLayer(mapyKey) : id === "swisstopo" ? swisstopoLayer() : osmLayer()).addTo(map);
    for (const button of overlay.querySelectorAll<HTMLElement>("[data-builder-layer]")) {
      button.setAttribute("aria-pressed", String(button.dataset.builderLayer === id));
    }
  }

  // swisstopo is blank abroad, so a preference only counts where it has data.
  function showPreferredLayer(preferred: string | null | undefined, position: Coordinates | undefined): void {
    const onSwissMap = Boolean(position && isOnSwissMap(position));
    const chosen = layers.find(([id]) => id === preferred)?.[0];
    showLayer(chosen && (chosen !== "swisstopo" || onSwissMap) ? chosen : onSwissMap ? "swisstopo" : mapyKey ? "mapy" : "osm");
  }

  // Fading the whole tile pane keeps tracks and markers at full strength and
  // survives switching the base map.
  const opacity = $<HTMLInputElement>(".hikr-ext-builder-opacity input");
  function applyOpacity(): void {
    map.getPane("tilePane")!.style.opacity = String(Number(opacity.value) / 100);
    $(".hikr-ext-builder-opacity output").textContent = `${opacity.value} %`;
  }
  applyOpacity();
  opacity.addEventListener("input", () => {
    applyOpacity();
    remember(OPACITY_KEY, opacity.value);
  });

  let places: ActivePlace[] = [];
  let filter: GradeFilter = saved.filter;
  let loading = false;
  // Lists are still being read, so the set of reports is incomplete.
  let searching = true;
  const reports = new Map<string, BuilderReport>();
  const all = () => [...reports.values()];
  const isListed = (report: BuilderReport) => !report.removed && matchesGrades(report, filter);
  const isVisible = (report: BuilderReport) => report.shown && report.state === "ready" && isListed(report);
  const pending = () => all().filter((report) => isListed(report) && (report.state === "idle" || report.state === "error" || (report.state === "ready" && report.missing > 0)));

  /** Files are on their way to gpx.studio. */
  let isSending = false;

  const planner = createRoutePlanner(map, $(".hikr-ext-builder-plan"), saved.route, work.route === JSON.stringify(saved.route) ? work.history : [], store);

  function highlight(report: BuilderReport, active: boolean): void {
    report.row.classList.toggle("is-active", active);
    report.layer?.eachLayer((line) => {
      const casing = (line.options as L.PolylineOptions).interactive === false;
      (line as L.Polyline).setStyle({ weight: (casing ? 6 : 3) + (active ? 3 : 0) });
    });
    if (active && isVisible(report)) {
      // While planning, a single track only appears as long as its row is pointed at.
      if (planner.active) report.layer?.addTo(map);
      report.layer?.bringToFront();
    } else if (planner.active) report.layer?.remove();
  }

  function createLayer(report: BuilderReport): L.FeatureGroup {
    const lines = report.tracks.map((track) => track.points.map(({ lat, lng }) => [lat, lng] as L.LatLngTuple));
    const style = { lineCap: "round", lineJoin: "round" } as const;
    return L.featureGroup([
      L.polyline(lines, { ...style, color: "#fff", weight: 6, opacity: .85, interactive: false }),
      L.polyline(lines, { ...style, color: report.color, weight: 3, opacity: 1 })
    ])
      .bindPopup(() => popupHtml(report), { maxWidth: 360 })
      .bindTooltip(esc(report.title), { sticky: true })
      .on("mouseover", () => highlight(report, true))
      .on("mouseout", () => highlight(report, false))
      .on("click", () => report.row.scrollIntoView({ block: "nearest" }));
  }

  function fitAll(): void {
    const bounds = L.latLngBounds([]);
    for (const report of all()) if (isVisible(report)) bounds.extend(report.layer!.getBounds());
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [24, 24] });
  }

  function renderRow(report: BuilderReport): void {
    const { state, shown, lengthKm } = report;
    const note = trackNote(report);
    report.row.dataset.state = state;
    report.row.innerHTML = rowHtml(report, { ready: state === "ready", shown, lengthKm, note });
  }

  // Another tab has saved newer content, which this one must not overwrite.
  let outdated = false;
  // Every change is kept right away, so the builder can be closed at any time.
  function store(): void {
    if (outdated) return;
    // Until every list is read, earlier choices for the missing reports must survive.
    const incomplete = searching || places.some((place) => place.failed);
    // Sorted, so that other tabs only hear of real changes.
    const urls = (earlier: string[], matches: (report: BuilderReport) => boolean) => [
      ...all().filter(matches).map((report) => report.url),
      ...(incomplete ? earlier.filter((url) => !reports.has(url)) : [])
    ].sort();
    const stored = saveCollection({
      places: places.map(({ url, name }) => ({ url, name })),
      filter,
      removed: urls(saved.removed, (report) => report.removed),
      hidden: urls(saved.hidden, (report) => !report.shown),
      loaded: urls(saved.loaded, (report) => report.wanted),
      route: planner.plan
    });
    $(".hikr-ext-builder-unsaved").hidden = stored;
    storeWork();
  }

  function storeWork(): void {
    if (outdated || isRestoring || isClosed()) return;
    const { lat, lng } = map.getCenter();
    saveWork({ places: placeKey(places), view: { lat, lng, zoom: map.getZoom() }, isBuilding: planner.active, history: planner.history, route: JSON.stringify(readPlan(planner.plan)) });
  }

  function refresh(): void {
    for (const report of all()) {
      report.row.hidden = !isListed(report);
      if (isVisible(report) && !planner.active) report.layer?.addTo(map);
      else report.layer?.remove();
    }
    const count = pending().length;
    const load = action("load");
    load.textContent = loading ? t("builder_loading") : t("builder_load", { count });
    load.hidden = !loading && !count;
    load.disabled = loading;
    // With many reports nothing loads by itself, which looks broken without an explanation.
    const waiting = !searching && !loading && count > 0 && !all().some((report) => report.state === "ready");
    load.classList.toggle("hikr-ext-builder-primary", waiting);
    const hint = $(".hikr-ext-builder-hint");
    hint.hidden = !waiting;
    hint.textContent = t("builder_load_hint", { count });
    load.classList.toggle("hikr-ext-btn-loading", loading);
    action("import").disabled = searching || loading;
    action("export").disabled = searching || loading || !places.length;
    const anyVisible = all().some(isVisible);
    action("fit").disabled = !anyVisible;
    action("route-studio").disabled = isSending || !planner.route;
    action("studio").disabled = searching || loading || isSending || !anyVisible;
    action("plan").disabled = !planner.active && (searching || loading || !anyVisible);
    action("plan").setAttribute("aria-pressed", String(planner.active));
    action("plan").textContent = t(planner.active ? "builder_route_done" : planner.plan.stops.length ? "builder_route_edit" : "builder_route");
    // While tracks are still coming in, only an existing route has to follow a change.
    if (!searching && !isRestoring && (!loading || planner.route)) planner.update(all().filter(isVisible));
    action("toggle").disabled = !all().some((report) => report.state === "ready" && isListed(report));
    action("toggle").textContent = t(anyVisible ? "builder_hide_all" : "builder_show_all");
    const removed = all().filter((report) => report.removed).length;
    const removedBox = $(".hikr-ext-builder-removed");
    removedBox.hidden = !removed;
    removedBox.querySelector("span")!.textContent = t("builder_removed", { count: removed });
    store();
    if (!loading && !searching) {
      setStatus(!places.length ? t("builder_empty") : reports.size ? t("builder_result", { shown: all().filter(isVisible).length, total: reports.size - removed }) : t("builder_no_tracks"));
    }
  }

  function renderPlaces(): void {
    placeBox.innerHTML = placesHtml(places);
  }

  /** Everything that depends on which reports exist, not on their state. */
  function renderReports(): void {
    renderPlaces();
    filterBox.innerHTML = filterHtml(all().filter((report) => !report.removed), filter);
    const rest = [...new Map(places.flatMap((place) => place.withoutTrack).map((report) => [report.url, report])).values()];
    const details = $(".hikr-ext-builder-rest");
    details.hidden = !rest.length;
    details.querySelector("summary")!.textContent = t("builder_without_track", { count: rest.length });
    details.querySelector("ul")!.innerHTML = rest.map((report) => `<li>${reportLink(report)} <small>${esc(gradeText(report))}</small></li>`).join("");
    refresh();
  }

  async function load(queue: BuilderReport[]): Promise<void> {
    if (loading || !queue.length) return;
    loading = true;
    for (const report of queue) report.wanted = true;
    refresh();
    const total = queue.length;
    let done = 0;
    const progress = () => setStatus(t("builder_progress", { done, total }));
    progress();
    async function worker(): Promise<void> {
      for (let report = queue.shift(); report && !isClosed(); report = queue.shift()) {
        const request = loadTracks(report);
        renderRow(report);
        await request;
        if (isClosed()) return;
        report.layer?.remove();
        report.layer = report.state === "ready" ? createLayer(report) : undefined;
        if (isVisible(report) && !planner.active) report.layer?.addTo(map);
        done++;
        renderRow(report);
        progress();
      }
    }
    await Promise.all(Array.from({ length: Math.min(ENRICH_CONCURRENCY, total) }, worker));
    if (isClosed()) return;
    loading = false;
    refresh();
    if (!isRestoring || !lastView) fitAll();
  }

  function addReport(report: PoiReport, place: ActivePlace): BuilderReport {
    const known = reports.get(report.url);
    if (known) {
      known.places.add(place);
      return known;
    }
    const entry: BuilderReport = {
      ...report, color: COLORS[reports.size % COLORS.length], state: "idle",
      shown: !saved.hidden.includes(report.url), removed: saved.removed.includes(report.url),
      places: new Set([place]), links: [], tracks: [], lengthKm: 0, missing: 0, wanted: saved.loaded.includes(report.url), row: document.createElement("li")
    };
    const { row } = entry;
    row.style.setProperty("--hikr-track", entry.color);
    row.addEventListener("mouseenter", () => highlight(entry, true));
    row.addEventListener("mouseleave", () => highlight(entry, false));
    row.addEventListener("focusin", () => highlight(entry, true));
    row.addEventListener("focusout", () => highlight(entry, false));
    row.addEventListener("change", (event) => {
      entry.shown = (event.target as HTMLInputElement).checked;
      refresh();
    });
    row.addEventListener("click", (event) => {
      const name = (event.target as HTMLElement).closest<HTMLElement>("[data-builder-row]")?.dataset.builderRow;
      if (name === "remove") {
        entry.removed = true;
        renderReports();
      }
      if (name === "zoom" && entry.layer) {
        entry.shown = true;
        row.querySelector<HTMLInputElement>("input")!.checked = true;
        refresh();
        map.fitBounds(entry.layer.getBounds(), { padding: [24, 24] });
      }
    });
    reports.set(report.url, entry);
    list.append(row);
    renderRow(entry);
    return entry;
  }

  function dropPlace(place: ActivePlace): void {
    places = places.filter((entry) => entry !== place);
    place.marker?.remove();
    for (const report of all()) {
      if (!report.places.delete(place) || report.places.size) continue;
      report.layer?.remove();
      report.row.remove();
      reports.delete(report.url);
    }
  }

  function removePlace(url: string): void {
    const place = places.find((entry) => entry.url === url);
    if (!place) return;
    const drop = () => {
      dropPlace(place);
      renderReports();
    };
    const count = all().filter((report) => report.places.has(place) && report.places.size === 1).length;
    if (count) ask(t("builder_remove_place_question", { name: place.name, count }), t("builder_remove_place", { name: place.name }), drop);
    else drop();
  }

  function setAllShown(shown: boolean): void {
    for (const report of all()) {
      if (!isListed(report)) continue;
      report.shown = shown;
      renderRow(report);
    }
    refresh();
  }

  function restoreRemoved(): void {
    const restored = all().filter((report) => report.removed);
    for (const report of restored) report.removed = false;
    renderReports();
    // Tracks deleted in an earlier session have not been loaded in this one.
    const open = pending().filter((report) => restored.includes(report));
    if (open.length <= AUTO_LOAD_LIMIT) void load(open);
  }

  function close(): void {
    activeBuilder = undefined;
    window.removeEventListener("storage", onStorage);
    resized.disconnect();
    // Leaflet otherwise holds on to the map until the next key press.
    L.DomUtil.restoreOutline();
    map.remove();
    overlay.remove();
    for (const element of covered) element.removeAttribute("inert");
    document.documentElement.classList.remove("hikr-ext-builder-open");
    setHash("");
    const button = context.root.querySelector<HTMLElement>('[data-hikr-action="route-builder"]');
    if (!button) return;
    button.textContent = builderButtonLabel();
    button.focus();
  }

  const fileName = (extension: string, kind = "routen") => {
    const names = places.map((place) => place.name).join(" ").split(" ").filter((word) => word && word !== "-").join("-").slice(0, 60);
    return `hikr-${kind}_${names}_${new Date().toISOString().slice(0, 10)}.${extension}`;
  };

  const findReport = (url: string) => reports.get(url);
  const routeName = () => places.map((place) => place.name).join(" – ") || t("builder_title");
  const saveGpx = (text: string) => download(text, "application/gpx+xml", fileName("gpx"));

  function routeFile(): NamedFile | undefined {
    const { route } = planner;
    return route && { name: routeName(), text: routeGpx(routeName(), route, findReport) };
  }

  function exportReports(): void {
    if (planner.route) download(reportsGpx(routeName(), planner.route, findReport, places), "application/gpx+xml", fileName("gpx", "berichte"));
  }

  function exportGpx(): void {
    const file = routeFile();
    if (file) saveGpx(file.text);
  }

  /** Hand files over to gpx.studio. If that fails, the user gets everything in one file instead. */
  async function openInStudio(files: NamedFile[], combined: () => string): Promise<void> {
    if (!files.length || isSending) return;
    isSending = true;
    refresh();
    setStatus(t("builder_studio_opening"));
    let message = "";
    try {
      await sendMessage({ type: "OPEN_IN_GPX_STUDIO", files, language: getLocale() });
    } catch {
      saveGpx(combined());
      message = t("builder_studio_failed");
    }
    isSending = false;
    if (isClosed()) return;
    refresh();
    if (message) setStatus(message);
  }

  function openRouteInStudio(): void {
    const file = routeFile();
    if (file) void openInStudio([file], () => file.text);
  }

  function openTracksInStudio(): void {
    const shown = all().filter(isVisible);
    const named = (report: BuilderReport) => report.tracks.map((track) => ({ ...track, name: report.title }));
    void openInStudio(
      shown.map((report) => ({ name: report.title, text: tracksGpx(report.title, named(report), [report]) })),
      () => tracksGpx(routeName(), shown.flatMap(named), shown)
    );
  }

  function exportView(): void {
    const shared: SharedBuilder = {
      places, filter, layer: layerId, opacity: Number(opacity.value), route: planner.plan,
      reports: [
        ...all().map((report) => ({ ...report, places: [...report.places].map((place) => place.url) })),
        ...places.flatMap((place) => place.withoutTrack.map((report) => ({
          ...report, color: "", shown: true, removed: false, places: [place.url], links: [], tracks: []
        })))
      ]
    };
    download(serializeBuilder(shared, planner.route), "application/json", fileName("json"));
  }

  async function readImport(file: File): Promise<void> {
    try {
      const shared = parseBuilderFile(await file.text());
      if (isClosed()) return;
      const question = t("builder_import_question", { places: shared.places.map((place) => place.name).join(", "), count: shared.reports.filter((report) => report.tracks.length).length });
      ask(question, t("builder_import"), () => applyImport(shared));
    } catch (error) {
      if (!isClosed()) setStatus(t(error instanceof BuilderFileError && error.reason === "newer" ? "builder_import_newer" : "builder_import_invalid"));
    }
  }

  function applyImport(shared: SharedBuilder): void {
    for (const place of [...places]) dropPlace(place);
    filter = shared.filter;
    planner.setPlan(shared.route);
    for (const { coordinates, ...entry } of shared.places) {
      const place = toPlace(entry);
      places.push(place);
      if (coordinates) addMarker(place, coordinates);
    }
    for (const report of shared.reports) {
      for (const place of places.filter((entry) => report.places.includes(entry.url))) {
        if (!report.geodataCount) {
          place.withoutTrack.push(report);
          continue;
        }
        const entry = addReport(report, place);
        const { color, shown, removed, links, tracks, text } = report;
        Object.assign(entry, { color, shown, removed, links, tracks, text });
        entry.row.style.setProperty("--hikr-track", color);
      }
      const entry = reports.get(report.url);
      if (!entry || !report.tracks.length) continue;
      entry.state = "ready";
      entry.wanted = true;
      entry.lengthKm = entry.tracks.reduce((sum, track) => sum + trackLengthKm(track), 0);
      entry.layer = createLayer(entry);
    }
    for (const report of all()) renderRow(report);
    opacity.value = String(clampOpacity(shared.opacity));
    applyOpacity();
    remember(OPACITY_KEY, opacity.value);
    const position = places.find((place) => place.coordinates)?.coordinates;
    showPreferredLayer(shared.layer, position);
    if (layerId) remember(LAYER_KEY, layerId);
    renderReports();
    if (position) map.setView(position, 13, { animate: false });
    fitAll();
  }

  let asker: Element | null = null;
  let onConfirm: (() => void) | undefined;
  trapFocus(confirm);
  function ask(question: string, label: string, confirmed: () => void, canCancel = true): void {
    asker = document.activeElement;
    onConfirm = confirmed;
    $("#hikr-ext-builder-question").textContent = question;
    action("confirm").textContent = label;
    action("stay").hidden = !canCancel;
    confirm.hidden = false;
    action(canCancel ? "stay" : "confirm").focus();
  }

  function stay(): void {
    confirm.hidden = true;
    onConfirm = undefined;
    if (asker instanceof HTMLElement) asker.focus();
  }

  function onStorage(event: StorageEvent): void {
    if (event.key !== null && event.key !== COLLECTION_KEY) return;
    outdated = true;
    ask(t("builder_changed_elsewhere"), t("builder_reload"), () => {
      close();
      openBuilder(context, readCollection(), undefined);
    }, false);
  }
  window.addEventListener("storage", onStorage);

  const actions: Record<string, () => void> = {
    load: () => void load(pending()),
    fit: fitAll,
    toggle: () => setAllShown(!all().some(isVisible)),
    restore: restoreRemoved,
    close,
    plan() {
      planner.setActive(!planner.active);
      refresh();
    },
    "route-undo": planner.undo,
    "route-reverse": planner.reverse,
    "route-clear": planner.clear,
    "route-gpx": exportGpx,
    "route-reports": exportReports,
    "route-studio": openRouteInStudio,
    studio: openTracksInStudio,
    clear: () => ask(t("builder_clear_question"), t("builder_clear"), () => {
      clearCollection();
      close();
    }),
    stay,
    confirm() {
      const confirmed = onConfirm;
      stay();
      confirmed?.();
    },
    export: exportView,
    import: () => $("input[type=file]").click()
  };
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !confirm.hidden && !action("stay").hidden) stay();
    if (event.key === "z" && (event.ctrlKey || event.metaKey) && planner.active && confirm.hidden) {
      event.preventDefault();
      planner.undo();
    }
  });
  overlay.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-builder], [data-builder-layer], [data-builder-place]");
    if (!button) return;
    const { builder, builderLayer, builderPlace } = button.dataset;
    if (builder) actions[builder]();
    if (builderPlace) removePlace(builderPlace);
    if (builderLayer) {
      showLayer(builderLayer as LayerId);
      remember(LAYER_KEY, builderLayer);
    }
  });
  filterBox.addEventListener("change", () => {
    filter = readFilter(filterBox);
    refresh();
  });

  $("input[type=file]").addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    // Without the reset, choosing the same file again would do nothing.
    input.value = "";
    if (file) void readImport(file);
  });

  function addMarker(place: ActivePlace, coordinates: Coordinates): void {
    place.coordinates = coordinates;
    place.marker = L.marker(coordinates, {
      icon: L.divIcon({ className: "hikr-ext-map-pin-icon", html: '<span class="hikr-ext-map-pin" aria-hidden="true"></span>', iconSize: [18, 18], iconAnchor: [9, 18] }),
      title: place.name, interactive: false
    }).addTo(map);
  }

  async function locatePlace(place: ActivePlace): Promise<void> {
    const waypoint = await loadWaypoint(place.url);
    if (isClosed()) return;
    if (waypoint?.name) place.name = collapseSpaces(waypoint.name);
    renderPlaces();
    const coordinates = waypoint?.coordinates;
    if (place.url === focusUrl && !baseLayer) {
      showPreferredLayer(localStorage.getItem(LAYER_KEY), coordinates);
      // Leaflet ignores a zoom while another one is animating, and cached tracks can
      // be ready to fit right away.
      if (coordinates && !lastView && !all().some(isVisible)) map.setView(coordinates, 13, { animate: false });
    }
    if (coordinates && places.includes(place)) addMarker(place, coordinates);
  }

  async function start(): Promise<void> {
    places = saved.places.map(toPlace);
    if (!places.length) showPreferredLayer(localStorage.getItem(LAYER_KEY), map.getCenter());
    renderPlaces();
    store();
    for (const place of places) void locatePlace(place);

    let found = 0;
    for (const place of [...places]) {
      setStatus(t("builder_searching", { count: found }));
      try {
        const listed = await loadPoiReports(place.url, (partial) => {
          if (!isClosed()) setStatus(t("builder_searching", { count: found + partial.length }));
        }, isClosed);
        if (isClosed()) return;
        found += listed.length;
        // The user may have removed the place meanwhile.
        if (!places.includes(place)) continue;
        for (const report of listed) {
          if (report.geodataCount) addReport(report, place);
          else place.withoutTrack.push(report);
        }
      } catch (error) {
        console.warn("HIKR route builder failed", place.url, error);
        place.failed = true;
      }
      if (isClosed()) return;
      renderReports();
    }
    searching = false;
    refresh();
    const open = pending();
    const known = open.filter((report) => saved.loaded.includes(report.url));
    const fresh = open.filter((report) => !known.includes(report));
    await load(fresh.length <= AUTO_LOAD_LIMIT ? open : known);
    if (isClosed()) return;
    // Only now is the saved route complete. Before, it would be a straight line.
    isRestoring = false;
    refresh();
    if (!work.isBuilding || planner.active || action("plan").disabled) return;
    planner.setActive(true);
    refresh();
  }

  void start();
}

export const routeBuilderFeature: HikrFeature = {
  id: "routeBuilder",
  title: "Route Builder",
  matchesPage: (page) => page.isTopFrame,
  run(context) {
    document.addEventListener("click", (event) => {
      if ((event.target as HTMLElement).closest('[data-hikr-action="route-builder"]')) void startBuilder(context);
    });
    if (location.hash === HASH) void startBuilder(context, !isReload());
    window.addEventListener("hashchange", () => { if (location.hash === HASH) void startBuilder(context); });
    // Another tab may have added or removed places.
    window.addEventListener("storage", (event) => {
      if (event.key !== null && event.key !== COLLECTION_KEY) return;
      const button = context.root.querySelector<HTMLElement>('[data-hikr-action="route-builder"]');
      if (button) button.textContent = builderButtonLabel();
    });
  }
};
