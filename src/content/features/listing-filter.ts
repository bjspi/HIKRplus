import { findAuthorFooter } from "../listing-dom";
import { CLIMB_FILTER_STEPS, HIKE_FILTER_STEPS } from "../../shared/difficulty";
import {
  DEFAULT_LISTING_FILTER_STATE, DRIVE_FILTER_STEPS, EXTRA_GRADE_FILTERS, clampIndex, coerceState,
  isFilterActive, matchesFilter, visibleFilterState, type ListingFilterState, type ListingValues,
  type GradeStep, type FilterResult
} from "../../shared/listing-filter";
import { resolveFilterVisibility, resolveFilterSliderRanges, SLIDER_SCALES, type SliderKey, type FilterSliderRangeInput, type FilterVisibility } from "../../shared/filter-settings";
import { t } from "../../shared/i18n";
import { SETTINGS_KEY } from "../../shared/settings";
import { mainListingCards } from "../../shared/url";
import type { FeatureContext } from "../feature-types";
import { EVT_TOURS_APPENDED, outstanding } from "../pipeline-status";
import { EVT_LISTING_DATA_CHANGED, hasDriveData, readCardGradeRanks } from "../sort-data";
import { findTourContainer } from "../dom";
import { ensureEnrichmentPipeline, resumeDeferredTours, setEnrichmentFilter } from "./tour-details";

interface ListingMetadata extends ListingValues {
  card: HTMLElement;
  footer?: HTMLElement;
  group: HTMLElement[];
}

const FADE_MS = 180;
const STORAGE_KEY = "hikr.ext.listingFilter.state";

let state: ListingFilterState = { ...DEFAULT_LISTING_FILTER_STATE };
let pipelineListenerInstalled = false;
let activeContext: FeatureContext | undefined;
let settingsListenerInstalled = false;

export function updateListingFilterVisibility(filters?: Partial<FilterVisibility>, ranges: FilterSliderRangeInput | undefined = activeContext?.settings.filterSliderRanges): void {
  if (!activeContext) return;
  activeContext.settings.filters = resolveFilterVisibility(filters);
  activeContext.settings.filterSliderRanges = resolveFilterSliderRanges(ranges);
  state = visibleFilterState(state, activeContext.settings.filters);
  syncPersistedState();
  const menu = activeContext.root.querySelector<HTMLElement>(".hikr-ext-listing-filter-menu");
  if (menu) {
    menu.innerHTML = menuHtml(activeContext);
    renderMenu(menu);
  } else applyListingFilter(state);
}

function installSettingsListener(): void {
  if (settingsListenerInstalled || typeof chrome === "undefined" || !chrome.storage?.onChanged) return;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !changes[SETTINGS_KEY]) return;
    updateListingFilterVisibility(changes[SETTINGS_KEY].newValue?.filters,
      resolveFilterSliderRanges(changes[SETTINGS_KEY].newValue?.filterSliderRanges));
  });
  settingsListenerInstalled = true;
}

function loadPersistedState(): ListingFilterState | undefined {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<ListingFilterState> & { version?: number };
    if ((parsed.version ?? 1) < 2) {
      // Old sliders stored indices of I..VIII; preserve their actual bounds.
      const oldMin = clampIndex(parsed.climbMin, 7, 0);
      const oldMax = clampIndex(parsed.climbMax, 7, 7);
      parsed.climbMin = CLIMB_FILTER_STEPS.findIndex((step) => step.value === (oldMin + 1) * 100);
      parsed.climbMax = oldMin === 0 && oldMax === 7 ? CLIMB_FILTER_STEPS.length - 1
        : CLIMB_FILTER_STEPS.findIndex((step) => step.value === (oldMax + 1) * 100);
    }
    if ((parsed.version ?? 1) < 3) {
      // T3+ was missing from the previous slider; retain saved grade boundaries.
      const oldMin = clampIndex(parsed.hikeMin, 11, 0);
      const oldMax = clampIndex(parsed.hikeMax, 11, 11);
      parsed.hikeMin = oldMin >= 3 ? oldMin + 1 : oldMin;
      parsed.hikeMax = oldMax >= 3 ? oldMax + 1 : oldMax;
    }
    const next = coerceState(parsed);
    return next.persist ? next : undefined;
  } catch {
    return undefined;
  }
}

