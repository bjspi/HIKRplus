import type { GradeFilter } from "./poi-reports";
import { EMPTY_PLAN, type RoutePlan } from "./route-plan";

export const COLLECTION_KEY = "hikr.ext.routeBuilder.collection";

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
}
