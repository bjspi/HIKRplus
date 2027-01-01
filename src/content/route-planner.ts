import L from "leaflet";
import type { Track } from "../shared/geodata";
import { escapeHtml as esc } from "../shared/html";
import { t } from "../shared/i18n";
import { buildNetwork, nearestPosition, planRoute, sectionAt, type Network, type PlannedRoute } from "../shared/track-network";
import type { Coordinates } from "../shared/types";
import { routeResultHtml } from "./route-builder-view";
import { insertStop, type RoutePlan } from "./route-plan";

/** How close to a path the pointer must be, in pixels. */
const SNAP_PIXELS = 24;
/** Reports named beside the pointer. */
const MAX_NAMES = 6;
const ROUTE_PANE = "hikr-ext-route";

export interface PlannerSource {
  url: string;
  title: string;
  color: string;
  tracks: Track[];
}

export interface RoutePlanner {
  readonly active: boolean;
  readonly plan: RoutePlan;
  /** Report the tracks on the map. Nothing happens when they are still the same. */
  update(sources: PlannerSource[]): void;
  setActive(active: boolean): void;
  /** Takes effect with the next update. */
  setPlan(plan: RoutePlan): void;
  undo(): void;
  reverse(): void;
  clear(): void;
  result(): { route: PlannedRoute; sources: PlannerSource[] } | undefined;
}

