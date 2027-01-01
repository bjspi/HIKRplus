import L from "leaflet";
import { devWarn } from "../../shared/dev-log";
import { DIFFICULTY_FIELDS, DIFFICULTY_LABELS, difficultyRank, type DifficultyField } from "../../shared/difficulty";
import { parseGeodata, trackLengthKm, type Track } from "../../shared/geodata";
import { escapeHtml as esc } from "../../shared/html";
import { t } from "../../shared/i18n";
import { sendMessage } from "../../shared/messages";
import type { Coordinates, GeodataCacheRecord, GeodataLink } from "../../shared/types";
import { poiUrl } from "../../shared/url";
import type { FeatureContext, HikrFeature } from "../feature-types";
import { isOnSwissMap, mapyLayer, osmLayer, swisstopoLayer } from "../map-layers";
import { loadPoiReports, matchesGrades, type GradeFilter, type PoiReport } from "../poi-reports";
import { ENRICH_CONCURRENCY, loadTour } from "../tour-data";
import { loadWaypoint } from "../waypoints";

// Popular places have hundreds of reports. Above this number the user filters
// first and starts loading explicitly.
const AUTO_LOAD_LIMIT = 10;
const LAYER_KEY = "hikr.ext.routeBuilder.layer";
// Saturated hues that stand out from the greens, browns and greys of hiking maps.
const COLORS = ["#e6003c", "#0057ff", "#b100e8", "#ff6a00", "#008f8f", "#d6009a", "#5b2be0", "#8f1d00", "#0091e6", "#1f7a00", "#8a5a00", "#111111"];

type LoadState = "idle" | "loading" | "ready" | "empty" | "error";
type LayerId = "swisstopo" | "mapy" | "osm";

interface BuilderReport extends PoiReport {
  color: string;
  state: LoadState;
  shown: boolean;
  links: GeodataLink[];
  tracks: Track[];
  lengthKm: number;
  layer?: L.FeatureGroup;
}

let activeBuilder: HTMLElement | undefined;

function gradeText(report: PoiReport): string {
  return DIFFICULTY_FIELDS.flatMap((field) => report.grades[field] ? [`${DIFFICULTY_LABELS[field]} ${report.grades[field]}`] : []).join(" · ");
}

function shellHtml(layers: [LayerId, string][]): string {
  return `
    <header>
      <strong>${esc(t("builder_title"))}</strong>
      <span class="hikr-ext-builder-place"></span>
      <span class="hikr-ext-builder-status" role="status"></span>
      <div class="hikr-ext-builder-layers" role="group" aria-label="${esc(t("builder_layers"))}">
        ${layers.map(([id, label]) => `<button type="button" data-builder-layer="${id}" aria-pressed="false">${label}</button>`).join("")}
      </div>
      <button type="button" class="hikr-ext-builder-close" data-builder="close" aria-label="${esc(t("builder_close"))}" title="${esc(t("builder_close"))}">✕</button>
    </header>
    <aside>
      <div class="hikr-ext-builder-filter"></div>
      <div class="hikr-ext-builder-actions">
        <button type="button" class="hikr-ext-btn" data-builder="load" disabled></button>
        <button type="button" class="hikr-ext-btn" data-builder="fit" disabled>${esc(t("builder_fit"))}</button>
      </div>
      <ul class="hikr-ext-builder-list"></ul>
      <details class="hikr-ext-builder-rest" hidden><summary></summary><ul></ul></details>
    </aside>
    <div class="hikr-ext-builder-map"></div>
    <div class="hikr-ext-builder-confirm" hidden>
      <div role="alertdialog" aria-modal="true" aria-labelledby="hikr-ext-builder-question">
        <p id="hikr-ext-builder-question">${esc(t("builder_close_question"))}</p>
        <button type="button" class="hikr-ext-btn" data-builder="stay">${esc(t("builder_close_cancel"))}</button>
        <button type="button" class="hikr-ext-btn hikr-ext-builder-danger" data-builder="leave">${esc(t("builder_close_confirm"))}</button>
      </div>
    </div>`;
}

