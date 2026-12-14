import { SAC_FILTER_STEPS, MOUNTAINBIKE_FILTER_STEPS, CLIMB_FILTER_STEPS, HIKE_FILTER_STEPS,
  VIA_FERRATA_FILTER_STEPS, ICE_CLIMBING_FILTER_STEPS, SNOWSHOE_FILTER_STEPS } from "./difficulty";
import { resolveFilterVisibility, type FilterVisibility } from "./filter-settings";

export interface GradeStep {
  label: string;
  value: number;
}

export interface ListingFilterState {
  hikeMin: number;
  hikeMax: number;
  hideMissingHike: boolean;
  climbMin: number;
  climbMax: number;
  hideMissingClimb: boolean;
  mountaineeringMin: number;
  mountaineeringMax: number;
  hideMissingMountaineering: boolean;
  excludeMountaineering: boolean;
  skiMin: number;
  skiMax: number;
  hideMissingSki: boolean;
  excludeSki: boolean;
  mountainbikeMin: number;
  mountainbikeMax: number;
  hideMissingMountainbike: boolean;
  excludeMountainbike: boolean;
  viaFerrataMin: number;
  viaFerrataMax: number;
  hideMissingViaFerrata: boolean;
  excludeViaFerrata: boolean;
  iceClimbingMin: number;
  iceClimbingMax: number;
  hideMissingIceClimbing: boolean;
  excludeIceClimbing: boolean;
  snowshoeMin: number;
  snowshoeMax: number;
  hideMissingSnowshoe: boolean;
  excludeSnowshoe: boolean;
  driveMin: number;
  driveMax: number;
  hideMissingDrive: boolean;
  geodataOnly: boolean;
  persist: boolean;
}

export interface ListingValues {
  hikeGrade: number;
  climbGrade: number;
  mountaineeringGrade: number;
  skiGrade: number;
  mountainbikeGrade: number;
  viaFerrataGrade: number;
  iceClimbingGrade: number;
  snowshoeGrade: number;
  driveDuration: number;
  geodataCount: number | undefined;
}

export interface FilterResult {
  visible: boolean;
  unknown: boolean;
}

export const EXTRA_GRADE_FILTERS = [
  { key: "mountaineering", label: "Hochtouren", tours: "Hochtouren", min: "mountaineeringMin", max: "mountaineeringMax", hide: "hideMissingMountaineering", exclude: "excludeMountaineering", grade: "mountaineeringGrade", steps: SAC_FILTER_STEPS },
  { key: "ski", label: "Ski", tours: "Skitouren", min: "skiMin", max: "skiMax", hide: "hideMissingSki", exclude: "excludeSki", grade: "skiGrade", steps: SAC_FILTER_STEPS },
  { key: "mountainbike", label: "Mountainbike", tours: "Mountainbiketouren", min: "mountainbikeMin", max: "mountainbikeMax", hide: "hideMissingMountainbike", exclude: "excludeMountainbike", grade: "mountainbikeGrade", steps: MOUNTAINBIKE_FILTER_STEPS },
  { key: "via-ferrata", label: "Klettersteig", tours: "Klettersteigtouren", min: "viaFerrataMin", max: "viaFerrataMax", hide: "hideMissingViaFerrata", exclude: "excludeViaFerrata", grade: "viaFerrataGrade", steps: VIA_FERRATA_FILTER_STEPS },
  { key: "ice-climbing", label: "Eisklettern", tours: "Eisklettertouren", min: "iceClimbingMin", max: "iceClimbingMax", hide: "hideMissingIceClimbing", exclude: "excludeIceClimbing", grade: "iceClimbingGrade", steps: ICE_CLIMBING_FILTER_STEPS },
  { key: "snowshoe", label: "Schneeschuh", tours: "Schneeschuhtouren", min: "snowshoeMin", max: "snowshoeMax", hide: "hideMissingSnowshoe", exclude: "excludeSnowshoe", grade: "snowshoeGrade", steps: SNOWSHOE_FILTER_STEPS }
] as const;

