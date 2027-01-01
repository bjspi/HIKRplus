import L from "leaflet";
import type { Track } from "../shared/geodata";
import { escapeHtml as esc } from "../shared/html";
import { t } from "../shared/i18n";
import { buildNetwork, nearestPosition, pathFinder, planRoute, sectionAt, type Network, type PlannedRoute } from "../shared/track-network";
import { Trace } from "../shared/track-trace";
import type { Coordinates } from "../shared/types";
import type { PoiReport } from "./poi-reports";
import { routePartsHtml, routeSummaryHtml, type PlanMode } from "./route-builder-view";
import { Eraser, eraseRoute, isOnRoute } from "./route-eraser";
import { applySection, applyStroke, closeGaps, finishDraft, fromPieces, insertStop, isSameWay, nearestEnd, piecesOf, removeStop, reverseStops, wayBackPins, type RoutePlan } from "./route-plan";
import { repeatedLength, shortestWalk } from "./route-walk";

/** How close to a path the pointer must be, in pixels. */
const SNAP_PIXELS = 24;
/** A stroke must start closer, because dragging anywhere else moves the map. */
const PENCIL_PIXELS = 16;
/** Half the width of the eraser. */
const ERASER_PIXELS = 12;
/** Less movement than this is a click. */
const MIN_STROKE_PIXELS = 8;
/** Whether the instructions are open. */
const GUIDE_KEY = "hikr.ext.routeBuilder.guide";
const MODE_KEY = "hikr.ext.routeBuilder.mode";
const MODES: PlanMode[] = ["draw", "erase", "section", "points"];
/** Reports named beside the pointer. */
const MAX_NAMES = 6;
/** Shorter steps are hidden below the lines themselves. */
const MIN_DRAWN_LINK = 2;
/** Outside and inside of what the eraser has touched. */
const ERASED_COLORS = ["#fff", "#e6003c"];
/** Pixels between two arrows on the route, and their length. */
const ARROW_SPACING = 110;
const ARROW_SIZE = 12;
/** Metres between start and end of a route that counts as closed. */
const CLOSED_DISTANCE = 150;
const ROUTE_PANE = "hikr-ext-route";

export interface PlannerSource extends PoiReport {
  color: string;
  tracks: Track[];
}

export interface RoutePlanner {
  readonly active: boolean;
  readonly plan: RoutePlan;
  /** Earlier plans, the latest at the end. */
  readonly history: RoutePlan[];
  /** Report the tracks on the map. Nothing happens when they are still the same. */
  update(sources: PlannerSource[]): void;
  setActive(active: boolean): void;
  /** Takes effect with the next update. */
  setPlan(plan: RoutePlan): void;
  undo(): void;
  reverse(): void;
  clear(): void;
  readonly route: PlannedRoute | undefined;
}

