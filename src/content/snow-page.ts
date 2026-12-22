import { parseCoordinateField } from "../shared/coordinates";
import { escapeHtml as esc } from "../shared/html";
import { sendMessage } from "../shared/messages";
import { clearSnowPlaces, loadSnowHistory, readSnowReport, rememberSnowReport, snowReportUrl, type SnowHistory, type SnowReportQuery } from "../shared/snow-report";
import type { ExtensionSettings } from "../shared/types";
import { collectHikrTourUrls, mainListingCards } from "../shared/url";
import { nextPage } from "./features/pagination";
import { downloadSnowJson, renderSnowEntries, scanTours } from "./features/snow-research";
import { fetchHikrPage } from "./hikr-page";
import { attachPlaceSuggestions, type Place } from "./place-suggestions";

const PERIODS = [7, 14, 30, 60, 90];
const MAX_PAGES = 15;

async function collectSearchTours(signal: AbortSignal, onPage: (tours: number) => void): Promise<string[]> {
  const tours = new Set<string>();
  const visited = new Set<string>();
  let doc: Document = document;
  let url = location.href.split("#")[0];
  for (let page = 0; page < MAX_PAGES && !signal.aborted; page++) {
    visited.add(url);
    for (const card of mainListingCards(doc)) {
      const [tour] = collectHikrTourUrls(card, url);
      if (tour) tours.add(tour);
    }
    onPage(tours.size);
    const next = nextPage(doc, url);
    if (!next || visited.has(next)) break;
    url = next;
    doc = new DOMParser().parseFromString(await fetchHikrPage(url), "text/html");
  }
  return [...tours];
}

function pageHtml(query: SnowReportQuery, settings: ExtensionSettings, history: SnowHistory): string {
  const periods = [...new Set([...PERIODS, query.days])].sort((a, b) => a - b);
  const saved = settings.savedLocations.map((entry) =>
    `<button type="button" data-saved="${esc(entry.id)}">${esc(entry.name)}</button>`).join("");
  const recent = history.places.map((entry, index) =>
    `<button type="button" data-recent="${index}" title="${esc(entry.name)}">${esc(entry.name)}</button>`).join("");
  return `
    <header>
      <h1>❄ Schneelagenbericht</h1>
      <p>Annotierte Tourenfotos im Umkreis eines Ortes, sortiert nach Höhe.</p>
      <form>
        <label class="hikr-ext-snow-place">Ort oder Koordinaten
          <input name="place" type="text" required placeholder="z. B. Engelberg" value="${esc(query.place)}" />
        </label>
        <label>Umkreis (km)
          <input name="radius" type="number" min="1" max="300" required value="${query.radiusKm}" />
        </label>
        <label>Touren der letzten
          <select name="days">${periods.map((days) => `<option value="${days}"${days === query.days ? " selected" : ""}>${days} Tage</option>`).join("")}</select>
        </label>
        <button type="submit" class="hikr-ext-snow-submit">Bericht anzeigen</button>
      </form>
      ${saved ? `<div class="hikr-ext-snow-saved"><span>Gespeicherte Orte:</span> ${saved}</div>` : ""}
      ${recent ? `<div class="hikr-ext-snow-saved"><span>Zuletzt verwendet:</span> ${recent}<button type="button" class="hikr-ext-snow-clear" data-recent-clear>Liste leeren</button></div>` : ""}
    </header>
    <div class="hikr-ext-snow-progress" hidden>
      <span role="status"></span>
      <progress></progress>
      <button type="button" data-snow-stop>Stoppen und Zwischenstand zeigen</button>
    </div>
    <div class="hikr-ext-snow-toolbar" hidden>
      <strong></strong>
      <a href="${esc(location.href.split("#")[0])}" target="_blank" rel="noopener noreferrer">Touren auf HIKR ↗</a>
      <button type="button" data-snow-reload hidden>Fortsetzen</button>
      <button type="button" data-snow-json>JSON</button>
    </div>
    <div class="hikr-ext-snow-results"></div>`;
}