function syncPersistedState(): void {
  try {
    if (state.persist) localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, version: 3 }));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* localStorage can fail in private or restricted contexts */
  }
}

function readGeodataCount(footer: HTMLElement | undefined): number | undefined {
  if (!footer) return undefined;
  const text = (footer.textContent ?? "").replace(/\s+/g, " ");
  // Hikr uses Geodata in EN/IT and Géodonnées in FR, also in mixed-language
  // lists where additional pages were fetched by the background worker.
  const match = text.match(/\b(?:Geodaten|Geodata|Géodonnées)\s*:\s*(\d+)/i);
  return match ? Number(match[1]) : 0;
}

// Footers are immutable. Grades and driving times may arrive asynchronously and
// must be read afresh on every filter pass (badge parsing is cached in sort-data).
type CachedListingMetadata = Pick<ListingMetadata, "footer" | "group" | "geodataCount">;
const metadataCache = new WeakMap<HTMLElement, CachedListingMetadata>();

function listingMetadataFor(card: HTMLElement): CachedListingMetadata {
  let cached = metadataCache.get(card);
  if (!cached) {
    const footer = findAuthorFooter(card);
    cached = {
      footer,
      group: footer ? [card, footer] : [card],
      geodataCount: readGeodataCount(footer)
    };
    metadataCache.set(card, cached);
  }
  return cached;
}

export function collectListingMetadata(root: ParentNode = document): ListingMetadata[] {
  return mainListingCards(root).map(cardMetadata);
}

function cardMetadata(card: HTMLElement): ListingMetadata {
  const ranks = readCardGradeRanks(card);
  return {
    card,
    ...listingMetadataFor(card),
    hikeGrade: ranks.hikingGrade,
    climbGrade: ranks.climbingGrade,
    mountaineeringGrade: ranks.mountaineeringGrade,
    skiGrade: ranks.skiGrade,
    mountainbikeGrade: ranks.mountainbikeGrade,
    viaFerrataGrade: ranks.viaFerrataGrade,
    iceClimbingGrade: ranks.iceClimbingGrade,
    snowshoeGrade: ranks.snowshoeGrade,
    driveDuration: Number(card.dataset.hikrDriveDuration)
  };
}

// Grades and geodata are part of the list. Driving time is not, so it never
// decides whether a report has to be fetched.
export function isTourFilteredOut(url: string): boolean {
  const value = visibleFilterState(state, activeContext?.settings.filters);
  if (!isFilterActive(value)) return false;
  const card = findTourContainer(url);
  if (!card?.classList.contains("content-list")) return false;
  return !matchesFilter(cardMetadata(card), value, false, false).visible;
}

/** Restore a saved filter before features start loading tour reports. */
export function prepareListingFilter(context: FeatureContext): void {
  activeContext = context;
  const persisted = loadPersistedState();
  if (persisted) state = visibleFilterState(persisted, context.settings.filters);
  setEnrichmentFilter(isTourFilteredOut);
}

function driveSectionAvailable(context: FeatureContext | undefined): boolean {
  return context?.page.pageType === "searchResults"
    || context?.page.pageType === "waypoint"
    || hasDriveData();
}

function applyElementState(el: HTMLElement, result: FilterResult): void {
  el.classList.remove("hikr-ext-listing-filter-muted");
  if (!result.visible) {
    if (el.classList.contains("hikr-ext-listing-filter-fade")) return;
    el.classList.add("hikr-ext-listing-filter-fade");
    window.setTimeout(() => {
      if (el.classList.contains("hikr-ext-listing-filter-fade")) el.classList.add("hikr-ext-listing-filter-hidden");
    }, FADE_MS);
    return;
  }
  el.classList.remove("hikr-ext-listing-filter-hidden", "hikr-ext-listing-filter-fade");
  if (result.unknown) el.classList.add("hikr-ext-listing-filter-muted");
}

