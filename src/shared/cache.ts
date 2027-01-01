import type { CacheStats, GeodataCacheRecord, RouteCacheEntry, TourCacheRecord, WaypointCacheRecord } from "./types";

type StoreName = "tours" | "waypoints" | "routes" | "geodata";
type StoredRecord = TourCacheRecord | WaypointCacheRecord | RouteCacheEntry | GeodataCacheRecord;

const DB_NAME = "hikr-extension-cache";
const DB_VERSION = 2;
const STORES: StoreName[] = ["tours", "waypoints", "routes", "geodata"];

let dbPromise: Promise<IDBDatabase> | undefined;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of STORES) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  // A failed open must not break the cache until the worker restarts.
  dbPromise.catch(() => { dbPromise = undefined; });
  return dbPromise;
}

async function tx<T>(storeName: StoreName, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const request = fn(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
    request.onerror = () => reject(request.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

async function put<T extends StoredRecord>(store: StoreName, value: T): Promise<T> {
  await tx(store, "readwrite", (objectStore) => objectStore.put(value));
  return value;
}

async function get<T extends StoredRecord>(store: StoreName, id: string): Promise<T | undefined> {
  return tx<T | undefined>(store, "readonly", (objectStore) => objectStore.get(id));
}

async function getAll<T extends StoredRecord>(store: StoreName): Promise<T[]> {
  return tx<T[]>(store, "readonly", (objectStore) => objectStore.getAll());
}

async function clear(store: StoreName): Promise<void> {
  await tx(store, "readwrite", (objectStore) => objectStore.clear());
}

async function count(store: StoreName): Promise<number> {
  return tx<number>(store, "readonly", (objectStore) => objectStore.count());
}

export const cache = {
  putTour: (tour: TourCacheRecord) => put("tours", tour),
  getTour: (id: string) => get<TourCacheRecord>("tours", id),
  putWaypoint: (waypoint: WaypointCacheRecord) => put("waypoints", waypoint),
  getWaypoint: (id: string) => get<WaypointCacheRecord>("waypoints", id),
  getAllWaypoints: () => getAll<WaypointCacheRecord>("waypoints"),
  putRoute: (route: RouteCacheEntry) => put("routes", route),
  getRoute: (id: string) => get<RouteCacheEntry>("routes", id),
  putGeodata: (geodata: GeodataCacheRecord) => put("geodata", geodata),
  getGeodata: (id: string) => get<GeodataCacheRecord>("geodata", id),
  async clearAll() {
    await Promise.all(STORES.map((store) => clear(store)));
  },
  async clearRoutes() {
    await clear("routes");
  },
  async stats(): Promise<CacheStats> {
    const [tours, waypoints, routes] = await Promise.all(STORES.map((store) => count(store)));
    return { tours, waypoints, routes };
  }
};