function setupForm(page: HTMLElement, query: SnowReportQuery, settings: ExtensionSettings, history: SnowHistory): void {
  const form = page.querySelector("form")!;
  const input = form.querySelector<HTMLInputElement>('[name="place"]')!;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  let picked: Place | undefined = query.coordinates && { name: query.place, coordinates: query.coordinates };
  const pick = (place: Place) => {
    picked = place;
    input.value = place.name;
    input.setCustomValidity("");
  };
  input.addEventListener("input", () => input.setCustomValidity(""));
  attachPlaceSuggestions(input, pick);
  page.querySelector("header")!.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>(".hikr-ext-snow-saved button");
    if (!button) return;
    if ("recentClear" in button.dataset) {
      void clearSnowPlaces().then(() => button.parentElement!.remove());
      return;
    }
    const saved = settings.savedLocations.find((location) => location.id === button.dataset.saved);
    const coordinates = saved && parseCoordinateField(saved.coordinates);
    const place = saved ? coordinates && { name: saved.name, coordinates } : history.places[Number(button.dataset.recent)];
    if (!place) return;
    pick(place);
    form.requestSubmit();
  });

  async function resolvePlace(name: string): Promise<Place | undefined> {
    if (picked?.name === name) return picked;
    const coordinates = parseCoordinateField(name);
    if (coordinates) return { name, coordinates };
    const response = await sendMessage({ type: "GEOCODE_LOCATION", query: name });
    return "geocode" in response && response.geocode ? { name, coordinates: response.geocode.coordinates } : undefined;
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    submit.disabled = true;
    void resolvePlace(input.value.trim()).then((place) => {
      if (!place) throw new Error("Ort nicht gefunden");
      const target = snowReportUrl({ place: place.name, coordinates: place.coordinates, radiusKm: Number(data.get("radius")), days: Number(data.get("days")) });
      // An address differing only in its fragment does not load by itself.
      const samePage = target.split("#")[0] === location.href.split("#")[0];
      location.href = target;
      if (samePage) location.reload();
    }).catch((error) => {
      submit.disabled = false;
      input.setCustomValidity(error instanceof Error ? error.message : String(error));
      input.reportValidity();
    });
  });
  if (!query.coordinates) input.focus();
}

async function buildReport(page: HTMLElement, query: SnowReportQuery, settings: ExtensionSettings): Promise<void> {
  const progress = page.querySelector<HTMLElement>(".hikr-ext-snow-progress")!;
  const status = progress.querySelector("span")!;
  const bar = progress.querySelector("progress")!;
  const toolbar = page.querySelector<HTMLElement>(".hikr-ext-snow-toolbar")!;
  const results = page.querySelector<HTMLElement>(".hikr-ext-snow-results")!;
  const controller = new AbortController();
  progress.querySelector("[data-snow-stop]")!.addEventListener("click", () => controller.abort());
  toolbar.querySelector("[data-snow-reload]")!.addEventListener("click", () => location.reload());
  progress.hidden = false;
  try {
    status.textContent = "Touren werden gesucht …";
    const urls = await collectSearchTours(controller.signal, (count) => { status.textContent = `${count} Touren gefunden …`; });
    const report = await scanTours(urls, settings.ui.snowHighestPeakOnly ?? true, (label, done, total) => {
      status.textContent = `${label} ${done}/${total}`;
      bar.max = Math.max(1, total);
      bar.value = done;
    }, controller.signal);
    toolbar.querySelector("strong")!.textContent =
      `${report.entries.length} Punkte aus ${urls.length} Touren · ${query.radiusKm} km um ${query.place} · letzte ${query.days} Tage`
      + (controller.signal.aborted ? " · unvollständig" : "")
      + (report.failed ? ` · ${report.failed} Abrufe fehlgeschlagen` : "");
    toolbar.querySelector<HTMLElement>("[data-snow-reload]")!.hidden = !controller.signal.aborted && !report.failed;
    toolbar.querySelector("[data-snow-json]")!.addEventListener("click", () => downloadSnowJson(report.entries));
    renderSnowEntries(results, page, report,
      urls.length ? "Keine annotierten Fotos in diesen Touren gefunden." : "Keine Touren gefunden. Vergrößere den Umkreis oder den Zeitraum.");
    toolbar.hidden = false;
  } catch (error) {
    results.innerHTML = `<p class="hikr-ext-snow-empty">Der Bericht konnte nicht geladen werden: ${esc(String(error))}</p>`;
  } finally {
    progress.hidden = true;
  }
}

/** Replace the search page with the report. */
export async function runSnowPage(root: HTMLElement, settings: ExtensionSettings): Promise<void> {
  let history = await loadSnowHistory();
  const query = readSnowReport(new URL(location.href), history);
  if (query.coordinates) history = await rememberSnowReport(query);
  document.documentElement.classList.add("hikr-ext-snow-view");
  document.title = query.coordinates ? `❄ ${query.place} · ${query.radiusKm} km · Schneelagen` : "❄ Schneelagenbericht";
  const page = document.createElement("main");
  page.className = "hikr-ext-snow-page";
  page.innerHTML = pageHtml(query, settings, history);
  root.append(page);
  setupForm(page, query, settings, history);
  if (query.coordinates) await buildReport(page, query, settings);
}
