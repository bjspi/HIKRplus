// Pure, DOM-free sorting helpers shared between the content script (overlay sort
// menu + DOM reordering) and the options page (default-sort picker). Keeping this
// free of `document` access means it is unit-testable and safe to import anywhere.

export type SortDir = "asc" | "desc";

export interface SortCriterion {
  key: string;     // dataset key on the card, e.g. "hikrAscent" (data-hikr-ascent)
  label: string;   // German UI label
  drive?: boolean; // requires computed route data (auto or manual)
}

export const SORT_CRITERIA: SortCriterion[] = [
  { key: "hikrDate", label: "Datum" },
  { key: "hikrGradeHike", label: "Wanderschwierigkeit" },
  { key: "hikrGradeMountaineering", label: "Hochtourenschwierigkeit" },
  { key: "hikrGradeClimb", label: "Kletterschwierigkeit" },
  { key: "hikrGradeSki", label: "Skischwierigkeit" },
  { key: "hikrGradeMountainbike", label: "Mountainbike-Schwierigkeit" },
  { key: "hikrGradeViaFerrata", label: "Klettersteigschwierigkeit" },
  { key: "hikrGradeIceClimbing", label: "Eiskletterschwierigkeit" },
  { key: "hikrGradeSnowshoe", label: "Schneeschuhschwierigkeit" },
  { key: "hikrMaxElevation", label: "Höchster Gipfel" },
  { key: "hikrAscent", label: "Anstieg" },
  { key: "hikrDescent", label: "Abstieg" },
  { key: "hikrDistance", label: "Strecke" },
  { key: "hikrDuration", label: "Dauer" },
  { key: "hikrDriveDuration", label: "Fahrtzeit", drive: true },
  { key: "hikrDriveDistance", label: "Fahrtstrecke", drive: true }
];

export const DEFAULT_SORT: { key: string; dir: SortDir } = { key: "hikrDate", dir: "desc" };

export function isDriveKey(key: string): boolean {
  return SORT_CRITERIA.some((c) => c.key === key && c.drive);
}

export function criterionLabel(key: string): string {
  return SORT_CRITERIA.find((c) => c.key === key)?.label ?? key;
}

export function parseMeters(value?: string): number {
  if (!value) return Number.NaN;
  const match = value.replace(/(\d)['’.](?=\d{3}(?!\d))/g, "$1").match(/(\d+(?:[.,]\d+)?)/);
  return match ? Number(match[1].replace(",", ".")) : Number.NaN;
}

export function parseKm(value?: string): number {
  if (!value) return Number.NaN;
  const match = value.match(/(\d+(?:[.,]\d+)?)\s*(?:km|kilomet|chilomet|kilomèt)/i);
  return match ? Number(match[1].replace(",", ".")) : Number.NaN;
}

export function parseDurationMinutes(value?: string): number {
  if (!value) return Number.NaN;
  const hm = value.match(/(\d+):(\d{2})/);
  const days = value.match(/(\d+)\s*(?:Tag|day|giorn|jour)/i);
  if (!hm && !days) return Number.NaN;
  return Number(days?.[1] ?? 0) * 24 * 60 + Number(hm?.[1] ?? 0) * 60 + Number(hm?.[2] ?? 0);
}

const monthNumbers = new Map<string, number>();
for (const locale of ["de", "fr", "it", "en"]) {
  const formatter = new Intl.DateTimeFormat(locale, { month: "long" });
  for (let month = 0; month < 12; month++) {
    monthNumbers.set(formatter.format(new Date(2026, month, 1)).toLowerCase(), month + 1);
  }
}

export function parseHikeDate(value?: string): number {
  if (!value) return Number.NaN;
  const iso = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return Number(iso[1] + iso[2] + iso[3]);
  const local = value.match(/(\d{1,2})\.?\s+(\p{L}+)\s+(\d{4})/u);
  if (!local) return Number.NaN;
  const month = monthNumbers.get(local[2].toLowerCase());
  return month ? Number(local[3]) * 10000 + month * 100 + Number(local[1]) : Number.NaN;
}

// Comparator that always pushes missing/NaN values to the end, in both directions.
export function compareValues(a: number, b: number, dir: SortDir): number {
  const aOk = Number.isFinite(a);
  const bOk = Number.isFinite(b);
  if (!aOk && !bOk) return 0;
  if (!aOk) return 1;
  if (!bOk) return -1;
  return dir === "asc" ? a - b : b - a;
}

// Shared markup for the criterion grid (overlay menu + options page). Buttons carry
// data-sort-key; the active one shows a ▲/▼ arrow for the current direction.
export function buildSortGridHtml(activeKey: string, activeDir: SortDir, includeDrive: boolean): string {
  return SORT_CRITERIA
    .filter((c) => !c.drive || includeDrive)
    .map((c) => {
      const active = c.key === activeKey;
      const arrow = active ? (activeDir === "asc" ? "▲" : "▼") : "";
      return `<button type="button" class="hikr-ext-sort-item${active ? " hikr-ext-sort-active" : ""}" data-sort-key="${c.key}"><span>${c.label}</span><span class="hikr-ext-sort-arrow" aria-hidden="true">${arrow}</span></button>`;
    })
    .join("");
}