const GRADE_FILTERS = [
  { min: "hikeMin", max: "hikeMax", hide: "hideMissingHike", grade: "hikeGrade", steps: HIKE_FILTER_STEPS },
  { min: "climbMin", max: "climbMax", hide: "hideMissingClimb", grade: "climbGrade", steps: CLIMB_FILTER_STEPS },
  ...EXTRA_GRADE_FILTERS
] as const;

function driveStep(minutes: number): GradeStep {
  if (minutes < 60) return { label: `${minutes} min`, value: minutes };
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return { label: rest ? `${hours} h ${rest}` : `${hours} h`, value: minutes };
}

export const DRIVE_FILTER_STEPS: GradeStep[] = [
  ...Array.from({ length: 13 }, (_, index) => driveStep(index * 5)),
  ...Array.from({ length: 24 }, (_, index) => driveStep(70 + index * 10))
];

export const DEFAULT_LISTING_FILTER_STATE: ListingFilterState = {
  hikeMin: 0,
  hikeMax: HIKE_FILTER_STEPS.length - 1,
  hideMissingHike: false,
  climbMin: 0,
  climbMax: CLIMB_FILTER_STEPS.length - 1,
  hideMissingClimb: false,
  mountaineeringMin: 0,
  mountaineeringMax: SAC_FILTER_STEPS.length - 1,
  hideMissingMountaineering: false,
  excludeMountaineering: false,
  skiMin: 0,
  skiMax: SAC_FILTER_STEPS.length - 1,
  hideMissingSki: false,
  excludeSki: false,
  mountainbikeMin: 0,
  mountainbikeMax: MOUNTAINBIKE_FILTER_STEPS.length - 1,
  hideMissingMountainbike: false,
  excludeMountainbike: false,
  viaFerrataMin: 0,
  viaFerrataMax: VIA_FERRATA_FILTER_STEPS.length - 1,
  hideMissingViaFerrata: false,
  excludeViaFerrata: false,
  iceClimbingMin: 0,
  iceClimbingMax: ICE_CLIMBING_FILTER_STEPS.length - 1,
  hideMissingIceClimbing: false,
  excludeIceClimbing: false,
  snowshoeMin: 0,
  snowshoeMax: SNOWSHOE_FILTER_STEPS.length - 1,
  hideMissingSnowshoe: false,
  excludeSnowshoe: false,
  driveMin: 0,
  driveMax: DRIVE_FILTER_STEPS.length - 1,
  hideMissingDrive: false,
  geodataOnly: false,
  persist: false
};

export function visibleFilterState(value: ListingFilterState, filters?: Partial<FilterVisibility>): ListingFilterState {
  const visible = resolveFilterVisibility(filters);
  const next = { ...value };
  for (const filter of EXTRA_GRADE_FILTERS) {
    if (visible[filter.key]) continue;
    next[filter.min] = DEFAULT_LISTING_FILTER_STATE[filter.min];
    next[filter.max] = DEFAULT_LISTING_FILTER_STATE[filter.max];
    next[filter.hide] = false;
    next[filter.exclude] = false;
  }
  for (const [key, min, max, hide] of [
    ["hike", "hikeMin", "hikeMax", "hideMissingHike"],
    ["climb", "climbMin", "climbMax", "hideMissingClimb"],
    ["drive", "driveMin", "driveMax", "hideMissingDrive"]
  ] as const) {
    if (visible[key]) continue;
    next[min] = DEFAULT_LISTING_FILTER_STATE[min];
    next[max] = DEFAULT_LISTING_FILTER_STATE[max];
    next[hide] = false;
  }
  if (!visible.geodata) next.geodataOnly = false;
  return next;
}

export function isFilterActive(value: ListingFilterState): boolean {
  return (Object.keys(DEFAULT_LISTING_FILTER_STATE) as (keyof ListingFilterState)[])
    .some((key) => key !== "persist" && value[key] !== DEFAULT_LISTING_FILTER_STATE[key]);
}

export function clampIndex(value: unknown, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(Math.round(n), max));
}