/** Merges the tracks on the map into one network and lets the user click a route together. */
export function createRoutePlanner(map: L.Map, panel: HTMLElement, initial: RoutePlan, onChange: () => void): RoutePlanner {
  let plan = initial;
  let active = false;
  let sources: PlannerSource[] = [];
  let network: Network | undefined;
  let networkKey = "";
  let route: PlannedRoute | undefined;
  const history: RoutePlan[] = [];

  const pane = map.createPane(ROUTE_PANE);
  pane.style.zIndex = "450";
  pane.style.pointerEvents = "none";
  // A second canvas would swallow the mouse events of the tracks below it.
  const renderer = L.svg({ pane: ROUTE_PANE });
  const networkLayer = L.layerGroup();
  const routeLayer = L.layerGroup().addTo(map);
  const stopLayer = L.layerGroup();
  const snapDot = L.circleMarker([0, 0], { renderer, pane: ROUTE_PANE, radius: 6, color: "#111", weight: 2, fillColor: "#ffd500", fillOpacity: 1, interactive: false })
    .bindTooltip("", { direction: "top", offset: [0, -8] });

  const $ = <T extends HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  const tolerance = $<HTMLInputElement>("[data-route-tolerance]");
  const roundTrip = $<HTMLInputElement>("[data-route-round]");
  const sourceOf = (url: string | undefined) => sources.find((source) => source.url === url);
  const usedSources = () => [...new Set(route?.parts.map((part) => part.source))].flatMap((url) => sourceOf(url) ?? []);

  function snap(point: L.LatLng): ReturnType<typeof nearestPosition> {
    const near = network && nearestPosition(network, point);
    if (!near) return undefined;
    const pixels = map.latLngToContainerPoint(near.coordinates).distanceTo(map.latLngToContainerPoint(point));
    return pixels <= SNAP_PIXELS ? near : undefined;
  }

  function drawNetwork(): void {
    networkLayer.clearLayers();
    if (!network) return;
    const style = { lineCap: "round", lineJoin: "round", interactive: false } as const;
    // Shared paths come last, so that they lie on top.
    const sections = [...network.sections].sort((a, b) => a.sources.length - b.sources.length).map((section) => ({
      points: network!.lines[section.line].points.slice(section.from, section.to + 1),
      color: sourceOf(section.sources[0])?.color ?? "#111",
      weight: 3 + Math.min(section.sources.length - 1, 3) * 1.5
    }));
    for (const { points, weight } of sections) L.polyline(points, { ...style, color: "#fff", weight: weight + 3, opacity: .85 }).addTo(networkLayer);
    for (const { points, weight, color } of sections) L.polyline(points, { ...style, color, weight }).addTo(networkLayer);
  }

  function drawRoute(): void {
    routeLayer.clearLayers();
    const style = { renderer, pane: ROUTE_PANE, lineCap: "round", lineJoin: "round", interactive: false } as const;
    const follow = route?.parts.filter((part) => part.source).map((part) => part.points) ?? [];
    L.polyline(follow, { ...style, color: "#111", weight: 9 }).addTo(routeLayer);
    L.polyline(follow, { ...style, color: "#ffd500", weight: 5 }).addTo(routeLayer);
    for (const part of route?.parts ?? []) {
      if (!part.source) L.polyline(part.points, { ...style, color: "#111", weight: 3, dashArray: "4 8" }).addTo(routeLayer);
    }
  }

  function drawStops(): void {
    stopLayer.clearLayers();
    plan.stops.forEach((stop, index) => {
      const marker = L.marker(stop, {
        draggable: true, title: t("builder_route_stop_hint"), zIndexOffset: 1000,
        icon: L.divIcon({ className: "hikr-ext-builder-stop", html: String(index + 1), iconSize: [24, 24], iconAnchor: [12, 12] })
      });
      marker.on("click", () => change({ stops: plan.stops.filter((_, i) => i !== index) }));
      marker.on("drag", () => showSnap(marker.getLatLng()));
      marker.on("dragend", () => {
        hideSnap();
        const near = snap(marker.getLatLng());
        if (near) change({ stops: plan.stops.map((entry, i) => i === index ? near.coordinates : entry) });
        else marker.setLatLng(stop);
      });
      marker.addTo(stopLayer);
    });
  }

  function render(): void {
    route = network && plan.stops.length > 1 ? planRoute(network, plan.stops, plan.roundTrip) : undefined;
    drawRoute();
    drawStops();
    tolerance.value = String(plan.tolerance);
    $("[data-route-tolerance-value]").textContent = `${plan.tolerance} m`;
    roundTrip.checked = plan.roundTrip;
    $<HTMLButtonElement>('[data-builder="route-undo"]').disabled = !history.length;
    $<HTMLButtonElement>('[data-builder="route-reverse"]').disabled = plan.stops.length < 2;
    $<HTMLButtonElement>('[data-builder="route-clear"]').disabled = !plan.stops.length;
    $<HTMLButtonElement>('[data-builder="route-gpx"]').disabled = !route?.length;
    $(".hikr-ext-builder-merged").textContent = network?.lines.length
      ? t("builder_route_merged", { tracks: (network.trackLength / 1000).toFixed(1), paths: (network.length / 1000).toFixed(1) })
      : t("builder_route_no_tracks");
    $(".hikr-ext-builder-result").innerHTML = routeResultHtml(route, plan.stops.length, sourceOf);
  }

  function rebuild(): void {
    // Merging is only worth it while something on the map depends on it.
    if (!active && !plan.stops.length) return render();
    const key = [plan.tolerance, ...sources.map((source) => source.url)].join("\n");
    if (key !== networkKey) {
      networkKey = key;
      network = buildNetwork(sources.map(({ url, tracks }) => ({ id: url, tracks })), plan.tolerance);
      drawNetwork();
    }
    render();
  }

  function change(next: Partial<RoutePlan>): void {
    history.push(plan);
    plan = { ...plan, ...next };
    $(".hikr-ext-builder-route-note").hidden = true;
    rebuild();
    onChange();
  }

  function showSnap(point: L.LatLng): void {
    const near = snap(point);
    map.getContainer().classList.toggle("is-snapped", Boolean(near));
    if (!near) return hideSnap();
    const names = sectionAt(network!, near)?.sources.flatMap((url) => sourceOf(url) ?? []) ?? [];
    const more = names.length > MAX_NAMES ? `<br>+ ${names.length - MAX_NAMES}` : "";
    snapDot.setLatLng(near.coordinates).addTo(map)
      .setTooltipContent(names.slice(0, MAX_NAMES).map(({ title, color }) => `<span class="hikr-ext-builder-swatch" style="--hikr-track:${color}"></span> ${esc(title)}`).join("<br>") + more)
      .openTooltip();
  }

  function hideSnap(): void {
    map.getContainer().classList.remove("is-snapped");
    snapDot.remove();
  }

  let frame = 0;
  function onMove(event: L.LeafletMouseEvent): void {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { if (active) showSnap(event.latlng); });
  }

  function onClick(event: L.LeafletMouseEvent): void {
    const near = snap(event.latlng);
    const note = $(".hikr-ext-builder-route-note");
    note.hidden = Boolean(near);
    if (!near) return;
    const stop: Coordinates = { lat: near.coordinates.lat, lng: near.coordinates.lng };
    const last = plan.stops.at(-1);
    if (last?.lat === stop.lat && last.lng === stop.lng) return;
    change({ stops: event.originalEvent.shiftKey ? insertStop(plan.stops, stop, plan.roundTrip) : [...plan.stops, stop] });
  }

  tolerance.addEventListener("input", () => { $("[data-route-tolerance-value]").textContent = `${tolerance.value} m`; });
  tolerance.addEventListener("change", () => change({ tolerance: Number(tolerance.value) }));
  roundTrip.addEventListener("change", () => change({ roundTrip: roundTrip.checked }));
  map.on("unload", () => cancelAnimationFrame(frame));

  return {
    get active() { return active; },
    get plan() { return plan; },
    update(next) {
      sources = next;
      rebuild();
    },
    setActive(next) {
      active = next;
      panel.hidden = !active;
      map.getContainer().classList.toggle("is-planning", active);
      // Two quick stops must not zoom the map.
      map.doubleClickZoom[active ? "disable" : "enable"]();
      // Shift is used for inserting stops.
      map.boxZoom[active ? "disable" : "enable"]();
      for (const layer of [networkLayer, stopLayer]) {
        if (active) layer.addTo(map);
        else layer.remove();
      }
      map[active ? "on" : "off"]({ mousemove: onMove, mouseout: hideSnap, click: onClick });
      if (!active) hideSnap();
      rebuild();
    },
    setPlan(next) {
      history.length = 0;
      plan = next;
      networkKey = "";
    },
    undo() {
      const previous = history.pop();
      if (!previous) return;
      plan = previous;
      rebuild();
      onChange();
    },
    reverse: () => change({ stops: [...plan.stops].reverse() }),
    clear: () => change({ stops: [] }),
    result: () => route && { route, sources: usedSources() }
  };
}
