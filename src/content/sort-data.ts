import { findAuthorFooter } from "./listing-dom";
import { mainListingCards } from "../shared/url";
import type { RouteResult, TourCacheRecord } from "../shared/types";
import { DIFFICULTY_DATA_KEYS, DIFFICULTY_FIELDS, difficultyRank, parseListingDifficulties, type DifficultyField } from "../shared/difficulty";
import {
  type SortDir,
  compareValues,
  parseDurationMinutes,
  parseHikeDate,
  parseKm,
  parseMeters
} from "../shared/sort";

// Sortable values are stored as numeric data-hikr-* attributes on each .content-list
// card. Keys are dataset (camelCase) keys, e.g. "hikrAscent" -> data-hikr-ascent.

function setNum(card: HTMLElement, key: string, value: number): void {
  if (Number.isFinite(value)) card.dataset[key] = String(value);
  else delete card.dataset[key];
}

export const EVT_LISTING_DATA_CHANGED = "hikr:ext:listing-data-changed";
type GradeRanks = Record<DifficultyField, number>;
const badgeRanks = new WeakMap<HTMLElement, GradeRanks>();
const tourRanks = new WeakMap<HTMLElement, GradeRanks>();

export function readCardGradeRanks(card: HTMLElement): GradeRanks {
  const details = tourRanks.get(card);
  if (details) return details;
  let ranks = badgeRanks.get(card);
  if (!ranks) {
    const grades = parseListingDifficulties(card);
    ranks = Object.fromEntries(DIFFICULTY_FIELDS.map((field) => [field, difficultyRank(field, grades[field])])) as GradeRanks;
    badgeRanks.set(card, ranks);
  }
  return ranks;
}

export function writeCardGrades(card: HTMLElement): void {
  const ranks = readCardGradeRanks(card);
  for (const field of DIFFICULTY_FIELDS) setNum(card, DIFFICULTY_DATA_KEYS[field], ranks[field]);
}

export function ensureAllCardGrades(): void {
  mainListingCards().forEach(writeCardGrades);
}

// Detail-based values come from the enriched tour record.
export function writeTourSortData(card: HTMLElement, tour: TourCacheRecord): void {
  tourRanks.set(card, Object.fromEntries(DIFFICULTY_FIELDS.map((field) => [field, difficultyRank(field, tour[field])])) as GradeRanks);
  writeCardGrades(card);
  setNum(card, "hikrAscent", parseMeters(tour.heightGain));
  setNum(card, "hikrDescent", parseMeters(tour.heightLoss));
  setNum(card, "hikrDistance", parseKm(tour.routeLength));
  setNum(card, "hikrDuration", parseDurationMinutes(tour.tourDuration));
  setNum(card, "hikrMaxElevation", tour.maxElevation ?? Number.NaN);
  setNum(card, "hikrDate", parseHikeDate(tour.dateOfHike));
  document.dispatchEvent(new Event(EVT_LISTING_DATA_CHANGED));
}

export function writeDriveSortData(card: HTMLElement | null | undefined, route: RouteResult): void {
  if (!card) return;
  setNum(card, "hikrDriveDistance", route.distanceMeters / 1000);
  setNum(card, "hikrDriveDuration", route.durationSeconds / 60);
  document.dispatchEvent(new Event(EVT_LISTING_DATA_CHANGED));
}

export function sortCards(key: string, dir: SortDir): void {
  ensureAllCardGrades();
  const cards = mainListingCards();
  if (cards.length < 2) return;
  // Keep the native pager and the scroll trigger below the list.
  const marker = document.createComment("tour order");
  cards[0].before(marker);
  const groups = cards.map((card) => ({ card, footer: findAuthorFooter(card), value: Number(card.dataset[key]) }));
  groups.sort((a, b) => compareValues(a.value, b.value, dir));
  const sorted = document.createDocumentFragment();
  for (const { card, footer } of groups) {
    sorted.append(card);
    if (footer) sorted.append(footer);
  }
  marker.replaceWith(sorted);
}

export function hasDriveData(): boolean {
  return mainListingCards().some((card) => card.dataset.hikrDriveDuration !== undefined);
}