export function coerceState(value: Partial<ListingFilterState> | undefined): ListingFilterState {
  const next: ListingFilterState = {
    ...DEFAULT_LISTING_FILTER_STATE,
    hikeMin: clampIndex(value?.hikeMin, HIKE_FILTER_STEPS.length - 1, DEFAULT_LISTING_FILTER_STATE.hikeMin),
    hikeMax: clampIndex(value?.hikeMax, HIKE_FILTER_STEPS.length - 1, DEFAULT_LISTING_FILTER_STATE.hikeMax),
    hideMissingHike: Boolean(value?.hideMissingHike),
    climbMin: clampIndex(value?.climbMin, CLIMB_FILTER_STEPS.length - 1, DEFAULT_LISTING_FILTER_STATE.climbMin),
    climbMax: clampIndex(value?.climbMax, CLIMB_FILTER_STEPS.length - 1, DEFAULT_LISTING_FILTER_STATE.climbMax),
    hideMissingClimb: Boolean(value?.hideMissingClimb),
    driveMin: clampIndex(value?.driveMin, DRIVE_FILTER_STEPS.length - 1, DEFAULT_LISTING_FILTER_STATE.driveMin),
    driveMax: clampIndex(value?.driveMax, DRIVE_FILTER_STEPS.length - 1, DEFAULT_LISTING_FILTER_STATE.driveMax),
    hideMissingDrive: Boolean(value?.hideMissingDrive),
    geodataOnly: Boolean(value?.geodataOnly),
    persist: Boolean(value?.persist)
  };
  for (const filter of EXTRA_GRADE_FILTERS) {
    next[filter.min] = clampIndex(value?.[filter.min], filter.steps.length - 1, DEFAULT_LISTING_FILTER_STATE[filter.min]);
    next[filter.max] = clampIndex(value?.[filter.max], filter.steps.length - 1, DEFAULT_LISTING_FILTER_STATE[filter.max]);
    next[filter.hide] = Boolean(value?.[filter.hide]);
    next[filter.exclude] = Boolean(value?.[filter.exclude]);
  }
  return next;
}

function minValue(steps: GradeStep[], index: number): number {
  return steps[Math.max(0, Math.min(index, steps.length - 1))].value;
}

export function matchesFilter(
  meta: ListingValues,
  value: ListingFilterState,
  canFilterDrive: boolean,
  canHideMissingDrive: boolean
): FilterResult {
  let unknown = false;
  const driveActive = canFilterDrive && (
    value.driveMin !== DEFAULT_LISTING_FILTER_STATE.driveMin || value.driveMax !== DEFAULT_LISTING_FILTER_STATE.driveMax
  );

  for (const filter of GRADE_FILTERS) {
    if ("exclude" in filter && value[filter.exclude]) {
      if (Number.isFinite(meta[filter.grade])) return { visible: false, unknown: false };
      continue;
    }
    const active = value[filter.min] !== DEFAULT_LISTING_FILTER_STATE[filter.min]
      || value[filter.max] !== DEFAULT_LISTING_FILTER_STATE[filter.max];
    if (!active && !value[filter.hide]) continue;
    const grade = meta[filter.grade];
    if (!Number.isFinite(grade)) {
      if (value[filter.hide]) return { visible: false, unknown: false };
      unknown = true;
    } else if (active && (grade < minValue(filter.steps, value[filter.min]) || grade > minValue(filter.steps, value[filter.max]))) {
      return { visible: false, unknown: false };
    }
  }

  if (value.geodataOnly) {
    if (meta.geodataCount === undefined) unknown = true;
    else if (meta.geodataCount < 1) return { visible: false, unknown: false };
  }

  if ((driveActive || value.hideMissingDrive) && canHideMissingDrive) {
    if (!Number.isFinite(meta.driveDuration)) {
      if (value.hideMissingDrive) return { visible: false, unknown: false };
    }
    else if (driveActive && (meta.driveDuration < minValue(DRIVE_FILTER_STEPS, value.driveMin) || meta.driveDuration > minValue(DRIVE_FILTER_STEPS, value.driveMax))) {
      return { visible: false, unknown: false };
    }
  }

  return { visible: true, unknown };
}
