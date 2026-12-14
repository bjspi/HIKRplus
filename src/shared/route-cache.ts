import { clusterCoordinates } from "./coordinates";
import type { ExtensionSettings, RouteCacheEntry, RouteCacheRecord, RouteFailureCacheRecord, RouteRequest, RouteResult } from "./types";

export function routeStartCell(request: Pick<RouteRequest, "start">, settings: ExtensionSettings): string {
  return clusterCoordinates(request.start, settings.cache.locationClusterMeters);
}

export function routeTargetKey(target: RouteRequest["target"]): string {
  return `${target.lat.toFixed(5)},${target.lng.toFixed(5)}`;
}

export function routeCacheId(request: RouteRequest, settings: ExtensionSettings): string {
  const startCell = routeStartCell(request, settings);
  const target = routeTargetKey(request.target);
  return ["route", request.provider, request.mode, startCell, target].join(":");
}

export function toRouteCacheRecord(
  id: string,
  request: RouteRequest,
  settings: ExtensionSettings,
  result: RouteResult
): RouteCacheRecord {
  const fetchedAt = Date.now();
  return {
    ...result,
    id,
    routeStatus: "ok",
    mode: request.mode,
    start: request.start,
    target: request.target,
    startCell: routeStartCell(request, settings),
    fetchedAt,
    expiresAt: fetchedAt + settings.cache.routeTtlDays * 24 * 60 * 60 * 1000
  };
}

export function toRouteFailureCacheRecord(
  id: string,
  request: RouteRequest,
  settings: ExtensionSettings,
  error: string
): RouteFailureCacheRecord {
  const fetchedAt = Date.now();
  return {
    id,
    routeStatus: "unroutable",
    provider: request.provider,
    mode: request.mode,
    start: request.start,
    target: request.target,
    startCell: routeStartCell(request, settings),
    error,
    fetchedAt,
    expiresAt: fetchedAt + settings.cache.routeTtlDays * 24 * 60 * 60 * 1000
  };
}

export function routeCacheIsFresh(route: RouteCacheEntry): boolean {
  return route.expiresAt > Date.now();
}