// Without a hint, a strict filter just leaves a blank page.
function showEmptyNotice(listings: ListingMetadata[], visible: number): void {
  let notice = document.querySelector<HTMLElement>(".hikr-ext-filter-empty");
  if (visible || !listings.length) return notice?.remove();
  if (!notice) {
    notice = document.createElement("div");
    notice.className = "hikr-ext-filter-empty";
    notice.setAttribute("role", "status");
    const reset = document.createElement("button");
    reset.type = "button";
    reset.textContent = "Filter zurücksetzen";
    reset.addEventListener("click", resetFilter);
    notice.append(document.createElement("span"), reset);
  }
  const text = `Alle ${listings.length} geladenen Touren sind durch den Filter ausgeblendet.`;
  if (notice.firstElementChild!.textContent !== text) notice.firstElementChild!.textContent = text;
  if (listings[0].card.previousElementSibling !== notice) listings[0].card.before(notice);
}

function resetFilter(): void {
  state = { ...DEFAULT_LISTING_FILTER_STATE, persist: state.persist };
  syncPersistedState();
  const menu = activeContext?.root.querySelector<HTMLElement>(".hikr-ext-listing-filter-menu");
  if (menu) renderMenu(menu);
  else applyListingFilter(state);
}

export function applyListingFilter(value: ListingFilterState): { visible: number; total: number } {
  value = visibleFilterState(value, activeContext?.settings.filters);
  let visible = 0;
  const listings = collectListingMetadata();
  const canFilterDrive = hasDriveData();
  const canHideMissingDrive = driveSectionAvailable(activeContext);
  for (const meta of listings) {
    const result = matchesFilter(meta, value, canFilterDrive, canHideMissingDrive);
    if (result.visible) visible++;
    for (const el of meta.group) applyElementState(el, result);
  }
  updateFilterButtonState(isFilterActive(value));
  showEmptyNotice(listings, visible);
  resumeDeferredTours();
  return { visible, total: listings.length };
}