function filterHtml(reports: PoiReport[]): string {
  const rows = DIFFICULTY_FIELDS.flatMap((field) => {
    const graded = reports.filter((report) => Number.isFinite(difficultyRank(field, report.grades[field])));
    if (!graded.length) return [];
    const steps = [...new Map(graded.map((report) => [difficultyRank(field, report.grades[field]), report.grades[field]!]))]
      .sort(([a], [b]) => a - b);
    const select = (bound: "min" | "max") => `<select data-builder-field="${field}" data-builder-bound="${bound}" aria-label="${DIFFICULTY_LABELS[field]}: ${esc(t(bound === "min" ? "builder_from" : "builder_to"))}">
      ${steps.map(([rank, grade], index) => `<option value="${rank}"${index === (bound === "min" ? 0 : steps.length - 1) ? " selected" : ""}>${esc(grade)}</option>`).join("")}
    </select>`;
    return [`<div class="hikr-ext-builder-grade">
      <label><input type="checkbox" data-builder-field="${field}" checked /> ${DIFFICULTY_LABELS[field]} <small>(${graded.length})</small></label>
      ${steps.length > 1 ? `<span>${select("min")} – ${select("max")}</span>` : `<span>${esc(steps[0][1])}</span>`}
    </div>`];
  });
  return rows.length ? `<h3>${esc(t("builder_filter"))}</h3>${rows.join("")}` : "";
}

function readFilter(container: HTMLElement): GradeFilter {
  const filter: GradeFilter = {};
  for (const box of container.querySelectorAll<HTMLInputElement>("input[data-builder-field]")) {
    const field = box.dataset.builderField as DifficultyField;
    const bound = (name: string) => container.querySelector<HTMLSelectElement>(`select[data-builder-field="${field}"][data-builder-bound="${name}"]`);
    const [min, max] = [bound("min"), bound("max")];
    for (const select of [min, max]) if (select) select.disabled = !box.checked;
    if (!box.checked) filter[field] = false;
    else if (min && max) filter[field] = { min: Number(min.value), max: Number(max.value) };
  }
  return filter;
}

function rowHtml(report: BuilderReport): string {
  const info = [gradeText(report), report.date, report.lengthKm ? `${report.lengthKm.toFixed(1)} km` : ""].filter(Boolean).join(" · ");
  const note = report.state === "error" ? t("builder_track_error") : report.state === "empty" ? t("builder_track_empty") : "";
  return `
    <input type="checkbox" ${report.shown ? "checked" : ""} ${report.state === "ready" ? "" : "disabled"} aria-label="${esc(t("builder_show_track", { title: report.title }))}" />
    <span class="hikr-ext-builder-swatch"></span>
    <div>
      <button type="button" data-builder-zoom ${report.state === "ready" ? "" : "disabled"} title="${esc(t("builder_zoom"))}">${esc(report.title)}</button>
      <small>${esc(info)}</small>
      ${note ? `<small class="hikr-ext-builder-note">${esc(note)}</small>` : ""}
    </div>
    <a href="${esc(report.url)}" target="_blank" rel="noopener noreferrer" title="${esc(t("builder_open_report"))}" aria-label="${esc(t("builder_open_report"))}">↗</a>`;
}

