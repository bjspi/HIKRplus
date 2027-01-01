import type { GradeFilter } from "./poi-reports";
import { EMPTY_PLAN, type RoutePlan } from "./route-plan";

export const COLLECTION_KEY = "hikr.ext.routeBuilder.collection";
// On its own, because moving the map is no change that another tab has to know about.
const WORK_KEY = "hikr.ext.routeBuilder.work";
/** Steps that can still be undone after a reload. */
const MAX_HISTORY = 50;

export interface BuilderPlace {
  url: string;
  name: string;
}

/** The state of the route builder. It survives closing and leaving the page. */
export interface RouteCollection {
  places: BuilderPlace[];
  filter: GradeFilter;
  /** Report URLs the user deleted, hid or already loaded. */
  removed: string[];
  hidden: string[];
  loaded: string[];
  route: RoutePlan;
}

const EMPTY: RouteCollection = { places: [], filter: {}, removed: [], hidden: [], loaded: [], route: EMPTY_PLAN };

export function readCollection(): RouteCollection {
  try {
    const stored = JSON.parse(localStorage.getItem(COLLECTION_KEY) ?? "{}") as Partial<RouteCollection>;
    return { ...EMPTY, ...stored };
  } catch {
    return { ...EMPTY };
  }
}

/** Returns false when the browser refuses to store the collection. */
export function saveCollection(collection: RouteCollection): boolean {
  try {
    localStorage.setItem(COLLECTION_KEY, JSON.stringify(collection));
    return true;
  } catch {
    return false;
  }
}

export function clearCollection(): void {
  localStorage.removeItem(COLLECTION_KEY);
  localStorage.removeItem(WORK_KEY);
}

/** Where the user left off, so that the next visit goes on from there. */
export interface WorkState {
  /** The places the map was showing. With other places the view no longer fits. */
  places: string;
  view?: { lat: number; lng: number; zoom: number };
  isBuilding: boolean;
  history: RoutePlan[];
}

export function readWork(): WorkState {
  const empty: WorkState = { places: "", isBuilding: false, history: [] };
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(WORK_KEY) ?? "{}") as Partial<WorkState> };
  } catch {
    return empty;
  }
}

export function saveWork(work: WorkState): void {
  try { localStorage.setItem(WORK_KEY, JSON.stringify({ ...work, history: work.history.slice(-MAX_HISTORY) })); } catch { /* only a convenience */ }
}
