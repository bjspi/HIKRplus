import { collapseSpaces } from "../shared/html";
import { DIFFICULTY_FIELDS, difficultyRank, parseListingDifficulties, type DifficultyField, type TourDifficulties } from "../shared/difficulty";
import { collectHikrTourUrls, mainListingCards } from "../shared/url";
import { nextPage } from "./features/pagination";
import { fetchHikrPage } from "./hikr-page";
import { findAuthorFooter, readGeodataCount } from "./listing-dom";

export interface PoiReport {
  url: string;
  title: string;
  date?: string;
  author?: string;
  grades: TourDifficulties;
  geodataCount: number;
}

/** Accepted grades per discipline (a missing bound means no limit), or false to leave it out. */
export type GradeFilter = Partial<Record<DifficultyField, { min?: number; max?: number } | false>>;

function text(element: Element | null | undefined): string | undefined {
  return collapseSpaces(element?.textContent ?? "") || undefined;
}

export function parsePoiReports(doc: Document, pageUrl: string): PoiReport[] {
  return mainListingCards(doc).flatMap((card) => {
    const [url] = collectHikrTourUrls(card, pageUrl);
    if (!url) return [];
    const footer = findAuthorFooter(card);
    return [{
      url,
      title: text(card.querySelector('strong a[href*="/tour/post"]')) ?? url,
      date: text(card.querySelector(".content-list-intern_table td:last-child")),
      author: text(footer?.querySelector('a[href*="/user/"]')),
      grades: parseListingDifficulties(card),
      geodataCount: readGeodataCount(footer) ?? 0
    }];
  });
}

// The place page itself shows only the latest reports and mixes them with
// reports nearby. Its /tour/ list holds exactly the reports through this place.
export async function loadPoiReports(
  poiUrl: string, onProgress: (reports: PoiReport[]) => void, isCancelled: () => boolean
): Promise<PoiReport[]> {
  const reports = new Map<string, PoiReport>();
  const visited = new Set<string>();
  let url: string | undefined = `${poiUrl}/tour/`;
  while (url && !visited.has(url) && !isCancelled()) {
    visited.add(url);
    const doc = new DOMParser().parseFromString(await fetchHikrPage(url), "text/html");
    // An error or login page is not an empty list.
    if (!mainListingCards(doc).length && !doc.querySelector("h1.title")) throw new Error(`Unexpected page: ${url}`);
    for (const report of parsePoiReports(doc, url)) reports.set(report.url, report);
    onProgress([...reports.values()]);
    url = nextPage(doc, url);
  }
  return [...reports.values()];
}

export function matchesGrades(report: PoiReport, filter: GradeFilter): boolean {
  return DIFFICULTY_FIELDS.every((field) => {
    const rank = difficultyRank(field, report.grades[field]);
    const range = filter[field];
    if (range === undefined || !Number.isFinite(rank)) return true;
    return range !== false && rank >= (range.min ?? -Infinity) && rank <= (range.max ?? Infinity);
  });
}
