import L from "leaflet";
import { devWarn } from "../../shared/dev-log";
import { parseGeodata, trackLengthKm, type Track } from "../../shared/geodata";
import { collapseSpaces, escapeHtml as esc } from "../../shared/html";
import { t } from "../../shared/i18n";
import { sendMessage } from "../../shared/messages";
import type { Coordinates, GeodataCacheRecord, GeodataLink } from "../../shared/types";
import { poiUrl } from "../../shared/url";
import type { FeatureContext, HikrFeature } from "../feature-types";
import { isOnSwissMap, mapyLayer, osmLayer, swisstopoLayer } from "../map-layers";
import { loadPoiReports, matchesGrades, type GradeFilter, type PoiReport } from "../poi-reports";
import { BuilderFileError, parseBuilderFile, serializeBuilder, type SharedBuilder } from "../route-builder-file";
import { filterHtml, gradeText, placesHtml, readFilter, reportLink, rowHtml, shellHtml, startDialogHtml } from "../route-builder-view";
import { routeGpx } from "../route-plan";
import { createRoutePlanner } from "../route-planner";
import { clearCollection, COLLECTION_KEY, readCollection, saveCollection, type BuilderPlace, type RouteCollection } from "../route-collection";
import { ENRICH_CONCURRENCY, loadTour } from "../tour-data";
import { loadWaypoint } from "../waypoints";

// Popular places have hundreds of reports. Above this number the user filters
// first and starts loading explicitly.
const AUTO_LOAD_LIMIT = 10;
const LAYER_KEY = "hikr.ext.routeBuilder.layer";
const OPACITY_KEY = "hikr.ext.routeBuilder.mapOpacity";
const MIN_OPACITY = 10;
// Saturated hues that stand out from the greens, browns and greys of hiking maps.
const COLORS = ["#e6003c", "#0057ff", "#b100e8", "#ff6a00", "#008f8f", "#d6009a", "#5b2be0", "#8f1d00", "#0091e6", "#1f7a00", "#8a5a00", "#111111"];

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
  let failed = !links.length;
  for (const link of links) {
    try {
      const { geodata } = await sendMessage<{ geodata: GeodataCacheRecord }>({ type: "GET_GEODATA", url: link.url });
      tracks.push(...parseGeodata(geodata.text));
    } catch (error) {
      failed = true;
      devWarn("builder", "track failed", link.url, error);
    }
  }
  report.links = links;
  report.text = tour?.reportText || undefined;
  report.tracks = tracks;
  report.lengthKm = tracks.reduce((sum, track) => sum + trackLengthKm(track), 0);
  report.state = tracks.length ? "ready" : failed ? "error" : "empty";
}

function toPlace({ url, name }: BuilderPlace): ActivePlace {
  return { url, name, failed: false, withoutTrack: [] };
}

function placeName(url: string): string {
  // "Name_of_the_place_123": the number at the end is the ID.
  const words = decodeURIComponent(url.split("/dir/")[1]).split("_");
  return (words.length > 1 ? words.slice(0, -1) : words).join(" ");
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
  dialog.querySelector<HTMLElement>('[data-builder-start="add"]')!.focus();
  return new Promise((resolve) => {
    const finish = (choice: StartChoice) => {
      dialog.remove();
      resolve(choice);
    };
    dialog.addEventListener("keydown", (event) => { if (event.key === "Escape") finish("cancel"); });
    dialog.addEventListener("click", (event) => {
      const choice = (event.target as HTMLElement).closest<HTMLElement>("[data-builder-start]")?.dataset.builderStart;
      if (choice) finish(choice as StartChoice);
    });
  });
}

