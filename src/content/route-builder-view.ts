import { DIFFICULTY_FIELDS, DIFFICULTY_LABELS, DIFFICULTY_SCALES, difficultyRank, type DifficultyField } from "../shared/difficulty";
import { escapeHtml as esc } from "../shared/html";
import { t } from "../shared/i18n";
import type { GradeFilter, PoiReport } from "./poi-reports";
import { mergeParts, type PlannedRoute } from "../shared/track-network";
import type { BuilderPlace } from "./route-collection";
import { MAX_TOLERANCE, MIN_TOLERANCE } from "./route-plan";

const TRASH_ICON = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.6 9.5h6.8L12 4M6.6 6.5v4.5M9.4 6.5v4.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const OPEN_ICON = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M6.5 3.5h-4v10h10v-4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const FIT_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function gradeText(report: PoiReport): string {
  return DIFFICULTY_FIELDS.flatMap((field) => report.grades[field] ? [`${DIFFICULTY_LABELS[field]} ${report.grades[field]}`] : []).join(" · ");
}

export function reportLink(report: PoiReport, label = report.title): string {
  return `<a href="${esc(report.url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
}

export function shellHtml(layers: [string, string][], opacity: number, minOpacity: number): string {
  return `
    <header>
      <strong>${esc(t("builder_title"))}</strong>
      <span class="hikr-ext-builder-status" role="status"></span>
      <span class="hikr-ext-builder-unsaved" role="alert" hidden>⚠ ${esc(t("builder_not_saved"))}</span>
      <button type="button" class="hikr-ext-btn" data-builder="import" disabled title="${esc(t("builder_import_hint"))}">${esc(t("builder_import"))}</button>
      <button type="button" class="hikr-ext-btn" data-builder="export" disabled title="${esc(t("builder_export_hint"))}">${esc(t("builder_export"))}</button>
      <input type="file" accept=".json,application/json" hidden />
      <button type="button" class="hikr-ext-builder-close" data-builder="close" aria-label="${esc(t("builder_close"))}" title="${esc(t("builder_close"))}">✕</button>
    </header>
    <aside>
      <div class="hikr-ext-builder-map-settings">
        <div class="hikr-ext-builder-layers" role="group" aria-label="${esc(t("builder_layers"))}">
          ${layers.map(([id, label]) => `<button type="button" data-builder-layer="${id}" aria-pressed="false">${label}</button>`).join("")}
        </div>
        <label class="hikr-ext-builder-slider hikr-ext-builder-opacity" title="${esc(t("builder_opacity_hint"))}">
          ${esc(t("builder_opacity"))}
          <input type="range" min="${minOpacity}" max="100" step="5" value="${opacity}" />
          <output></output>
        </label>
      </div>
      <div class="hikr-ext-builder-route">
        <button type="button" class="hikr-ext-btn" data-builder="plan" aria-pressed="false" disabled title="${esc(t("builder_route_hint"))}">${esc(t("builder_route"))}</button>
        <div class="hikr-ext-builder-plan" hidden>${planHtml()}</div>
      </div>
      <div class="hikr-ext-builder-places"></div>
      <p class="hikr-ext-builder-hint" hidden></p>
      <div class="hikr-ext-builder-filter"></div>
      <div class="hikr-ext-builder-actions">
        <button type="button" class="hikr-ext-btn" data-builder="load" hidden></button>
        <button type="button" class="hikr-ext-btn" data-builder="toggle" disabled>${esc(t("builder_hide_all"))}</button>
        <button type="button" class="hikr-ext-btn" data-builder="fit" disabled aria-label="${esc(t("builder_fit"))}" title="${esc(t("builder_fit"))}">${FIT_ICON}</button>
        <button type="button" class="hikr-ext-btn" data-builder="studio" disabled title="${esc(t("builder_studio_hint"))}">${esc(t("builder_studio"))}</button>
      </div>
      <ul class="hikr-ext-builder-list"></ul>
      <div class="hikr-ext-builder-removed" hidden><span></span> <button type="button" data-builder="restore">${esc(t("builder_restore"))}</button></div>
      <details class="hikr-ext-builder-rest" hidden><summary></summary><ul></ul></details>
      <button type="button" class="hikr-ext-builder-clear" data-builder="clear">${TRASH_ICON} ${esc(t("builder_clear"))}</button>
    </aside>
    <div class="hikr-ext-builder-map"></div>
    <div class="hikr-ext-builder-confirm" hidden>
      <div role="alertdialog" aria-modal="true" aria-labelledby="hikr-ext-builder-question">
        <p id="hikr-ext-builder-question"></p>
        <button type="button" class="hikr-ext-btn" data-builder="stay">${esc(t("builder_close_cancel"))}</button>
        <button type="button" class="hikr-ext-btn hikr-ext-builder-primary" data-builder="confirm"></button>
      </div>
    </div>`;
}

export type PlanMode = "draw" | "erase" | "section" | "points";

const modeIcon = (path: string) => `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const MODE_ICONS: Record<PlanMode, string> = {
  draw: modeIcon("M2.5 13.5l.8-3L11 2.8l2.2 2.2-7.7 7.7zM9.5 4.3l2.2 2.2"),
  erase: modeIcon("M6.5 13.5L2.500 9.500 9 3l4.500 4.500-6 6zM5.500 6.500L10 11M6.500 13.500h7"),
  section: modeIcon("M3 13V9M13 7V3M3 11h3.5l3-6H13"),
  points: modeIcon("M4.5 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM14.5 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM4 10.800l7.5-5.700")
};

function planHtml(): string {
  const button = (name: string) => `<button type="button" class="hikr-ext-btn" data-builder="route-${name}" disabled${name === "reports" || name === "studio" ? ` title="${esc(t(`builder_route_${name}_hint`))}"` : ""}>${esc(t(`builder_route_${name}`))}</button>`;
  const modes: [PlanMode, number][] = [["draw", 4], ["erase", 2], ["section", 2], ["points", 4]];
  return `
    <div class="hikr-ext-builder-edit">
      <div class="hikr-ext-builder-layers hikr-ext-builder-modes" role="group" aria-label="${esc(t("builder_mode"))}">
        ${modes.map(([mode]) => `<button type="button" data-route-mode="${mode}" aria-pressed="false">${MODE_ICONS[mode]}<span>${esc(t(`builder_mode_${mode}`))}</span></button>`).join("")}
      </div>
      <details class="hikr-ext-builder-guide"><summary>${esc(t("builder_guide"))}</summary>
      ${modes.map(([mode, count]) => `<ul class="hikr-ext-builder-help" data-route-help="${mode}" hidden>${Array.from({ length: count }, (_, index) => `<li><b>${esc(t(`builder_help_${mode}_${index + 1}_key`))}</b> ${esc(t(`builder_help_${mode}_${index + 1}`))}</li>`).join("")}</ul>`).join("")}
      <small>${esc(t("builder_guide_keys"))}</small>
      </details>
    </div>
    <div class="hikr-ext-builder-result"></div>
    <small class="hikr-ext-builder-note hikr-ext-builder-route-changed" role="status" hidden>${esc(t("builder_route_changed"))}</small>
    <small class="hikr-ext-builder-note hikr-ext-builder-route-note" role="status" hidden></small>
    <div class="hikr-ext-builder-draft" role="status" hidden>
      <span>${esc(t("builder_draft"))}</span>
      <button type="button" class="hikr-ext-btn" data-route-draft="return" title="${esc(t("builder_draft_return_hint"))}">${esc(t("builder_draft_return"))}</button>
      <button type="button" class="hikr-ext-btn" data-route-draft="end" title="${esc(t("builder_draft_end_hint"))}">${esc(t("builder_draft_end"))}</button>
      <button type="button" class="hikr-ext-btn" data-route-draft="discard">${esc(t("builder_draft_discard"))}</button>
    </div>
    <div class="hikr-ext-builder-repeats" hidden>
      <button type="button" class="hikr-ext-btn" data-route-walk title="${esc(t("builder_walk_hint"))}"></button>
    </div>
    <div class="hikr-ext-builder-draft hikr-ext-builder-gap" role="status" hidden>
      <span>${esc(t("builder_gap"))}</span>
      <button type="button" class="hikr-ext-btn" data-route-gap></button>
    </div>
    <div class="hikr-ext-builder-edit">
      <label><input type="checkbox" data-route-round /> ${esc(t("builder_route_round"))}</label>
      <div class="hikr-ext-builder-plan-buttons">${["undo", "reverse"].map(button).join("")}</div>
    </div>
    <div class="hikr-ext-builder-plan-buttons">${["gpx", "reports", "studio"].map(button).join("")}</div>
    <div class="hikr-ext-builder-edit">
      <div class="hikr-ext-builder-parts"></div>
      <label class="hikr-ext-builder-slider" title="${esc(t("builder_route_tolerance_hint"))}">
        ${esc(t("builder_route_tolerance"))}
        <input type="range" min="${MIN_TOLERANCE}" max="${MAX_TOLERANCE}" step="5" data-route-tolerance />
        <output data-route-tolerance-value></output>
      </label>
      <small class="hikr-ext-builder-merged"></small>
      <button type="button" class="hikr-ext-builder-clear" data-builder="route-clear" disabled>${TRASH_ICON} ${esc(t("builder_route_clear"))}</button>
    </div>`;
}

/** Shorter parts are mere changes from one track to the next. */
const MIN_LISTED_PART = 50;

const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;
const distanceText = (metres: number) => metres < 1000 ? `${Math.round(metres)} m` : km(metres);

/** Length, climb and everything the user should double-check. */
export function routeSummaryHtml(route: PlannedRoute | undefined, stops: number, open: string[] = [], repeated = 0): string {
  if (!route?.length) return `<p>${esc(t(stops ? "builder_route_next" : "builder_route_start"))}</p>`;
  const climb = route.ascent || route.descent ? ` · ↑ ${Math.round(route.ascent)} m · ↓ ${Math.round(route.descent)} m` : "";
  const gaps = route.parts.filter((part) => !part.source);
  const warnings = [
    ...open,
    ...(gaps.length ? [t("builder_route_gaps", { count: gaps.length, length: distanceText(gaps.reduce((sum, part) => sum + part.length, 0)) })] : []),
    ...(route.coarseLength > MIN_LISTED_PART ? [t("builder_route_coarse", { length: distanceText(route.coarseLength) })] : [])
  ];
  return `<strong>${km(route.length)}${climb}</strong>${repeated >= MIN_LISTED_PART ? `<small>${esc(t("builder_walk_repeated", { length: distanceText(repeated) }))}</small>` : ""}${warnings.map((text) => `<p class="hikr-ext-builder-warning">⚠ ${esc(text)}</p>`).join("")}`;
}

/** The reports the route is made of, in walking order. */
export function routePartsHtml(route: PlannedRoute | undefined, sourceOf: (url: string | undefined) => (PoiReport & { color: string }) | undefined): string {
  if (!route?.length) return "";
  const parts = mergeParts(route.parts.filter((part) => !part.source || part.length >= MIN_LISTED_PART)).map(({ source: url, length }) => {
    const source = sourceOf(url);
    if (!source) return `<li class="hikr-ext-builder-note"><span>⚠</span>${esc(t("builder_route_straight"))}<small>${distanceText(length)}</small></li>`;
    const grades = DIFFICULTY_FIELDS.flatMap((field) => source.grades[field] ?? []).join("/");
    return `<li><span class="hikr-ext-builder-swatch" style="--hikr-track:${source.color}"></span><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer" title="${esc(source.title)}">${esc(source.title)}</a><small>${esc([grades, distanceText(length)].filter(Boolean).join(" · "))}</small></li>`;
  });
  return `<ol>${parts.join("")}</ol><small>${esc(t("builder_route_grades"))}</small>`;
}

export function startDialogHtml(name: string, count: number): string {
  const choices = [["add", "builder_start_add"], ["fresh", "builder_start_fresh"], ["open", "builder_start_open"], ["cancel", "builder_start_cancel"]];
  return `<div role="alertdialog" aria-modal="true" aria-labelledby="hikr-ext-builder-start-question">
    <p id="hikr-ext-builder-start-question">${esc(t("builder_start_question", { name, count }))}</p>
    ${choices.map(([choice, label]) => `<button type="button" class="hikr-ext-btn${choice === "add" ? " hikr-ext-builder-primary" : ""}" data-builder-start="${choice}">${esc(t(label))}</button>`).join("")}
  </div>`;
}

export function placesHtml(places: (BuilderPlace & { failed: boolean })[]): string {
  return `<h3>${esc(t("builder_places"))}</h3>
    <ul>${places.map((place) => `<li>
      <a href="${esc(place.url)}/" target="_blank" rel="noopener noreferrer">${esc(place.name)}</a>
      ${place.failed ? `<small class="hikr-ext-builder-note">${esc(t("builder_place_failed"))}</small>` : ""}
      <button type="button" data-builder-place="${esc(place.url)}" aria-label="${esc(t("builder_remove_place", { name: place.name }))}" title="${esc(t("builder_remove_place", { name: place.name }))}">✕</button>
    </li>`).join("")}</ul>
    <small>${esc(t("builder_places_hint", { button: t("panel_btn_builder") }))}</small>`;
}

export function filterHtml(reports: PoiReport[], filter: GradeFilter): string {
  const rows = DIFFICULTY_FIELDS.flatMap((field) => {
    const graded = reports.filter((report) => Number.isFinite(difficultyRank(field, report.grades[field])));
    if (!graded.length) return [];
    const active = filter[field];
    const grades = new Map(graded.map((report) => [difficultyRank(field, report.grades[field]), report.grades[field]!]));
    // A chosen limit stays selectable when its report is gone.
    for (const rank of active ? [active.min, active.max] : []) {
      const label = DIFFICULTY_SCALES[field].find((step) => step.value === rank)?.label;
      if (rank !== undefined && label) grades.set(rank, label);
    }
    const steps = [...grades].sort(([a], [b]) => a - b);
    const select = (bound: "min" | "max") => {
      const open = steps[bound === "min" ? 0 : steps.length - 1][0];
      const chosen = (active && active[bound]) ?? open;
      return `<select data-builder-field="${field}" data-builder-bound="${bound}" ${active === false ? "disabled" : ""} aria-label="${DIFFICULTY_LABELS[field]}: ${esc(t(bound === "min" ? "builder_from" : "builder_to"))}">
        ${steps.map(([rank, grade]) => `<option value="${rank === open ? "" : rank}"${rank === chosen ? " selected" : ""}>${esc(grade)}</option>`).join("")}
      </select>`;
    };
    return [`<div class="hikr-ext-builder-grade">
      <label><input type="checkbox" data-builder-field="${field}" ${active === false ? "" : "checked"} /> ${DIFFICULTY_LABELS[field]} <small>(${graded.length})</small></label>
      ${steps.length > 1 ? `<span>${select("min")} – ${select("max")}</span>` : `<span>${esc(steps[0][1])}</span>`}
    </div>`];
  });
  const unrated = reports.filter((report) => !DIFFICULTY_FIELDS.some((field) => Number.isFinite(difficultyRank(field, report.grades[field])))).length;
  const note = unrated ? `<small>${esc(t("builder_unrated", { count: unrated }))}</small>` : "";
  return rows.length ? `<h3>${esc(t("builder_filter"))}</h3>${rows.join("")}${note}` : "";
}

export function readFilter(container: HTMLElement): GradeFilter {
  const filter: GradeFilter = {};
  for (const box of container.querySelectorAll<HTMLInputElement>("input[data-builder-field]")) {
    const field = box.dataset.builderField as DifficultyField;
    const range: { min?: number; max?: number } = {};
    for (const select of container.querySelectorAll<HTMLSelectElement>(`select[data-builder-field="${field}"]`)) {
      select.disabled = !box.checked;
      // The outermost grade means "no limit", so harder reports of a place added later stay visible.
      if (select.value) range[select.dataset.builderBound as "min" | "max"] = Number(select.value);
    }
    filter[field] = box.checked ? range : false;
  }
  return filter;
}

export interface RowState {
  ready: boolean;
  shown: boolean;
  lengthKm: number;
  note: string;
}

export function rowHtml(report: PoiReport, state: RowState): string {
  const info = [gradeText(report), report.date, state.lengthKm ? `${state.lengthKm.toFixed(1)} km` : ""].filter(Boolean).join(" · ");
  const remove = esc(t("builder_remove_track", { title: report.title }));
  return `
    <input type="checkbox" ${state.shown ? "checked" : ""} ${state.ready ? "" : "disabled"} aria-label="${esc(t("builder_show_track", { title: report.title }))}" />
    <span class="hikr-ext-builder-swatch"></span>
    <div>
      <button type="button" data-builder-row="zoom" ${state.ready ? "" : "disabled"} title="${esc(t("builder_zoom"))}">${esc(report.title)}</button>
      <small>${esc(info)}</small>
      ${state.note ? `<small class="hikr-ext-builder-note">${esc(state.note)}</small>` : ""}
    </div>
    <a class="hikr-ext-builder-link" href="${esc(report.url)}" target="_blank" rel="noopener noreferrer" title="${esc(t("builder_open_report"))}" aria-label="${esc(t("builder_open_report"))}">${OPEN_ICON}</a>
    <button type="button" class="hikr-ext-builder-trash" data-builder-row="remove" title="${remove}" aria-label="${remove}">${TRASH_ICON}</button>`;
}