/** Merges the tracks on the map into one network and lets the user click a route together. */
export function createRoutePlanner(map: L.Map, panel: HTMLElement, initial: RoutePlan, earlier: RoutePlan[], onChange: () => void): RoutePlanner {
  let plan = initial;
  let active = false;
  let sources: PlannerSource[] = [];
  /** A retry replaces the tracks of a report that stays the same otherwise. */
  let tracksSeen: Track[][] = [];
  let network: Network | undefined;
  let networkKey = "";
  let route: PlannedRoute | undefined;
  let draftRoute: PlannedRoute | undefined;
  /** How the gaps could be closed. */
  let closing: { stops: RoutePlan["stops"]; route: PlannedRoute } | undefined;
  /** A walk over the same paths that repeats less. */
  let shorter: { stops: RoutePlan["stops"]; route: PlannedRoute } | undefined;
  /** The route as the user last saw it after an edit, to notice when hiding a track changes it. */
  let intended: PlannedRoute | undefined;
  const history = [...earlier];
  let mode = MODES.find((entry) => entry === localStorage.getItem(MODE_KEY)) ?? "draw";

  const pane = map.createPane(ROUTE_PANE);
  pane.style.zIndex = "450";
  pane.style.pointerEvents = "none";
  // A second canvas would swallow the mouse events of the tracks below it.
  const renderer = L.svg({ pane: ROUTE_PANE });
  const networkLayer = L.layerGroup();
  const routeLayer = L.layerGroup().addTo(map);
  const arrowLayer = L.layerGroup().addTo(map);
  const draftLayer = L.layerGroup();
  const stopLayer = L.layerGroup();
  /** The stroke being drawn, or the section below the pointer. */
  const previewLayer = L.layerGroup().addTo(map);
  const snapDot = L.circleMarker([0, 0], { renderer, pane: ROUTE_PANE, radius: 6, color: "#111", weight: 2, fillColor: "#ffd500", fillOpacity: 1, interactive: false })
    .bindTooltip("", { direction: "top", offset: [0, -8] });

  const $ = <T extends HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  const tolerance = $<HTMLInputElement>("[data-route-tolerance]");
  const roundTrip = $<HTMLInputElement>("[data-route-round]");
  const sourceOf = (url: string | undefined) => sources.find((source) => source.url === url);

  // Measured to the line, whose next recorded point may be far away at a high zoom.
  const toMetres = (pixels: number, { lat }: L.LatLng) => pixels * 40_075_016 * Math.cos(lat * Math.PI / 180) / 2 ** (map.getZoom() + 8);

  function snap(point: L.LatLng, pixels = SNAP_PIXELS): ReturnType<typeof nearestPosition> {
    const near = network && nearestPosition(network, point);
    return near && near.distance <= toMetres(pixels, point) ? near : undefined;
  }

  function drawNetwork(): void {
    networkLayer.clearLayers();
    if (!network) return;
    const style = { lineCap: "round", lineJoin: "round", interactive: false } as const;
    // Shared paths come last, so that they lie on top.
    const sections = [...network.sections].sort((a, b) => a.sources.length - b.sources.length).map((section) => ({
      points: network!.lines[section.line].points.slice(section.from, section.to + 1),
      color: sourceOf(section.sources[0])?.color ?? "#111",
      weight: 3 + Math.min(section.sources.length - 1, 3) * 1.5,
      dashArray: section.coarse ? "6 9" : undefined
    }));
    // The short steps between two lines, so that every path visibly leads on.
    for (const { a, b, length } of network.links) {
      if (length < MIN_DRAWN_LINK) continue;
      const [from, to] = [a, b].map(({ line, index }) => network!.lines[line].points[index]);
      sections.push({ points: [from, to], color: sourceOf(network.lines[a.line].source)?.color ?? "#111", weight: 3, dashArray: undefined });
    }
    for (const { points, weight } of sections) L.polyline(points, { ...style, color: "#fff", weight: weight + 3, opacity: .85 }).addTo(networkLayer);
    for (const { points, weight, color, dashArray } of sections) L.polyline(points, { ...style, color, weight, dashArray }).addTo(networkLayer);
  }

  function drawRoute(): void {
    routeLayer.clearLayers();
    const style = { renderer, pane: ROUTE_PANE, lineCap: "round", lineJoin: "round", interactive: false } as const;
    const follow = route?.parts.filter((part) => part.source).map((part) => part.points) ?? [];
    L.polyline(follow, { ...style, color: "#111", weight: 9 }).addTo(routeLayer);
    L.polyline(follow, { ...style, color: "#ffd500", weight: 5 }).addTo(routeLayer);
    for (const part of route?.parts ?? []) {
      if (part.source) continue;
      L.polyline(part.points, { ...style, color: "#fff", weight: 10 }).addTo(routeLayer);
      // Dots, as dashes stand for rough recordings.
      L.polyline(part.points, { ...style, color: "#111", weight: 6, dashArray: "1 12" }).addTo(routeLayer);
    }
  }

  /** Show which way the route goes. Where it comes past twice, there are arrows both ways. */
  function drawArrows(): void {
    arrowLayer.clearLayers();
    const view = map.getBounds().pad(.1);
    const arrows: L.LatLng[][] = [];
    let walked = ARROW_SPACING / 2;
    for (const leg of route?.legs ?? []) {
      const points = leg.map((point) => map.latLngToLayerPoint(point));
      points.slice(1).forEach((to, index) => {
        const from = points[index];
        const length = from.distanceTo(to);
        for (let at = ARROW_SPACING - walked; at <= length; at += ARROW_SPACING) {
          const tip = from.add(to.subtract(from).multiplyBy(at / length));
          if (!view.contains(map.layerPointToLatLng(tip))) continue;
          // The direction over a few points, as a single step may be GPS noise.
          let back = index;
          while (back > 0 && points[back].distanceTo(tip) < ARROW_SIZE) back--;
          const reach = points[back].distanceTo(tip);
          if (!reach) continue;
          const ahead = tip.subtract(points[back]).multiplyBy(ARROW_SIZE / reach);
          const side = L.point(-ahead.y, ahead.x).multiplyBy(.55);
          const base = tip.subtract(ahead.multiplyBy(.5));
          arrows.push([base.add(ahead), base.add(side), base.subtract(side)].map((corner) => map.layerPointToLatLng(corner)));
        }
        walked = (walked + length) % ARROW_SPACING;
      });
    }
    if (arrows.length) L.polygon(arrows.map((arrow) => [arrow]), { renderer, pane: ROUTE_PANE, interactive: false, smoothFactor: 0, color: "#ffd500", weight: 1.5, fillColor: "#111", fillOpacity: 1 }).addTo(arrowLayer);
  }

  function drawStops(): void {
    stopLayer.clearLayers();
    // The pencil must be able to start right at a stop.
    const canEdit = mode === "points";
    let number = 0;
    plan.stops.forEach((stop, index) => {
      // Open ends are where the pencil can go on.
      const isOpenEnd = stop.gap || plan.stops[index + 1]?.gap;
      if (stop.via && !canEdit && !isOpenEnd) return;
      if (!stop.via) number++;
      const size = stop.via ? 14 : 24;
      const marker = L.marker(stop, {
        draggable: canEdit, interactive: canEdit, keyboard: canEdit, title: canEdit ? t("builder_route_stop_hint") : "", zIndexOffset: stop.via ? 900 : 1000,
        icon: L.divIcon({ className: `hikr-ext-builder-stop${stop.via ? " is-via" : ""}`, html: stop.via ? "" : String(number), iconSize: [size, size], iconAnchor: [size / 2, size / 2] })
      });
      marker.addTo(stopLayer);
      if (!canEdit) return;
      marker.on("click", () => change({ stops: removeStop(plan.stops, index) }));
      marker.on("drag", () => showSnap(marker.getLatLng()));
      marker.on("dragend", () => {
        hideSnap();
        const near = snap(marker.getLatLng());
        if (near) change({ stops: plan.stops.map((entry, i) => i === index ? { ...entry, lat: near.coordinates.lat, lng: near.coordinates.lng } : entry) });
        else {
          marker.setLatLng(stop);
          setNote("builder_route_missed");
        }
      });
    });
  }

  function setNote(key?: string, values: Record<string, string> = {}): void {
    const note = $(".hikr-ext-builder-route-note");
    note.hidden = !key;
    note.textContent = key ? t(key, values) : "";
  }

  const changedNote = $(".hikr-ext-builder-route-changed");

  function render(): void {
    route = network && plan.stops.length > 1 ? planRoute(network, plan.stops, plan.roundTrip) : undefined;
    draftRoute = network && plan.draft ? planRoute(network, plan.draft, false) : undefined;
    drawRoute();
    drawArrows();
    draftLayer.clearLayers();
    if (draftRoute) {
      drawPencil(draftRoute.legs, draftLayer);
      L.circleMarker(plan.draft!.at(-1)!, { renderer, pane: ROUTE_PANE, radius: 7, color: "#111", weight: 3, fillColor: "#ffd500", fillOpacity: 1, interactive: false }).addTo(draftLayer);
    }
    $(".hikr-ext-builder-draft").hidden = !active || !draftRoute;
    const pieces = piecesOf(plan.stops).length;
    $(".hikr-ext-builder-gap").hidden = !active || pieces < 2;
    const closed = network && pieces > 1 ? plan.suggestion ?? closeGaps(network, plan.stops) : [];
    closing = piecesOf(closed).length < pieces && closed.length ? { stops: closed, route: planRoute(network!, closed, plan.roundTrip) } : undefined;
    const closeButton = $("[data-route-gap]");
    closeButton.hidden = !closing;
    if (closing) {
      const longer = (closing.route.length - (route?.length ?? 0)) / 1000;
      closeButton.textContent = `${t(plan.suggestion ? "builder_gap_other" : "builder_gap_close")} (${longer < 0 ? "−" : "+"}${Math.abs(longer).toFixed(1)} km)`;
    }
    const walk = active ? findShorter() : undefined;
    shorter = walk && { stops: walk, route: planRoute(network!, walk, false) };
    $(".hikr-ext-builder-repeats").hidden = !shorter;
    if (shorter) {
      const saved = (route!.length - shorter.route.length) / 1000;
      $("[data-route-walk]").textContent = t("builder_walk_shorter") + (saved >= .05 ? ` (−${saved.toFixed(1)} km)` : "");
    }
    drawStops();
    tolerance.value = String(plan.tolerance);
    $("[data-route-tolerance-value]").textContent = `${plan.tolerance} m`;
    roundTrip.checked = plan.roundTrip;
    $<HTMLButtonElement>('[data-builder="route-undo"]').disabled = !history.length;
    $<HTMLButtonElement>('[data-builder="route-reverse"]').disabled = plan.stops.length < 2;
    $<HTMLButtonElement>('[data-builder="route-clear"]').disabled = !plan.stops.length;
    for (const name of ["gpx", "reports", "studio"]) $<HTMLButtonElement>(`[data-builder="route-${name}"]`).disabled = !route?.length;
    $(".hikr-ext-builder-merged").textContent = network?.lines.length
      ? t("builder_route_merged", { tracks: (network.trackLength / 1000).toFixed(1), paths: (network.length / 1000).toFixed(1) })
      : t("builder_route_no_tracks");
    // While editing, boxes of their own say the same with buttons to solve it.
    const open = active ? [] : [...(pieces > 1 ? [t("builder_route_pieces", { count: pieces })] : []), ...(plan.draft ? [t("builder_draft_left_out")] : [])];
    $(".hikr-ext-builder-result").innerHTML = routeSummaryHtml(route, plan.stops.length, open, network && route ? repeatedLength(network, plan.stops, route, plan.roundTrip) : 0);
    $(".hikr-ext-builder-parts").innerHTML = routePartsHtml(route, sourceOf);
    intended ??= route;
    changedNote.hidden = !route || !intended || isSameWay(intended, route, plan.tolerance);
    // A finished route stays in sight with its download, without the tools to edit it.
    panel.hidden = !active && !route;
    panel.classList.toggle("is-compact", !active);
  }

  function findShorter(): RoutePlan["stops"] | undefined {
    if (!network || !route || plan.roundTrip || plan.stops.length < 2) return undefined;
    // Whoever comes back to the start wants to end there.
    const isClosed = map.distance(plan.stops[0], plan.stops.at(-1)!) < CLOSED_DISTANCE;
    return shortestWalk(network, plan, route) ?? (isClosed ? undefined : shortestWalk(network, plan, route, true));
  }

  /** Take over what was drawn or erased, in the order that repeats the least. */
  function applyDrawing(next: Partial<RoutePlan> & Pick<RoutePlan, "stops">): void {
    const roundTrip = next.roundTrip ?? plan.roundTrip;
    const drawn = network && !roundTrip && next.stops.length > 1 ? planRoute(network, next.stops, false) : undefined;
    const walk = drawn && shortestWalk(network!, { ...plan, stops: next.stops, roundTrip }, drawn);
    change(walk ? { ...next, stops: walk, suggestion: undefined } : next);
    const saved = walk && route ? (drawn!.length - route.length) / 1000 : 0;
    if (saved >= .05) setNote("builder_walk_tidied", { length: saved.toFixed(1) });
  }

  function rebuild(): void {
    // Merging is only worth it while something on the map depends on it.
    if (active || plan.stops.length) {
      const key = [plan.tolerance, ...sources.map((source) => source.url)].join("\n");
      if (key !== networkKey) {
        networkKey = key;
        cancelStroke();
        network = buildNetwork(sources.map(({ url, tracks }) => ({ id: url, tracks })), plan.tolerance);
        drawNetwork();
        hideSnap();
      }
    }
    render();
  }

  function change(next: Partial<RoutePlan>, isUndo = false): void {
    // A stroke in progress belongs to the route as it was.
    cancelStroke();
    if (!isUndo) history.push(plan);
    plan = { ...plan, suggestion: undefined, ...next };
    intended = undefined;
    setNote();
    rebuild();
    onChange();
  }

  /** The colours of the route swapped, which stands out from every track. */
  function drawPencil(points: L.LatLngExpression[] | L.LatLngExpression[][], layer: L.LayerGroup, colors = ["#ffd500", "#111"]): void {
    [11, 5].forEach((weight, index) => {
      L.polyline(points, { renderer, pane: ROUTE_PANE, lineCap: "round", lineJoin: "round", interactive: false, color: colors[index], weight }).addTo(layer);
    });
  }

  function showPreview(...drawing: [points: L.LatLngExpression[] | L.LatLngExpression[][], colors?: string[]]): void {
    previewLayer.clearLayers();
    drawPencil(drawing[0], previewLayer, drawing[1]);
  }

  /** What the eraser would work on at a place: the route, or else the draft. */
  function erasable(point: L.LatLng): PlannedRoute | undefined {
    return [route, draftRoute].find((candidate) => isOnRoute(candidate, point, toMetres(PENCIL_PIXELS, point)));
  }

  function showSnap(point: L.LatLng): void {
    if (mode === "erase") {
      map.getContainer().classList.toggle("is-snapped", Boolean(erasable(point)));
      return;
    }
    const near = snap(point, mode === "draw" ? PENCIL_PIXELS : SNAP_PIXELS);
    map.getContainer().classList.toggle("is-snapped", Boolean(near));
    if (!near) return hideSnap();
    const section = mode === "section" ? pathFinder(network!).stretchAt(near) : sectionAt(network!, near);
    const names = section?.sources.flatMap((url) => sourceOf(url) ?? []) ?? [];
    if (mode === "section" && section) showPreview(network!.lines[section.line].points.slice(section.from, section.to + 1));
    else previewLayer.clearLayers();
    const more = names.length > MAX_NAMES ? `<br>+ ${names.length - MAX_NAMES}` : "";
    snapDot.setLatLng(near.coordinates).addTo(map)
      .setTooltipContent(names.slice(0, MAX_NAMES).map(({ title, color }) => `<span class="hikr-ext-builder-swatch" style="--hikr-track:${color}"></span> ${esc(title)}`).join("<br>") + more)
      .openTooltip();
  }

  let frame = 0;
  function hideSnap(): void {
    // A pending move would bring the dot back after the pointer has left.
    cancelAnimationFrame(frame);
    map.getContainer().classList.remove("is-snapped");
    snapDot.remove();
    previewLayer.clearLayers();
  }

  function onMove(event: L.LeafletMouseEvent): void {
    cancelAnimationFrame(frame);
    if (stroke) return;
    frame = requestAnimationFrame(() => { if (active) showSnap(event.latlng); });
  }

  function addStop(point: L.LatLng, between: boolean): void {
    if (mode === "erase") {
      const erased = erasable(point);
      if (!erased) return setNote("builder_erase_missed");
      const eraser = new Eraser(erased, toMetres(ERASER_PIXELS, point));
      eraser.add(point);
      return erase(eraser);
    }
    const near = snap(point);
    if (!near) return setNote("builder_route_missed");
    const section = mode === "section" && pathFinder(network!).stretchAt(near);
    if (section) return applyDrawing({ stops: applySection(network!, plan, section) });
    const stop: Coordinates = { lat: near.coordinates.lat, lng: near.coordinates.lng };
    const last = plan.stops.at(-1);
    if (last?.lat === stop.lat && last.lng === stop.lng) return;
    if (mode === "draw" && !between) {
      if (plan.draft) return addStroke([plan.draft.at(-1)!, stop]);
      if (piecesOf(plan.stops).length > 1) return addStroke([nearestEnd(network!, plan.stops, stop), stop]);
    }
    change({ stops: between ? insertStop(network!, plan, stop) : [...plan.stops, stop] });
  }

  // With Alt the pencil erases, so a click beside the route must not add anything.
  const onClick = (event: L.LeafletMouseEvent) => { if (!hasDrawn && !(mode === "draw" && event.originalEvent.altKey)) addStop(event.latlng, event.originalEvent.shiftKey); };

  let stroke: { tool: Trace | Eraser; pointer: number; from: L.Point; isLong: boolean } | undefined;
  /** A stroke just ended, and the click that follows it is not meant. */
  let hasDrawn = false;
  let isMoving = false;

  function startStroke(event: PointerEvent): void {
    // A second finger zooms the map.
    if (stroke) return endStroke();
    const target = event.target as Element;
    if (!active || (mode !== "draw" && mode !== "erase") || !network || event.button !== 0 || isMoving || target.closest(".leaflet-control, .leaflet-popup")) return;
    const point = map.mouseEventToLatLng(event);
    const isErasing = mode === "erase" || event.altKey;
    const erased = isErasing ? erasable(point) : undefined;
    if (isErasing ? !erased : !snap(point, PENCIL_PIXELS)) return;
    map.dragging.disable();
    const tool = erased ? new Eraser(erased, toMetres(ERASER_PIXELS, point)) : new Trace(network, toMetres(SNAP_PIXELS, point));
    stroke = { tool, pointer: event.pointerId, from: map.mouseEventToContainerPoint(event), isLong: false };
    tool.add(point);
    if (tool instanceof Eraser) showPreview(tool.preview(), ERASED_COLORS);
    window.addEventListener("pointermove", moveStroke);
    window.addEventListener("pointerup", finishStroke);
    window.addEventListener("pointercancel", endStroke);
  }

  function moveStroke(event: PointerEvent): void {
    if (!stroke || event.pointerId !== stroke.pointer) return;
    stroke.isLong ||= map.mouseEventToContainerPoint(event).distanceTo(stroke.from) >= MIN_STROKE_PIXELS;
    if (!stroke.isLong) return;
    stroke.tool.add(map.mouseEventToLatLng(event));
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!stroke || !network) return;
      snapDot.remove();
      if (stroke.tool instanceof Eraser) showPreview(stroke.tool.preview(), ERASED_COLORS);
      else showPreview(planRoute(network, stroke.tool.stops(), false).legs);
    });
  }

  function endStroke(): void {
    stroke = undefined;
    window.removeEventListener("pointermove", moveStroke);
    window.removeEventListener("pointerup", finishStroke);
    window.removeEventListener("pointercancel", endStroke);
    hideSnap();
    map.dragging.enable();
  }

  function finishStroke(event: PointerEvent): void {
    if (!stroke || event.pointerId !== stroke.pointer) return;
    const { tool, isLong } = stroke;
    if (isLong) tool.add(map.mouseEventToLatLng(event), true);
    endStroke();
    // A click with the eraser removes what lies below it.
    if (!isLong && tool instanceof Trace) return;
    hasDrawn = true;
    setTimeout(() => { hasDrawn = false; });
    if (tool instanceof Eraser) return erase(tool);
    const drawn = tool.stops();
    if (drawn.length > 1) addStroke(drawn);
  }

  const strokeReach = () => toMetres(SNAP_PIXELS, map.getCenter());

  /** Whether most of a stroke runs along the way back of a round trip. A few places are enough to tell. */
  function isOnWayBack(network: Network, { legs, ...rest }: PlannedRoute, drawn: Coordinates[]): boolean {
    const points = planRoute(network, drawn, false).legs.flat();
    const samples = points.filter((_, index) => index % Math.ceil(points.length / 20) === 0);
    const wayBack = { ...rest, legs: legs.slice(-1) };
    return samples.filter((point) => isOnRoute(wayBack, point, plan.tolerance)).length > samples.length / 2;
  }

  function addStroke(drawn: Coordinates[]): void {
    let result = applyStroke(plan, route, drawn, strokeReach());
    // Whoever draws along the way back wants it as the way out, so it needs another way then.
    if (result.replaced && plan.roundTrip && route && network && !isOnWayBack(network, route, drawn)) {
      // Otherwise the way back stays where it is, although a shorter path may be free now.
      const held = { ...plan, stops: [...plan.stops, ...wayBackPins(network, route)] };
      result = applyStroke(held, planRoute(network, held.stops, true), drawn, strokeReach());
    }
    const { stops, draft, replaced } = result;
    applyDrawing({ stops, draft });
    if (replaced && $(".hikr-ext-builder-route-note").hidden) setNote("builder_route_replaced");
    // Whoever has managed the first stroke needs the room more than the instructions.
    if (localStorage.getItem(GUIDE_KEY) === null) guide.open = false;
  }

  function erase(eraser: Eraser): void {
    if (!network) return;
    if (eraser.route === draftRoute) {
      // Only what is still connected to the route can be continued.
      const [stops = []] = piecesOf(eraseRoute(network, { stops: plan.draft!, roundTrip: false }, eraser).stops);
      const isAttached = stops.length > 1 && stops[0].lat === plan.draft![0].lat && stops[0].lng === plan.draft![0].lng;
      return change({ draft: isAttached ? stops : undefined });
    }
    const erased = eraseRoute(network, plan, eraser);
    const { draft } = plan;
    const rest = draft && erased.stops.length > 1 ? planRoute(network, erased.stops, erased.roundTrip) : undefined;
    // A detour whose junction is gone stays as a piece of its own.
    if (draft && !isOnRoute(rest, draft[0], strokeReach())) applyDrawing({ ...erased, stops: fromPieces([...piecesOf(erased.stops), draft]), draft: undefined, suggestion: undefined });
    else applyDrawing(erased);
  }

  function onEscape(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !stroke) return;
    event.stopPropagation();
    cancelStroke();
  }

  function cancelStroke(): void {
    if (!stroke) return;
    endStroke();
    // Letting go of the button afterwards is not a click on the map.
    hasDrawn = true;
    window.addEventListener("pointerup", () => setTimeout(() => { hasDrawn = false; }), { once: true });
  }

  // Holding the space bar moves the map even where the pencil would draw.
  function onSpace(event: KeyboardEvent): void {
    if (event.key !== " ") return;
    const isOnMap = active && (document.activeElement === map.getContainer() || document.activeElement === document.body);
    if (isOnMap) event.preventDefault();
    isMoving = isOnMap && event.type === "keydown";
    map.getContainer().classList.toggle("is-moving", isMoving);
  }

  // Alt turns the pencil into the eraser. Without this, Windows would move the focus to the browser menu.
  function onAlt(event: KeyboardEvent): void {
    if (event.key !== "Alt" || !active || mode !== "draw") return;
    event.preventDefault();
    map.getContainer().classList.toggle("is-erasing", event.type === "keydown");
  }
  // Keys and buttons released in another window are never reported.
  function onBlur(): void {
    isMoving = false;
    map.getContainer().classList.remove("is-erasing", "is-moving");
    cancelStroke();
  }

  // Before Leaflet, which would start to move the map.
  map.getContainer().addEventListener("pointerdown", startStroke, { capture: true });
  window.addEventListener("keydown", onEscape, { capture: true });
  window.addEventListener("keydown", onSpace);
  window.addEventListener("keyup", onSpace);
  window.addEventListener("keydown", onAlt);
  window.addEventListener("keyup", onAlt);
  window.addEventListener("blur", onBlur);

  function setMode(next: PlanMode): void {
    mode = next;
    try { localStorage.setItem(MODE_KEY, mode); } catch { /* only a preference */ }
    showMode();
    hideSnap();
    drawStops();
    // The keys for the map work right away.
    map.getContainer().focus({ preventScroll: true });
  }

  function showMode(): void {
    map.getContainer().dataset.routeMode = mode;
    for (const button of panel.querySelectorAll<HTMLElement>("[data-route-mode]")) button.setAttribute("aria-pressed", String(button.dataset.routeMode === mode));
    for (const help of panel.querySelectorAll<HTMLElement>("[data-route-help]")) help.hidden = help.dataset.routeHelp !== mode;
  }

  showMode();
  panel.addEventListener("click", (event) => {
    const chosen = (event.target as HTMLElement).closest<HTMLElement>("[data-route-mode]")?.dataset.routeMode;
    if (chosen) setMode(chosen as PlanMode);
    const draft = (event.target as HTMLElement).closest<HTMLElement>("[data-route-draft]")?.dataset.routeDraft;
    const isClosing = closing && (event.target as HTMLElement).closest("[data-route-gap]");
    if (isClosing) change({ stops: closing!.stops });
    const isShorter = shorter && !isClosing && (event.target as HTMLElement).closest("[data-route-walk]");
    if (isShorter) change({ stops: shorter!.stops });
    if (draft) change({ ...(draft === "end" ? { roundTrip: false } : {}), stops: draft === "end" || draft === "return" ? finishDraft(plan, route, strokeReach(), draft) : plan.stops, draft: undefined });
    // The buttons are gone now, and the keys must still work.
    if (draft || isClosing || isShorter) map.getContainer().focus({ preventScroll: true });
  });

  for (const [selector, offer] of [["[data-route-gap]", () => closing], ["[data-route-walk]", () => shorter]] as const) {
    for (const name of ["mouseenter", "focus"]) $(selector).addEventListener(name, () => {
      const offered = offer();
      if (offered) showPreview(offered.route.legs);
    });
    for (const name of ["mouseleave", "blur"]) $(selector).addEventListener(name, () => previewLayer.clearLayers());
  }
  const guide = $<HTMLDetailsElement>(".hikr-ext-builder-guide");
  guide.open = localStorage.getItem(GUIDE_KEY) !== "closed";
  guide.addEventListener("toggle", () => {
    if (guide.open === (localStorage.getItem(GUIDE_KEY) !== "closed")) return;
    try { localStorage.setItem(GUIDE_KEY, guide.open ? "open" : "closed"); } catch { /* only a preference */ }
  });

  // Without a mouse, the arrow keys move the map below the cross in its middle.
  function onKey(event: KeyboardEvent): void {
    if (!active || event.key !== "Enter" || event.target !== map.getContainer()) return;
    event.preventDefault();
    addStop(map.getCenter(), event.shiftKey);
  }

  map.getContainer().addEventListener("keydown", onKey);
  tolerance.addEventListener("input", () => { $("[data-route-tolerance-value]").textContent = `${tolerance.value} m`; });
  tolerance.addEventListener("change", () => change({ tolerance: Number(tolerance.value) }));
  roundTrip.addEventListener("change", () => change({ roundTrip: roundTrip.checked }));
  map.on("moveend", drawArrows);
  map.on("unload", () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("keydown", onEscape, { capture: true });
    window.removeEventListener("keydown", onSpace);
    window.removeEventListener("keyup", onSpace);
    window.removeEventListener("keydown", onAlt);
    window.removeEventListener("keyup", onAlt);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("pointermove", moveStroke);
    window.removeEventListener("pointerup", finishStroke);
    window.removeEventListener("pointercancel", endStroke);
  });

  return {
    get active() { return active; },
    get plan() { return plan; },
    get history() { return history; },
    update(next) {
      const isSame = next.length === sources.length && next.every((source, index) => source === sources[index] && source.tracks === tracksSeen[index]);
      if (isSame && networkKey) return;
      if (!isSame) networkKey = "";
      sources = next;
      tracksSeen = next.map((source) => source.tracks);
      rebuild();
    },
    setActive(next) {
      active = next;
      setNote();
      map.getContainer().classList.toggle("is-planning", active);
      // Two quick stops must not zoom the map.
      map.doubleClickZoom[active ? "disable" : "enable"]();
      // Shift is used for inserting stops.
      map.boxZoom[active ? "disable" : "enable"]();
      for (const layer of [networkLayer, draftLayer, stopLayer]) {
        if (active) layer.addTo(map);
        else layer.remove();
      }
      map[active ? "on" : "off"]({ mousemove: onMove, mouseout: hideSnap, click: onClick });
      if (!active) {
        onBlur();
        hideSnap();
      }
      rebuild();
      // So that the keys work, and the space bar does not press the button again.
      if (active) map.getContainer().focus({ preventScroll: true });
    },
    setPlan(next) {
      history.length = 0;
      intended = undefined;
      plan = next;
      networkKey = "";
    },
    undo() {
      const previous = history.pop();
      if (previous) change({ ...previous, draft: previous.draft }, true);
    },
    reverse: () => { if (network) change(reverseStops(network, plan)); },
    clear: () => change({ stops: [], draft: undefined }),
    get route() { return route?.length ? route : undefined; }
  };
}
