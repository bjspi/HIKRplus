import { FOSSGIS, MATRIX_TARGETS, type FossgisProvider } from "../shared/fossgis";
import { createRouteLimiter } from "../shared/route-limit";
import { routeResult } from "../shared/route-providers";
import type { Coordinates, RouteRequest, RouteResult } from "../shared/types";
import { sleep } from "./time";

type Destination = {
  target: Coordinates;
  resolve: (result: RouteResult) => void;
  reject: (error: unknown) => void;
};

function matrixUrl(provider: FossgisProvider, start: Coordinates, targets: Coordinates[]): URL {
  const { origin } = FOSSGIS[provider];
  if (provider === "valhalla") {
    const point = ({ lat, lng }: Coordinates) => ({ lat, lon: lng });
    const url = new URL("/sources_to_targets", origin);
    url.searchParams.set("json", JSON.stringify({
      sources: [point(start)], targets: targets.map(point), costing: "auto", units: "kilometers"
    }));
    return url;
  }
  const points = [start, ...targets].map(({ lat, lng }) => [lng, lat].join(",")).join(";");
  const destinations = targets.map((_, i) => i + 1).join(";");
  return new URL("/routed-car/table/v1/driving/" + points +
    "?sources=0&destinations=" + destinations + "&annotations=distance,duration", origin);
}

// FOSSGIS shares a max of one request per second across both routing services.
// Group cache misses by exact origin and provider, including across tabs.
const COLLECT_MS = 350;
const REQUEST_INTERVAL_MS = 1000;
const RETRY_DELAY_MS = 60_000;
const serial = createRouteLimiter(1);
const groups = new Map<string, Destination[]>();
let nextRequestAt = 0;
let pausedUntil = 0;

async function requestMatrix(provider: FossgisProvider, start: Coordinates, batch: Destination[]) {
  if (Date.now() < pausedUntil) throw new Error("Routing service paused");
  const url = matrixUrl(provider, start, batch.map(job => job.target));
  nextRequestAt = Date.now() + REQUEST_INTERVAL_MS;
  const response = await fetch(url, {
    headers: { "X-Client-Id": "github.com/bjspi/HIKRplus" },
    credentials: "omit", redirect: "error", signal: AbortSignal.timeout(25_000)
  });
  if (!response.ok) {
    if (response.status === 429 || response.status === 503) {
      const retry = response.headers.get("Retry-After");
      const until = Number(retry) > 0 ? Date.now() + Number(retry) * 1000 : Date.parse(retry ?? "");
      pausedUntil = until > Date.now() ? until : Date.now() + RETRY_DELAY_MS;
    }
    throw new Error(provider + " HTTP " + response.status);
  }
  const data = await response.json();
  batch.forEach((job, i) => {
    const cell = data.sources_to_targets?.[0]?.[i];
    const distance = provider === "valhalla" ? cell?.distance : data.distances?.[0]?.[i];
    const seconds = provider === "valhalla" ? cell?.time : data.durations?.[0]?.[i];
    if (distance == null || seconds == null) {
      job.reject(new Error("No road connection for this destination"));
      return;
    }
    try {
      job.resolve(routeResult(provider, provider === "valhalla" ? distance * 1000 : distance, seconds));
    } catch (error) {
      job.reject(error);
    }
  });
}

export function matrixRoute(provider: FossgisProvider, { start, target }: RouteRequest): Promise<RouteResult> {
  const key = [provider, start.lat, start.lng].join(":");
  return new Promise((resolve, reject) => {
    const job = { target, resolve, reject };
    const pending = groups.get(key);
    if (pending && pending.length < MATRIX_TARGETS) {
      pending.push(job);
      return;
    }
    const batch = [job];
    groups.set(key, batch);
    const readyAt = Date.now() + COLLECT_MS;
    void serial(async () => {
      await sleep(Math.max(0, Math.max(readyAt, nextRequestAt) - Date.now()));
      if (groups.get(key) === batch) groups.delete(key);
      await requestMatrix(provider, start, batch);
    }).catch(error => batch.forEach(item => item.reject(error)));
  });
}