export function resetListingFilterStateForTests(): void {
  state = { ...DEFAULT_LISTING_FILTER_STATE };
  activeContext = undefined;
  updateFilterButtonState(false);
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

function updateFilterButtonState(active: boolean): void {
  document.querySelectorAll<HTMLElement>('[data-hikr-action="filter"]').forEach((button) => {
    button.classList.toggle("hikr-ext-filter-active", active);
  });
}

function rangeLabel(steps: GradeStep[], min: number, max: number): string {
  return `${steps[min].label} - ${steps[max].label}`;
}

function stepPercent(index: number, steps: GradeStep[]): string {
  if (steps.length < 2) return "0%";
  return `${(index / (steps.length - 1)) * 100}%`;
}

function setRangeVisual(menu: HTMLElement, range: string, min: number, max: number, steps: GradeStep[], lower = 0, upper = steps.length - 1): void {
  const el = menu.querySelector<HTMLElement>(`[data-hikr-range="${range}"]`);
  if (!el) return;
  const domain = steps.slice(lower, upper + 1);
  el.style.setProperty("--hikr-filter-start", stepPercent(min - lower, domain));
  el.style.setProperty("--hikr-filter-end", upper === lower ? "100%" : stepPercent(max - lower, domain));
}

function sliderDisplay(key: SliderKey) {
  const steps = SLIDER_SCALES[key];
  const range = resolveFilterSliderRanges(activeContext?.settings.filterSliderRanges)[key];
  const lower = steps.findIndex((step) => step.value === range.min);
  const upper = steps.findIndex((step) => step.value === range.max);
  const min = state[`${key}Min`];
  const max = state[`${key}Max`];
  const active = min !== 0 || max !== steps.length - 1;
  return {
    steps, active, custom: lower !== 0 || upper !== steps.length - 1,
    min: active ? min : lower, max: active ? max : upper,
    lower: active ? Math.min(lower, min) : lower,
    upper: active ? Math.max(upper, max) : upper,
    extended: active && (min < lower || max > upper)
  };
}

function renderCompactSlider(menu: HTMLElement, key: SliderKey): void {
  const display = sliderDisplay(key);
  const { steps, lower, upper, min, max } = display;
  for (const bound of ["min", "max"] as const) {
    const input = menu.querySelector<HTMLInputElement>(`[data-hikr-filter="${key}-${bound}"]`);
    if (!input) continue;
    input.min = String(lower);
    input.max = String(upper);
    input.value = String(bound === "min" ? min : max);
    input.disabled = lower === upper;
    input.setAttribute("aria-valuetext", steps[bound === "min" ? min : max].label);
  }
  setRangeVisual(menu, key, min, max, steps, lower, upper);
  const output = menu.querySelector<HTMLElement>(`[data-hikr-filter-output="${key}"]`);
  if (output) output.textContent = display.custom && !display.active ? "Alle" : rangeLabel(steps, min, max);
  const note = menu.querySelector<HTMLElement>(`[data-hikr-slider-note="${key}"]`);
  if (note) {
    note.hidden = !display.custom;
    note.textContent = display.extended ? "Slider für die gespeicherte Filterauswahl erweitert."
      : `Slider: ${rangeLabel(steps, lower, upper)}${display.active ? "" : " · noch keine Einschränkung"}`;
  }
  menu.querySelector<HTMLElement>(`[data-hikr-apply-range="${key}"]`)?.toggleAttribute("hidden", !display.custom || display.active);
}

function renderMenu(menu: HTMLElement, stats = applyListingFilter(state)): void {
  const driveOutput = menu.querySelector<HTMLElement>('[data-hikr-filter-output="drive"]');
  const result = menu.querySelector<HTMLElement>('[data-hikr-filter-result]');
  const canFilterDrive = hasDriveData();
  if (driveOutput) driveOutput.textContent = canFilterDrive
    ? rangeLabel(DRIVE_FILTER_STEPS, state.driveMin, state.driveMax)
    : "nach Berechnung";
  if (result) result.textContent = `${stats.visible} / ${stats.total}`;
  setRangeVisual(menu, "drive", state.driveMin, state.driveMax, DRIVE_FILTER_STEPS);
  for (const filter of EXTRA_GRADE_FILTERS) {
    const output = menu.querySelector<HTMLElement>(`[data-hikr-filter-output="${filter.key}"]`);
    if (output) output.textContent = rangeLabel(filter.steps, state[filter.min], state[filter.max]);
    setRangeVisual(menu, filter.key, state[filter.min], state[filter.max], filter.steps);
    const min = menu.querySelector<HTMLInputElement>(`[data-hikr-filter="${filter.key}-min"]`);
    const max = menu.querySelector<HTMLInputElement>(`[data-hikr-filter="${filter.key}-max"]`);
    const hide = menu.querySelector<HTMLInputElement>(`[data-hikr-filter="hide-missing-${filter.key}"]`);
    const exclude = menu.querySelector<HTMLInputElement>(`[data-hikr-filter="exclude-${filter.key}"]`);
    if (min) min.value = String(state[filter.min]);
    if (max) max.value = String(state[filter.max]);
    if (hide) hide.checked = state[filter.hide];
    if (exclude) exclude.checked = state[filter.exclude];
    for (const input of [min, max, hide]) if (input) input.disabled = state[filter.exclude];
  }
  for (const input of menu.querySelectorAll<HTMLInputElement>("input[data-hikr-filter]")) {
    const key = input.dataset.hikrFilter;
    if (key === "hide-missing-hike") input.checked = state.hideMissingHike;
    if (key === "hide-missing-climb") input.checked = state.hideMissingClimb;
    if (key === "drive-min") {
      input.value = String(state.driveMin);
      input.disabled = !canFilterDrive;
    }
    if (key === "drive-max") {
      input.value = String(state.driveMax);
      input.disabled = !canFilterDrive;
    }
    if (key === "hide-missing-drive") input.checked = state.hideMissingDrive;
    if (key === "geodata") input.checked = state.geodataOnly;
    if (key === "persist") input.checked = state.persist;
  }
  menu.querySelector<HTMLElement>('[data-hikr-filter-drive-note]')?.toggleAttribute("hidden", canFilterDrive);
  renderCompactSlider(menu, "hike");
  renderCompactSlider(menu, "climb");
}

function syncRange(key: string): void {
  for (const filter of EXTRA_GRADE_FILTERS) {
    if (state[filter.min] <= state[filter.max]) continue;
    if (key === `${filter.key}-min`) state[filter.max] = state[filter.min];
    else state[filter.min] = state[filter.max];
  }
  if (state.hikeMin > state.hikeMax) {
    if (key === "hike-min") state.hikeMax = state.hikeMin;
    else state.hikeMin = state.hikeMax;
  }
  if (state.climbMin > state.climbMax) {
    if (key === "climb-min") state.climbMax = state.climbMin;
    else state.climbMin = state.climbMax;
  }
  if (state.driveMin > state.driveMax) {
    if (key === "drive-min") state.driveMax = state.driveMin;
    else state.driveMin = state.driveMax;
  }
}

function menuHtml(context: FeatureContext): string {
  const visible = resolveFilterVisibility(context.settings.filters);
  const extraGrades = EXTRA_GRADE_FILTERS.filter((filter) => visible[filter.key]).map((filter) => `
    <div class="hikr-ext-filter-section">
      <div class="hikr-ext-filter-label"><span>${filter.label}</span><output data-hikr-filter-output="${filter.key}"></output></div>
      <label class="hikr-ext-filter-subcheck">
        <input type="checkbox" data-hikr-filter="exclude-${filter.key}" />
        <span>${filter.tours} ausblenden</span>
      </label>
      <div class="hikr-ext-filter-range" data-hikr-range="${filter.key}">
        <input type="range" min="0" max="${filter.steps.length - 1}" step="1" data-hikr-filter="${filter.key}-min" aria-label="${filter.label}: minimale Schwierigkeit" />
        <input type="range" min="0" max="${filter.steps.length - 1}" step="1" data-hikr-filter="${filter.key}-max" aria-label="${filter.label}: maximale Schwierigkeit" />
      </div>
      <label class="hikr-ext-filter-subcheck">
        <input type="checkbox" data-hikr-filter="hide-missing-${filter.key}" />
        <span>Einträge ohne ${filter.label}-Schwierigkeit ausblenden</span>
      </label>
    </div>`).join("");
  const driveSection = visible.drive && driveSectionAvailable(context)
    ? `<div class="hikr-ext-filter-section">
      <div class="hikr-ext-filter-label"><span>Fahrtzeit</span><output data-hikr-filter-output="drive"></output></div>
      <div class="hikr-ext-filter-range" data-hikr-range="drive">
        <input type="range" min="0" max="${DRIVE_FILTER_STEPS.length - 1}" step="1" data-hikr-filter="drive-min" aria-label="Minimale Fahrtzeit" />
        <input type="range" min="0" max="${DRIVE_FILTER_STEPS.length - 1}" step="1" data-hikr-filter="drive-max" aria-label="Maximale Fahrtzeit" />
      </div>
      <div class="hikr-ext-filter-note" data-hikr-filter-drive-note>Der Fahrtzeitbereich greift erst bei berechneter Fahrtzeit.</div>
      <label class="hikr-ext-filter-subcheck">
        <input type="checkbox" data-hikr-filter="hide-missing-drive" />
        <span>Einträge ohne Fahrtzeit ausblenden</span>
      </label>
    </div>`
    : "";
  return `
    <div class="hikr-ext-filter-head">
      <span>Filtern</span>
      <button type="button" class="hikr-ext-filter-choose" data-hikr-action="options" data-hikr-section="filters" title="${t("filter_choose_hint")}">⚙ ${t("filter_choose")}</button>
      <span class="hikr-ext-filter-result" data-hikr-filter-result></span>
    </div>
    ${visible.hike ? `<div class="hikr-ext-filter-section">
      <div class="hikr-ext-filter-label"><span>Wandern</span><output data-hikr-filter-output="hike"></output></div>
      <div class="hikr-ext-filter-range" data-hikr-range="hike">
        <input type="range" min="0" max="${HIKE_FILTER_STEPS.length - 1}" step="1" data-hikr-filter="hike-min" aria-label="Minimale Wanderschwierigkeit" />
        <input type="range" min="0" max="${HIKE_FILTER_STEPS.length - 1}" step="1" data-hikr-filter="hike-max" aria-label="Maximale Wanderschwierigkeit" />
      </div>
      <div class="hikr-ext-filter-note" data-hikr-slider-note="hike" hidden></div>
      <button type="button" class="hikr-ext-filter-reset" data-hikr-apply-range="hike" hidden>Bereich anwenden</button>
      <label class="hikr-ext-filter-subcheck">
        <input type="checkbox" data-hikr-filter="hide-missing-hike" />
        <span>Einträge ohne Wanderschwierigkeit ausblenden</span>
      </label>
    </div>` : ""}
    ${visible.climb ? `<div class="hikr-ext-filter-section">
      <div class="hikr-ext-filter-label"><span>Klettern</span><output data-hikr-filter-output="climb"></output></div>
      <div class="hikr-ext-filter-range" data-hikr-range="climb">
        <input type="range" min="0" max="${CLIMB_FILTER_STEPS.length - 1}" step="1" data-hikr-filter="climb-min" aria-label="Minimale Kletterschwierigkeit" />
        <input type="range" min="0" max="${CLIMB_FILTER_STEPS.length - 1}" step="1" data-hikr-filter="climb-max" aria-label="Maximale Kletterschwierigkeit" />
      </div>
      <div class="hikr-ext-filter-note" data-hikr-slider-note="climb" hidden></div>
      <button type="button" class="hikr-ext-filter-reset" data-hikr-apply-range="climb" hidden>Bereich anwenden</button>
      <label class="hikr-ext-filter-subcheck">
        <input type="checkbox" data-hikr-filter="hide-missing-climb" />
        <span>Einträge ohne Kletterschwierigkeit ausblenden</span>
      </label>
    </div>` : ""}
    ${extraGrades}
    ${visible.mountaineering || visible.ski || visible.mountainbike ? '<div class="hikr-ext-filter-note">Hochtouren, Ski und Mountainbike: L = F, WS = PD, ZS = AD, S = D, SS = TD/MD, AS = ED.</div>' : ""}
    ${visible["via-ferrata"] ? '<div class="hikr-ext-filter-note">Klettersteig: K1 = F bis K6 = ED.</div>' : ""}
    ${driveSection}
    ${visible.geodata ? `<label class="hikr-ext-filter-check">
      <input type="checkbox" data-hikr-filter="geodata" />
      <span>Nur mit Geodaten</span>
    </label>` : ""}
    <label class="hikr-ext-filter-check">
      <input type="checkbox" data-hikr-filter="persist" />
      <span>Filter dauerhaft anwenden und offen lassen</span>
    </label>
    <button type="button" class="hikr-ext-filter-reset" data-hikr-filter-reset>Zurücksetzen</button>
  `;
}

function installPipelineListener(root: HTMLElement): void {
  if (pipelineListenerInstalled) return;
  pipelineListenerInstalled = true;
  const refresh = () => {
    const menu = (activeContext?.root ?? root).querySelector<HTMLElement>(".hikr-ext-listing-filter-menu");
    const stats = applyListingFilter(state);
    if (!menu) return;
    const driveSection = menu.querySelector("[data-hikr-range=drive]");
    const showDrive = activeContext?.settings.filters?.drive && driveSectionAvailable(activeContext);
    if (activeContext && Boolean(driveSection) !== Boolean(showDrive)) menu.innerHTML = menuHtml(activeContext);
    renderMenu(menu, stats);
  };
  document.addEventListener(EVT_TOURS_APPENDED, refresh);
  // A page of cached tours can finish within a single frame.
  let queued = false;
  document.addEventListener(EVT_LISTING_DATA_CHANGED, () => {
    if (!outstanding()) return refresh();
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      refresh();
    });
  });
}

