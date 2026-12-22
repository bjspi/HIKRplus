import {
  type SortDir,
  buildSortGridHtml,
  criterionLabel,
  isDriveKey
} from "../../shared/sort";
import type { FeatureContext } from "../feature-types";
import { EVT_TOURS_APPENDED, EVT_TOURS_RESUMED, isIdle, listingReady, onPipelineChange } from "../pipeline-status";
import { ensureAllCardGrades, hasDriveData, sortCards } from "../sort-data";
import { ensureEnrichmentPipeline } from "./tour-details";
import { startAutoRouting } from "./routes";

let dismissSortMenu: (() => void) | undefined;
let activeKey = "";
let activeDir: SortDir = "asc";

function renderList(menu: HTMLElement): void {
  const list = menu.querySelector<HTMLElement>(".hikr-ext-sort-list");
  if (list) list.innerHTML = buildSortGridHtml(activeKey, activeDir, hasDriveData());
  const note = menu.querySelector<HTMLElement>(".hikr-ext-sort-note");
  if (note) note.hidden = hasDriveData();
}

export function openSortMenu(context: FeatureContext): void {
  // Seed from the configured default the first time the menu is opened.
  if (!activeKey) {
    activeKey = context.settings.sort.key;
    activeDir = context.settings.sort.dir;
  }

  const root = context.root;
  const existing = root.querySelector<HTMLElement>(".hikr-ext-sort-menu");
  if (existing) {
    existing.remove();
    dismissSortMenu?.();
    return;
  }
  const host = root.querySelector<HTMLElement>(".hikr-ext-panel main") ?? root;

  // Grades come straight from the list markup; make them available immediately.
  ensureAllCardGrades();
  ensureEnrichmentPipeline(context);

  const menu = document.createElement("div");
  menu.className = "hikr-ext-sort-menu";
  menu.innerHTML = `
    <div class="hikr-ext-sort-head">Sortieren nach</div>
    <div class="hikr-ext-sort-list"></div>
    <div class="hikr-ext-sort-note">Fahrtzeit / Fahrtstrecke nach Routenberechnung verfügbar</div>
  `;
  const buttonRow = host.querySelector<HTMLElement>(".hikr-ext-button-row");
  if (buttonRow) buttonRow.insertAdjacentElement("afterend", menu);
  else host.append(menu);
  renderList(menu);

  if (!isIdle()) {
    const unsubscribe = onPipelineChange(() => {
      if (!isIdle() && menu.isConnected) return;
      unsubscribe();
      if (menu.isConnected) renderList(menu);
    });
  }

  menu.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-sort-key]");
    if (!button) return;
    const key = button.dataset.sortKey ?? "";
    if (key === activeKey) activeDir = activeDir === "asc" ? "desc" : "asc";
    else {
      activeKey = key;
      activeDir = "asc";
    }
    requestSort(context);
    renderList(menu);
  });

  // Close when clicking elsewhere (but not on the Sortieren button, which toggles).
  const onOutside = (event: MouseEvent) => {
    const target = event.target as HTMLElement;
    if (menu.contains(target) || target.closest('[data-hikr-action="sort"]')) return;
    menu.remove();
    document.removeEventListener("click", onOutside, true);
  };
  dismissSortMenu?.();
  dismissSortMenu = () => document.removeEventListener("click", onOutside, true);
  document.addEventListener("click", onOutside, true);
}

function autosortIndicator(root: HTMLElement): HTMLElement | undefined {
  const host = root.querySelector<HTMLElement>(".hikr-ext-panel main");
  if (!host) return undefined;
  let el = host.querySelector<HTMLElement>(".hikr-ext-autosort");
  if (!el) {
    el = document.createElement("div");
    el.className = "hikr-ext-autosort";
    const buttonRow = host.querySelector<HTMLElement>(".hikr-ext-button-row");
    if (buttonRow) buttonRow.insertAdjacentElement("beforebegin", el);
    else host.prepend(el);
  }
  return el;
}

function arrow(dir: SortDir): string {
  return dir === "asc" ? "▲" : "▼";
}

export function runAutoSort(context: FeatureContext): void {
  const { sort } = context.settings;
  if (!sort.auto) return;
  if (isDriveKey(sort.key) && context.settings.provider.routeProvider === "brouter") return;

  activeKey = sort.key;
  activeDir = sort.dir;

  // Make sure the data we need is actually being produced.
  ensureEnrichmentPipeline(context);
  if (isDriveKey(sort.key) && context.settings.features.routeTravelTimes) startAutoRouting(context); // driving times are required for this key

  requestSort(context);
}

// Sort the initial results and each new batch once its details and routes are ready.
let watchingPages = false;
let cancelPendingSort: (() => void) | undefined;

function requestSort(context: FeatureContext): void {
  if (!watchingPages) {
    document.addEventListener(EVT_TOURS_APPENDED, () => requestSort(context));
    document.addEventListener(EVT_TOURS_RESUMED, () => requestSort(context));
    watchingPages = true;
  }
  cancelPendingSort?.();
  const indicator = autosortIndicator(context.root);
  const label = criterionLabel(activeKey);
  const ready = isDriveKey(activeKey) ? isIdle : listingReady;
  const finish = () => {
    if (!ready()) return;
    cancelPendingSort?.();
    cancelPendingSort = undefined;
    sortCards(activeKey, activeDir);
    if (indicator) {
      indicator.classList.remove("hikr-ext-autosort-loading");
      indicator.innerHTML = `↕ Sortiert nach <b>${label}</b> ${arrow(activeDir)}`;
    }
  };
  if (ready()) return finish();
  if (indicator) {
    indicator.classList.add("hikr-ext-autosort-loading");
    indicator.innerHTML = `<span class="hikr-ext-sort-spinner" aria-hidden="true"></span> Sortiere nach <b>${label}</b> … <span class="hikr-ext-autosort-hint">(lädt${isDriveKey(activeKey) ? " Fahrtzeiten" : ""})</span>`;
  }
  cancelPendingSort = onPipelineChange(finish);
}