function popupHtml(report: BuilderReport): string {
  return `<div class="hikr-ext-map-popup">
    <strong><a href="${esc(report.url)}" target="_blank" rel="noopener noreferrer">${esc(report.title)}</a></strong>
    <div>${esc(gradeText(report))}</div>
    <div>${esc([report.date, report.author, `${report.lengthKm.toFixed(1)} km`].filter(Boolean).join(" · "))}</div>
    <div>${report.links.map((link) => `<a href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">⤓ ${esc(link.format.toUpperCase())}</a>`).join(" · ")}</div>
  </div>`;
}

async function loadTracks(report: BuilderReport): Promise<void> {
  report.state = "loading";
  const tour = await loadTour(report.url);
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
  report.tracks = tracks;
  report.lengthKm = tracks.reduce((sum, track) => sum + trackLengthKm(track), 0);
  report.state = tracks.length ? "ready" : failed ? "error" : "empty";
}

function openBuilder(context: FeatureContext, place: string): void {
  if (activeBuilder) return;
  const mapyKey = context.settings.provider.apiKeys.mapy;
  const layers: [LayerId, string][] = [["swisstopo", "swisstopo"], ...(mapyKey ? [["mapy", "Mapy Outdoor"] as [LayerId, string]] : []), ["osm", "OpenStreetMap"]];
  const overlay = document.createElement("section");
  overlay.className = "hikr-ext-builder";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", t("builder_title"));
  overlay.innerHTML = shellHtml(layers);
  context.root.append(overlay);
  activeBuilder = overlay;
  document.documentElement.classList.add("hikr-ext-builder-open");

  const $ = <T extends HTMLElement>(selector: string) => overlay.querySelector<T>(selector)!;
  const list = $(".hikr-ext-builder-list");
  const filterBox = $(".hikr-ext-builder-filter");
  const loadButton = $<HTMLButtonElement>('[data-builder="load"]');
  const fitButton = $<HTMLButtonElement>('[data-builder="fit"]');
  const confirm = $(".hikr-ext-builder-confirm");
  const closeButton = $<HTMLButtonElement>('[data-builder="close"]');
  const isClosed = () => activeBuilder !== overlay;
  const setStatus = (message: string) => { $(".hikr-ext-builder-status").textContent = message; };

  // Keep the keyboard inside the overlay while it covers the page.
  const covered = [...document.body.children, ...context.root.children]
    .filter((element) => element !== context.root && element !== overlay && !element.hasAttribute("inert"));
  for (const element of covered) element.setAttribute("inert", "");
  closeButton.focus();

  const map = L.map($(".hikr-ext-builder-map"), { renderer: L.canvas({ tolerance: 8 }) }).setView([46.9, 8.3], 9);
  new ResizeObserver(() => { if (!isClosed()) map.invalidateSize(); }).observe(map.getContainer());

  let baseLayer: L.TileLayer | undefined;
  function showLayer(id: LayerId): void {
    baseLayer?.remove();
    baseLayer = (id === "mapy" && mapyKey ? mapyLayer(mapyKey) : id === "swisstopo" ? swisstopoLayer() : osmLayer()).addTo(map);
    for (const button of overlay.querySelectorAll<HTMLElement>("[data-builder-layer]")) {
      button.setAttribute("aria-pressed", String(button.dataset.builderLayer === id));
    }
  }

  let reports: BuilderReport[] = [];
  let filter: GradeFilter = {};
  let loading = false;
  const rows = new Map<BuilderReport, HTMLLIElement>();
  const matching = () => reports.filter((report) => matchesGrades(report, filter));
  const pending = () => matching().filter((report) => report.state === "idle" || report.state === "error");
  const isVisible = (report: BuilderReport) => report.shown && report.state === "ready" && matchesGrades(report, filter);

  function highlight(report: BuilderReport, active: boolean): void {
    rows.get(report)?.classList.toggle("is-active", active);
    report.layer?.eachLayer((line) => {
      const casing = (line.options as L.PolylineOptions).interactive === false;
      (line as L.Polyline).setStyle({ weight: (casing ? 6 : 3) + (active ? 3 : 0) });
    });
    if (active && isVisible(report)) report.layer?.bringToFront();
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
      .on("click", () => rows.get(report)?.scrollIntoView({ block: "nearest" }));
  }

  function fitAll(): void {
    const bounds = L.latLngBounds([]);
    for (const report of reports) if (isVisible(report)) bounds.extend(report.layer!.getBounds());
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [24, 24] });
  }

  function renderRow(report: BuilderReport): void {
    const row = rows.get(report)!;
    row.dataset.state = report.state;
    row.innerHTML = rowHtml(report);
  }

  function refresh(): void {
    for (const report of reports) {
      rows.get(report)!.hidden = !matchesGrades(report, filter);
      if (isVisible(report)) report.layer?.addTo(map);
      else report.layer?.remove();
    }
    const count = pending().length;
    loadButton.textContent = loading ? t("builder_loading") : count || !reports.length ? t("builder_load", { count }) : t("builder_loaded");
    loadButton.disabled = loading || !count;
    loadButton.classList.toggle("hikr-ext-btn-loading", loading);
    fitButton.disabled = !reports.some(isVisible);
    if (!loading && reports.length) {
      setStatus(t("builder_result", { shown: reports.filter(isVisible).length, total: reports.length }));
    }
  }

  async function loadPending(): Promise<void> {
    const queue = pending();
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

  function showReports(all: PoiReport[]): void {
    reports = all.filter((report) => report.geodataCount > 0).map((report, index) => ({
      ...report, color: COLORS[index % COLORS.length], state: "idle", shown: true, links: [], tracks: [], lengthKm: 0
    }));
    for (const report of reports) {
      const row = document.createElement("li");
      row.style.setProperty("--hikr-track", report.color);
      row.addEventListener("mouseenter", () => highlight(report, true));
      row.addEventListener("mouseleave", () => highlight(report, false));
      row.addEventListener("change", (event) => {
        report.shown = (event.target as HTMLInputElement).checked;
        refresh();
      });
      row.addEventListener("click", (event) => {
        if (!(event.target as HTMLElement).closest("[data-builder-zoom]") || !report.layer) return;
        report.shown = true;
        row.querySelector<HTMLInputElement>("input")!.checked = true;
        refresh();
        map.fitBounds(report.layer.getBounds(), { padding: [24, 24] });
      });
      rows.set(report, row);
      list.append(row);
      renderRow(report);
    }
    filterBox.innerHTML = filterHtml(reports);

    const rest = all.filter((report) => !report.geodataCount);
    const details = $(".hikr-ext-builder-rest");
    details.hidden = !rest.length;
    details.querySelector("summary")!.textContent = t("builder_without_track", { count: rest.length });
    details.querySelector("ul")!.innerHTML = rest.map((report) =>
      `<li><a href="${esc(report.url)}" target="_blank" rel="noopener noreferrer">${esc(report.title)}</a> <small>${esc(gradeText(report))}</small></li>`).join("");
    refresh();
  }

  function close(): void {
    activeBuilder = undefined;
    map.remove();
    overlay.remove();
    for (const element of covered) element.removeAttribute("inert");
    document.documentElement.classList.remove("hikr-ext-builder-open");
    context.root.querySelector<HTMLElement>('[data-hikr-action="route-builder"]')?.focus();
  }

  function askToClose(ask: boolean): void {
    confirm.hidden = !ask;
    (ask ? $('[data-builder="stay"]') : closeButton).focus();
  }

  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !confirm.hidden) askToClose(false);
  });
  overlay.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-builder], [data-builder-layer]");
    if (!button) return;
    const layer = button.dataset.builderLayer as LayerId | undefined;
    if (layer) {
      showLayer(layer);
      try { localStorage.setItem(LAYER_KEY, layer); } catch { /* storage may be blocked */ }
    }
    const action = button.dataset.builder;
    if (action === "load") void loadPending();
    if (action === "fit") fitAll();
    if (action === "close") askToClose(true);
    if (action === "stay") askToClose(false);
    if (action === "leave") close();
  });
  filterBox.addEventListener("change", () => {
    filter = readFilter(filterBox);
    refresh();
  });

  async function showPlace(): Promise<void> {
    const waypoint = await loadWaypoint(place);
    if (isClosed()) return;
    const coordinates: Coordinates | undefined = waypoint?.coordinates;
    const onSwissMap = Boolean(coordinates && isOnSwissMap(coordinates));
    const saved = layers.find(([id]) => id === localStorage.getItem(LAYER_KEY))?.[0];
    // swisstopo is blank abroad, so a saved choice only counts where it has data.
    showLayer(saved && (saved !== "swisstopo" || onSwissMap) ? saved : onSwissMap ? "swisstopo" : mapyKey ? "mapy" : "osm");
    $(".hikr-ext-builder-place").textContent = waypoint?.name?.replace(/\s+/g, " ") ?? "";
    if (!coordinates) return;
    if (!reports.some(isVisible)) map.setView(coordinates, 13);
    L.marker(coordinates, {
      icon: L.divIcon({ className: "hikr-ext-map-pin-icon", html: '<span class="hikr-ext-map-pin" aria-hidden="true"></span>', iconSize: [18, 18], iconAnchor: [9, 18] }),
      title: waypoint?.name, interactive: false
    }).addTo(map);
  }

  async function start(): Promise<void> {
    setStatus(t("builder_searching", { count: 0 }));
    try {
      const all = await loadPoiReports(place, (found) => {
        if (!isClosed()) setStatus(t("builder_searching", { count: found.length }));
      }, isClosed);
      if (isClosed()) return;
      showReports(all);
      if (!reports.length) setStatus(t("builder_no_tracks"));
      else if (reports.length <= AUTO_LOAD_LIMIT) await loadPending();
    } catch (error) {
      console.warn("HIKR route builder failed", error);
      if (!isClosed()) setStatus(t("builder_failed"));
    }
  }

  void showPlace();
  void start();
}

export const routeBuilderFeature: HikrFeature = {
  id: "routeBuilder",
  title: "Route Builder",
  matchesPage: (page) => page.isTopFrame && Boolean(poiUrl(page.url)),
  run(context) {
    document.addEventListener("click", (event) => {
      if ((event.target as HTMLElement).closest('[data-hikr-action="route-builder"]')) openBuilder(context, poiUrl(context.page.url)!);
    });
  }
};
