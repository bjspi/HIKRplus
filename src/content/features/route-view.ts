import { escapeHtml as esc } from "../../shared/html";
import { fuelCostText, type FuelConfig } from "../../shared/fuel-cost";
import { t } from "../../shared/i18n";
import type { Coordinates, RouteCacheRecord } from "../../shared/types";
import { writeDriveSortData } from "../sort-data";

function fuelCostHtml(distanceMeters: number, cfg: FuelConfig): string {
  const text = fuelCostText(distanceMeters, cfg);
  if (!text) return "";
  const [one = "", two = ""] = text.split(" ⇄ ");
  return `<span class="hikr-ext-fuel-cost" title="${esc(t("fuel_cost_title", { one, two }))}"><span>${esc(one)}</span> <span aria-hidden="true">⇄</span> <span>${esc(two)}</span></span>`;
}

export function ficheRouteRowsHtml(route: RouteCacheRecord | undefined, mapsLink: string, fuel: FuelConfig): string {
  if (!route) return `<tr class="hikr-ext-fiche-route-row"><td class="fiche_rando_b">Route</td><td class="fiche_rando">${mapsLink}</td></tr>`;
  const fuelHtml = fuelCostHtml(route.distanceMeters, fuel);
  const fuelRow = fuelHtml ? `
    <tr class="hikr-ext-fiche-route-row">
      <td class="fiche_rando_b">${esc(t("label_fuel_cost_row"))}</td><td class="fiche_rando">${fuelHtml}</td>
    </tr>` : "";
  return `
    <tr class="hikr-ext-fiche-route-row">
      <td class="fiche_rando_b">Fahrtstrecke:</td><td class="fiche_rando">🚗 ${esc(route.distanceText)}${mapsLink}</td>
    </tr>
    <tr class="hikr-ext-fiche-route-row">
      <td class="fiche_rando_b">Fahrtdauer:</td><td class="fiche_rando">⌚ ${esc(route.durationText)}</td>
    </tr>${fuelRow}`;
}

export function routeLinks(start: Coordinates, target: Coordinates): string {
  const url = `https://www.google.com/maps/dir/?api=1&origin=${start.lat},${start.lng}&destination=${target.lat},${target.lng}&travelmode=driving`;
  const center = [(start.lat + target.lat) / 2, (start.lng + target.lng) / 2].join("/");
  const points = [start, target].map(({ lat, lng }) => [lng, lat].join(",")).join(";");
  const brouter = `https://brouter.de/brouter-web/#map=9/${center}/osm-mapnik-german_style&lonlats=${points}&profile=car-fast`;
  return `<a class="hikr-ext-gmaps-link hikr-ext-external-map-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="Route in Google Maps öffnen"><span aria-hidden="true">↗</span></a>
    <a class="hikr-ext-link hikr-ext-external-map-link" href="${esc(brouter)}" target="_blank" rel="noopener noreferrer">BRouter ↗</a>`;
}

function routeResultHtml(route: RouteCacheRecord, provider: string, startCell: string, fuel: FuelConfig, start: Coordinates, target: Coordinates): string {
  const mapsLink = routeLinks(start, target);
  const fuelHtml = fuelCostHtml(route.distanceMeters, fuel);
  const fuelSuffix = fuelHtml ? ` <span class="hikr-ext-route-sep" aria-hidden="true">·</span> ${fuelHtml}` : "";
  return [
    `<div class="hikr-ext-route-result" data-route-provider="${esc(provider)}" data-route-start-cell="${esc(startCell)}" title="Fahrtzeit">`,
    `<span class="hikr-ext-route-pill" title="Distanz / Fahrzeit"><span class="hikr-ext-route-icon" aria-hidden="true">🚗</span>${esc(route.distanceText)} <span class="hikr-ext-route-time">(${esc(route.durationText)})</span>${fuelSuffix}</span>${mapsLink}`,
    `</div>`
  ].join("");
}

function placeRouteElement(detail: HTMLElement, element: HTMLElement): void {
  const waypointList = detail.querySelector<HTMLElement>(".hikr-ext-waypoint-list");
  if (waypointList) waypointList.insertAdjacentElement("beforebegin", element);
  else detail.append(element);
}

// A loading pill shown the instant a tour is taken into account for routing (auto
// on, or the manual button), so the user sees every considered tour — including
// tours added later by the pagination loader.
export function insertRoutePlaceholder(detail: HTMLElement): void {
  if (detail.querySelector(".hikr-ext-route-result")) return; // real or pending pill already there
  const el = document.createElement("div");
  el.className = "hikr-ext-route-result hikr-ext-route-pending";
  el.title = "Fahrtzeit wird berechnet…";
  el.innerHTML = `<span class="hikr-ext-route-pill"><span class="hikr-ext-route-spinner" aria-hidden="true"></span> <span class="hikr-ext-route-time">Fahrtzeit…</span></span>`;
  placeRouteElement(detail, el);
}

export function showRouteLinks(detail: HTMLElement, start: Coordinates, target: Coordinates, linksOnly: boolean): void {
  const pending = detail.querySelector<HTMLElement>(".hikr-ext-route-pending");
  if (!pending) return;
  pending.classList.remove("hikr-ext-route-pending");
  pending.title = linksOnly ? t("brouter_links") : "Keine Route gefunden";
  const label = linksOnly ? "🚗" : "🚗 –";
  pending.innerHTML = `<span class="hikr-ext-route-pill">${label}</span>${routeLinks(start, target)}`;
}

export function insertRouteResult(detail: HTMLElement, route: RouteCacheRecord, provider: string, startCell: string, fuel: FuelConfig, start: Coordinates, target: Coordinates): void {
  const wrapper = document.createElement("div");
  wrapper.innerHTML = routeResultHtml(route, provider, startCell, fuel, start, target);
  const routeElement = wrapper.firstElementChild;
  if (!(routeElement instanceof HTMLElement)) return;
  // Replace any pending/stale pill with the freshly computed one.
  detail.querySelector(".hikr-ext-route-result")?.remove();
  placeRouteElement(detail, routeElement);
  const cell = detail.closest("td")?.nextElementSibling;
  const link = cell?.querySelector("a[href]");
  if (link) {
    cell?.querySelector(".hikr-ext-list-route")?.remove();
    const copy = routeElement.cloneNode(true) as HTMLElement;
    copy.className = "hikr-ext-list-route";
    link.insertAdjacentElement("afterend", copy);
  }
  writeDriveSortData(detail.closest<HTMLElement>(".content-list"), route);
}