export function openListingFilterMenu(context: FeatureContext): void {
  activeContext = context;
  installSettingsListener();
  state = visibleFilterState(state, activeContext.settings.filters);
  syncPersistedState();
  const root = context.root;
  const existing = root.querySelector<HTMLElement>(".hikr-ext-listing-filter-menu");
  if (existing) {
    existing.remove();
    return;
  }
  if (mainListingCards().length === 0) return;

  root.querySelector<HTMLElement>(".hikr-ext-sort-menu")?.remove();
  installPipelineListener(root);

  const host = root.querySelector<HTMLElement>(".hikr-ext-panel main") ?? root;
  const menu = document.createElement("div");
  menu.className = "hikr-ext-listing-filter-menu";
  menu.innerHTML = menuHtml(context);
  const buttonRow = host.querySelector<HTMLElement>(".hikr-ext-button-row");
  if (buttonRow) buttonRow.insertAdjacentElement("afterend", menu);
  else host.append(menu);
  renderMenu(menu);
  if (context.page.tourUrls.length) ensureEnrichmentPipeline(context);

  const updateInput = (event: Event) => {
    const input = (event.target as HTMLElement).closest<HTMLInputElement>("input[data-hikr-filter]");
    if (!input) return;
    const key = input.dataset.hikrFilter ?? "";
    for (const filter of EXTRA_GRADE_FILTERS) {
      if (key === `${filter.key}-min`) state[filter.min] = Number(input.value);
      if (key === `${filter.key}-max`) state[filter.max] = Number(input.value);
      if (key === `hide-missing-${filter.key}`) state[filter.hide] = input.checked;
      if (key === `exclude-${filter.key}`) state[filter.exclude] = input.checked;
    }
    // Both handles use global grade indices even when the displayed domain is
    // shortened. On first interaction, adopt the other visible handle as well.
    for (const slider of ["hike", "climb"] as const) {
      if (key !== `${slider}-min` && key !== `${slider}-max`) continue;
      state[`${slider}Min`] = Number(menu.querySelector<HTMLInputElement>(`[data-hikr-filter="${slider}-min"]`)!.value);
      state[`${slider}Max`] = Number(menu.querySelector<HTMLInputElement>(`[data-hikr-filter="${slider}-max"]`)!.value);
    }
    if (key === "hide-missing-hike") state.hideMissingHike = input.checked;
    if (key === "hide-missing-climb") state.hideMissingClimb = input.checked;
    if (key === "drive-min") state.driveMin = Number(input.value);
    if (key === "drive-max") state.driveMax = Number(input.value);
    if (key === "hide-missing-drive") state.hideMissingDrive = input.checked;
    if (key === "geodata") state.geodataOnly = input.checked;
    if (key === "persist") state.persist = input.checked;
    syncRange(key);
    syncPersistedState();
    renderMenu(menu);
  };
  menu.addEventListener("input", updateInput);
  menu.addEventListener("change", updateInput);

  menu.addEventListener("click", (event) => {
    const apply = (event.target as HTMLElement).closest<HTMLElement>("[data-hikr-apply-range]");
    const key = apply?.dataset.hikrApplyRange;
    if (key === "hike" || key === "climb") {
      const display = sliderDisplay(key);
      state[`${key}Min`] = display.lower;
      state[`${key}Max`] = display.upper;
      syncPersistedState();
      renderMenu(menu);
      return;
    }
    const reset = (event.target as HTMLElement).closest("[data-hikr-filter-reset]");
    if (!reset) return;
    resetFilter();
  });
}

export function initializeListingFilter(context: FeatureContext): void {
  activeContext = context;
  installSettingsListener();
  const persisted = loadPersistedState() ?? (state.persist ? state : undefined);
  if (!persisted) return;
  state = visibleFilterState(persisted, activeContext.settings.filters);
  syncPersistedState();
  installPipelineListener(context.root);
  if (context.page.tourUrls.length) ensureEnrichmentPipeline(context);
  if (context.root.querySelector(".hikr-ext-panel")) openListingFilterMenu(context);
  else applyListingFilter(state);
}
