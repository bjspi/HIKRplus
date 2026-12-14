import type { RouteOption } from "./types";

export const FOSSGIS = {
  valhalla: { name: "Valhalla", origin: "https://valhalla1.openstreetmap.de" },
  osrm: { name: "OSRM", origin: "https://routing.openstreetmap.de" }
};

export type FossgisProvider = keyof typeof FOSSGIS;

export function isFossgis(id: RouteOption): id is FossgisProvider {
  return id === "valhalla" || id === "osrm";
}

export function routingPermission(id: FossgisProvider): chrome.permissions.Permissions {
  return { origins: [FOSSGIS[id].origin + "/*"] };
}

// Combine up to one typical HIKR page per matrix request.
export const MATRIX_TARGETS = 20;
