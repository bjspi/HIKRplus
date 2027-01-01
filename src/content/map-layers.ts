import L from "leaflet";
import type { Coordinates } from "../shared/types";

export function osmLayer(): L.TileLayer {
  return L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  });
}

export function mapyLayer(apikey: string): L.TileLayer {
  return L.tileLayer("https://api.mapy.com/v1/maptiles/outdoor/256/{z}/{x}/{y}?apikey={apikey}", {
    apikey,
    maxZoom: 19,
    attribution: 'Mapy.com &copy; Seznam.cz, a.s. and other contributors'
  } as L.TileLayerOptions & { apikey: string });
}

export function swisstopoLayer(): L.TileLayer {
  return L.tileLayer("https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.swisstopo.admin.ch/">swisstopo</a>'
  });
}

/** Rough bounds of the national map. It also covers a strip beyond the border. */
export function isOnSwissMap({ lat, lng }: Coordinates): boolean {
  return lat > 45.8 && lat < 47.85 && lng > 5.9 && lng < 10.55;
}
