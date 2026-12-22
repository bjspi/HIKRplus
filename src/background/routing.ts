import { isFossgis, routingPermission } from "../shared/fossgis";
import { matrixRoute } from "./route-matrix";
import { loadSettings } from "../shared/settings";
import { sleep, DAY_MS } from "./time";
import { cache } from "../shared/cache";
import { devLog } from "../shared/dev-log";
import type { MessageResponse } from "../shared/messages";
import type { RouteCacheEntry, RouteRequest, RouteResult } from "../shared/types";
import { routeTargetKey, routeCacheId, routeCacheIsFresh, toRouteCacheRecord, toRouteFailureCacheRecord } from "../shared/route-cache";
import { isUnroutableRouteErrorMessage, RateLimitError, routeProviders } from "../shared/route-providers";

const routeInFlight = new Map<string, Promise<RouteCacheEntry>>();
let routeCooldownQueue = Promise.resolve();
let routeBucketUpdatedAt = 0;
let routeTokens = 0;
let routePausedUntil = 0;
const RATE_LIMIT_RETRIES = 2;

async function waitForRouteCooldown(settings: Awaited<ReturnType<typeof loadSettings>>): Promise<void> {
  const perMinute = Math.max(1, Number(settings.provider.orsRateLimitPerMinute) || 40);
  routeCooldownQueue = routeCooldownQueue.catch(() => undefined).then(async () => {
    if (routePausedUntil > Date.now()) await sleep(routePausedUntil - Date.now());
    const capacity = Math.min(8, Math.max(1, Math.floor(perMinute / 10)));
    // The initial burst counts towards the first minute as well.
    const refillMs = 60_000 / Math.max(1, perMinute - capacity);
    const now = Date.now();
    if (!routeBucketUpdatedAt) {
      routeBucketUpdatedAt = now;
      routeTokens = capacity;
    }
    const refill = Math.floor((now - routeBucketUpdatedAt) / refillMs);
    if (refill > 0) {
      routeTokens = Math.min(capacity, routeTokens + refill);
      routeBucketUpdatedAt += refill * refillMs;
    }
    if (routeTokens < 1) {
      const waitMs = Math.max(0, Math.ceil(refillMs - (Date.now() - routeBucketUpdatedAt)));
      devLog("route", "rate wait", { waitMs, perMinute, refillMs, capacity, tokens: routeTokens });
      if (waitMs > 0) await sleep(waitMs);
      routeBucketUpdatedAt = Date.now();
      routeTokens = 1;
    }
    routeTokens--;
    devLog("route", "rate token", { perMinute, capacity, tokensLeft: routeTokens });
  });
  await routeCooldownQueue;
}

function routeResponseFromEntry(entry: RouteCacheEntry): MessageResponse {
  if (entry.routeStatus === "unroutable") return { routeFailure: entry };
  return { route: entry };
}

interface RouteSnapRadiusHint {
  targetRadius: number;
  fetchedAt: number;
  expiresAt: number;
}

function routeSnapRadiusHintKey(request: RouteRequest): string {
  const target = routeTargetKey(request.target);
  return ["hikr.route.snapRadius", request.provider, request.mode, target].join(".");
}

async function getRouteSnapRadiusHint(request: RouteRequest): Promise<RouteSnapRadiusHint | undefined> {
  if (request.provider !== "ors") return undefined;
  const key = routeSnapRadiusHintKey(request);
  const hint = (await chrome.storage.local.get(key))[key] as RouteSnapRadiusHint | undefined;
  if (!hint?.expiresAt || hint.expiresAt <= Date.now()) return undefined;
  return hint;
}

async function rememberRouteSnapRadiusHint(request: RouteRequest, settings: Awaited<ReturnType<typeof loadSettings>>, radius?: number): Promise<void> {
  if (request.provider !== "ors" || !radius || radius <= 5000) return;
  const fetchedAt = Date.now();
  const hint: RouteSnapRadiusHint = {
    targetRadius: radius,
    fetchedAt,
    expiresAt: fetchedAt + settings.cache.routeTtlDays * DAY_MS
  };
  await chrome.storage.local.set({ [routeSnapRadiusHintKey(request)]: hint });
  devLog("route", "snap radius hint PUT", {
    target: request.target,
    provider: request.provider,
    mode: request.mode,
    targetRadius: radius,
    expiresAt: hint.expiresAt
  });
}