async function startBuilder(context: FeatureContext): Promise<void> {
  if (activeBuilder || context.root.querySelector(".hikr-ext-builder-start")) return;
  const saved = readCollection();
  const url = poiUrl(context.page.url);
  const isNew = url !== undefined && !saved.places.some((place) => place.url === url);
  const choice = isNew && saved.places.length ? await askHowToStart(context, placeName(url), saved.places.length) : "add";
  if (choice === "cancel") return;
  if (choice === "fresh") clearCollection();
  const collection = readCollection();
  if (isNew && choice !== "open") collection.places = [...collection.places, { url, name: placeName(url) }];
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

  const map = L.map($(".hikr-ext-builder-map"), { renderer: L.canvas({ tolerance: 8 }) }).setView([46.9, 8.3], 9);
  new ResizeObserver(() => { if (!isClosed()) map.invalidateSize(); }).observe(map.getContainer());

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
  const pending = () => all().filter((report) => isListed(report) && (report.state === "idle" || report.state === "error"));

  const planner = createRoutePlanner(map, $(".hikr-ext-builder-plan"), saved.route, store);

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
    const note = state === "error" ? t("builder_track_error") : state === "empty" ? t("builder_track_empty") : "";
    report.row.dataset.state = state;
    report.row.innerHTML = rowHtml(report, { ready: state === "ready", shown, lengthKm, note });
  }

  // Every change is kept right away, so the builder can be closed at any time.
  function store(): void {
    // Until every list is read, earlier choices for the missing reports must survive.
    const incomplete = searching || places.some((place) => place.failed);
    const urls = (earlier: string[], matches: (report: BuilderReport) => boolean) => [
      ...all().filter(matches).map((report) => report.url),
      ...(incomplete ? earlier.filter((url) => !reports.has(url)) : [])
    ];
    const stored = saveCollection({
      places: places.map(({ url, name }) => ({ url, name })),
      filter,
      removed: urls(saved.removed, (report) => report.removed),
      hidden: urls(saved.hidden, (report) => !report.shown),
      loaded: urls(saved.loaded, (report) => report.state === "ready" || report.state === "loading"),
      route: planner.plan
    });
    if (!stored) devWarn("builder", "collection not stored");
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
    load.classList.toggle("hikr-ext-btn-loading", loading);
    action("import").disabled = searching || loading;
    action("export").disabled = searching || loading || !places.length;
    const anyVisible = all().some(isVisible);
    action("fit").disabled = !anyVisible;
    action("plan").disabled = !planner.active && (searching || loading || !anyVisible);
    action("plan").setAttribute("aria-pressed", String(planner.active));
    action("plan").textContent = t(planner.active ? "builder_route_done" : "builder_route");
    if (!searching && !loading) planner.update(all().filter(isVisible));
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
        if (report.state === "ready") report.layer = createLayer(report);
        done++;
        renderRow(report);
        refresh();
        progress();
      }
    }
    await Promise.all(Array.from({ length: Math.min(ENRICH_CONCURRENCY, total) }, worker));
    if (isClosed()) return;
    loading = false;
    refresh();
    fitAll();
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
      places: new Set([place]), links: [], tracks: [], lengthKm: 0, row: document.createElement("li")
    };
    const { row } = entry;
    row.style.setProperty("--hikr-track", entry.color);
    row.addEventListener("mouseenter", () => highlight(entry, true));
    row.addEventListener("mouseleave", () => highlight(entry, false));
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
    dropPlace(place);
    renderReports();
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
    map.remove();
    overlay.remove();
    for (const element of covered) element.removeAttribute("inert");
    document.documentElement.classList.remove("hikr-ext-builder-open");
    const button = context.root.querySelector<HTMLElement>('[data-hikr-action="route-builder"]');
    if (!button) return;
    button.textContent = builderButtonLabel();
    button.focus();
  }

  const fileName = (extension: string) => {
    const names = places.map((place) => place.name).join(" ").split(" ").filter((word) => word && word !== "-").join("-").slice(0, 60);
    return `hikr-routen_${names}_${new Date().toISOString().slice(0, 10)}.${extension}`;
  };

  function exportGpx(): void {
    const result = planner.result();
    if (!result) return;
    const name = places.map((place) => place.name).join(" – ") || t("builder_title");
    download(routeGpx(name, result.route, result.sources), "application/gpx+xml", fileName("gpx"));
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
    download(serializeBuilder(shared, planner.result()?.route), "application/json", fileName("json"));
  }

  let imported: SharedBuilder | undefined;
  async function readImport(file: File): Promise<void> {
    try {
      imported = parseBuilderFile(await file.text());
      if (!isClosed()) ask("import");
    } catch (error) {
      if (!isClosed()) setStatus(t(error instanceof BuilderFileError && error.reason === "newer" ? "builder_import_newer" : "builder_import_invalid"));
    }
  }

  function applyImport(): void {
    if (!imported) return;
    const shared = imported;
    imported = undefined;
    stay();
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
      entry.lengthKm = entry.tracks.reduce((sum, track) => sum + trackLengthKm(track), 0);
      entry.layer = createLayer(entry);
    }
    for (const report of all()) renderRow(report);
    opacity.value = String(clampOpacity(shared.opacity));
    applyOpacity();
    const position = places.find((place) => place.coordinates)?.coordinates;
    showPreferredLayer(shared.layer, position);
    renderReports();
    if (position) map.setView(position, 13, { animate: false });
    fitAll();
  }

  let asker: HTMLElement | undefined;
  function ask(from: "clear" | "import"): void {
    asker = action(from);
    $("#hikr-ext-builder-question").textContent = from === "import"
      ? t("builder_import_question", { places: imported!.places.map((place) => place.name).join(", "), count: imported!.reports.filter((report) => report.tracks.length).length })
      : t("builder_clear_question");
    action("discard").hidden = from === "import";
    action("apply-import").hidden = from !== "import";
    confirm.hidden = false;
    action("stay").focus();
  }

  function stay(): void {
    confirm.hidden = true;
    asker?.focus();
  }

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
    clear: () => ask("clear"),
    stay,
    export: exportView,
    import: () => $("input[type=file]").click(),
    "apply-import": applyImport,
    discard() {
      clearCollection();
      close();
    }
  };
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !confirm.hidden) stay();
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
      if (coordinates && !all().some(isVisible)) map.setView(coordinates, 13, { animate: false });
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
    // Another tab may have added or removed places.
    window.addEventListener("storage", (event) => {
      if (event.key !== null && event.key !== COLLECTION_KEY) return;
      const button = context.root.querySelector<HTMLElement>('[data-hikr-action="route-builder"]');
      if (button) button.textContent = builderButtonLabel();
    });
  }
};