async function requestProvider(request: RouteRequest, settings: Awaited<ReturnType<typeof loadSettings>>): Promise<RouteResult> {
  if (isFossgis(request.provider)) return matrixRoute(request.provider, request);
  const cooldown = () => waitForRouteCooldown(settings);
  for (let attempt = 0; ; attempt++) {
    await cooldown();
    try {
      return await routeProviders[request.provider].getRoute(request, settings.provider, cooldown);
    } catch (error) {
      if (!(error instanceof RateLimitError)) throw error;
      // One rejection pauses every waiting request.
      routePausedUntil = Math.max(routePausedUntil, Date.now() + error.retryAfterMs);
      routeTokens = 0;
      if (attempt >= RATE_LIMIT_RETRIES) throw error;
    }
  }
}

export async function getRoute(request: RouteRequest): Promise<MessageResponse> {
  const settings = await loadSettings();
  if (request.provider !== settings.provider.routeProvider) throw new Error("Route provider changed. Reload HIKR.");
  if (isFossgis(request.provider)) {
    if (!await chrome.permissions.contains(routingPermission(request.provider))) throw new Error("Routing permission missing");
  } else if (!settings.provider.apiKeys[request.provider]) {
    throw new Error("Routing API key missing");
  }
  const id = routeCacheId(request, settings);
  devLog("route", "GET_ROUTE", {
    id,
    provider: request.provider,
    mode: request.mode,
    start: request.start,
    target: request.target
  });
  const cached = await cache.getRoute(id);
  if (cached && routeCacheIsFresh(cached)) {
    devLog("route", "cache HIT", {
      id,
      status: cached.routeStatus ?? "ok",
      expiresAt: cached.expiresAt,
      distance: cached.routeStatus === "unroutable" ? undefined : cached.distanceText,
      duration: cached.routeStatus === "unroutable" ? undefined : cached.durationText,
      snapRadiiMeters: cached.routeStatus === "unroutable" ? undefined : cached.snapRadiiMeters,
      error: cached.routeStatus === "unroutable" ? cached.error : undefined
    });
    return routeResponseFromEntry(cached);
  }
  if (cached) devLog("route", "cache STALE", { id, expiresAt: cached.expiresAt, now: Date.now() });
  else devLog("route", "cache MISS", { id });
  const pending = routeInFlight.get(id);
  if (pending) {
    devLog("route", "in-flight HIT", { id });
    return routeResponseFromEntry(await pending);
  }
  const pendingRoute = (async () => {
    const snapHint = await getRouteSnapRadiusHint(request);
    const routeRequest = snapHint
      ? {
          ...request,
          snapRadiiMeters: {
            ...request.snapRadiiMeters,
            target: snapHint.targetRadius
          }
        }
      : request;
    if (snapHint) {
      devLog("route", "snap radius hint HIT", {
        id,
        target: request.target,
        targetRadius: snapHint.targetRadius,
        expiresAt: snapHint.expiresAt
      });
    }
    devLog("route", "provider call", {
      id,
      provider: request.provider,
      start: routeRequest.start,
      target: routeRequest.target,
      snapRadiiMeters: routeRequest.snapRadiiMeters
    });
    try {
      const result = await requestProvider(routeRequest, settings);
      await rememberRouteSnapRadiusHint(request, settings, result.snapRadiiMeters?.target);
      const route = toRouteCacheRecord(id, routeRequest, settings, result);
      await cache.putRoute(route);
      devLog("route", "cache PUT", {
        id,
        status: route.routeStatus,
        distance: route.distanceText,
        duration: route.durationText,
        snapRadiiMeters: route.snapRadiiMeters,
        expiresAt: route.expiresAt
      });
      return route;
    } catch (error) {
      const messageText = String((error as { message?: unknown } | undefined)?.message ?? error);
      if (!isUnroutableRouteErrorMessage(messageText)) throw error;
      const routeFailure = toRouteFailureCacheRecord(id, routeRequest, settings, messageText);
      await cache.putRoute(routeFailure);
      devLog("route", "negative cache PUT", { id, status: routeFailure.routeStatus, error: routeFailure.error, expiresAt: routeFailure.expiresAt });
      return routeFailure;
    }
  })();
  routeInFlight.set(id, pendingRoute);
  try {
    return routeResponseFromEntry(await pendingRoute);
  } finally {
    routeInFlight.delete(id);
  }
}
