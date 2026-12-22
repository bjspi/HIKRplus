import { escapeHtml as esc } from "../../shared/html";
import { fetchHikrPage } from "../hikr-page";
import { buildPhotoPageUrl, buildPhotoThumbUrl, buildPhotoFullUrl, parsePhotoAnnotations } from "../../shared/photo-annotations";
import type { AnnotatedPeak, PhotoAnnotationCache } from "../../shared/types";
import { devLog, devWarn } from "../../shared/dev-log";
import type { HikrFeature } from "../feature-types";
import { loadTours } from "../tour-data";
import { currentTourUrls } from "../../shared/url";

interface PhotoJob {
  photoId: string;
  tourTitle: string;
  tourUrl: string;
  tourDate?: string;
}

interface PeakEntry {
  peak: AnnotatedPeak;
  photos: PhotoJob[];
}

// ── Parallelisierung ────────────────────────────────────────
const GALLERY_CONCURRENCY = 4;  // parallele Tour-/Galerie-Seitenabrufe
const PHOTO_CONCURRENCY   = 6;  // parallele Einzelfoto-Annotationsabrufe
// ────────────────────────────────────────────────────────────

async function fetchAnnotations(photoId: string): Promise<PhotoAnnotationCache> {
  // Check cache first (content scripts have direct chrome.storage.local access)
  const cacheKey = `hikr.photo.annotations.v2.${photoId}`;
  const stored = (await chrome.storage.local.get(cacheKey))[cacheKey] as PhotoAnnotationCache | undefined;
  if (stored?.expiresAt && stored.expiresAt > Date.now()) return stored;

  const html = await fetchHikrPage(buildPhotoPageUrl(photoId));
  const peaks = parsePhotoAnnotations(html);

  const record: PhotoAnnotationCache = {
    photoId,
    peaks,
    fetchedAt: Date.now(),
    expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000
  };
  await chrome.storage.local.set({ [cacheKey]: record });
  return record;
}

export interface SnowReport {
  entries: PeakEntry[];
  // All peaks per photo for lightbox (ignores highestPeakOnly)
  photoAnnotations: Map<string, AnnotatedPeak[]>;
  failed: number;
}

async function scanPhotos(
  jobs: PhotoJob[],
  highestPeakOnly: boolean,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal
): Promise<SnowReport> {
  const peakMap = new Map<string, PeakEntry>();
  const photoAnnotations = new Map<string, AnnotatedPeak[]>();
  let done = 0;
  let failed = 0;
  const queue = [...jobs];

  async function worker(): Promise<void> {
    while (queue.length > 0 && !signal?.aborted) {
      const job = queue.shift();
      if (!job) return;
      try {
        const result = await fetchAnnotations(job.photoId);
        // Store ALL peaks for this photo so lightbox can show every annotation
        if (result.peaks.length > 0) {
          photoAnnotations.set(job.photoId, result.peaks);
        }
        // When highestPeakOnly: only credit this photo to the highest-elevation peak in overview
        const peaks = highestPeakOnly && result.peaks.length > 1
          ? [result.peaks.reduce((a, b) => b.elevation > a.elevation ? b : a)]
          : result.peaks;
        for (const peak of peaks) {
          const key = `${peak.elevation}:${peak.name.toLowerCase()}`;
          const existing = peakMap.get(key);
          if (existing) {
            existing.photos.push(job);
          } else {
            peakMap.set(key, { peak, photos: [job] });
          }
        }
      } catch (error) {
        failed++;
        devWarn("snow", "photo annotation fetch failed", { photoId: job.photoId, error });
      }
      done++;
      onProgress(done, jobs.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(PHOTO_CONCURRENCY, jobs.length) }, () => worker()));
  return {
    entries: [...peakMap.values()].sort((a, b) => b.peak.elevation - a.peak.elevation),
    photoAnnotations,
    failed
  };
}

export async function scanTours(
  urls: string[],
  highestPeakOnly: boolean,
  onProgress: (label: string, done: number, total: number) => void,
  signal?: AbortSignal
): Promise<SnowReport> {
  const jobs: PhotoJob[] = [];
  let failedTours = 0;
  // Load in small groups so progress is visible and stopping takes effect.
  for (let start = 0; start < urls.length && !signal?.aborted; start += GALLERY_CONCURRENCY) {
    onProgress("Touren werden geladen", start, urls.length);
    const group = urls.slice(start, start + GALLERY_CONCURRENCY);
    const { tours } = await loadTours(group, false, GALLERY_CONCURRENCY);
    failedTours += group.length - tours.length;
    for (const tour of tours) {
      for (const photoId of tour.galleryPhotoIds ?? []) {
        jobs.push({ photoId, tourTitle: tour.title ?? tour.url, tourUrl: tour.url, tourDate: tour.dateOfHike });
      }
    }
  }
  devLog("snow", "jobs prepared", { tours: urls.length, photos: jobs.length });
  const report = await scanPhotos(jobs, highestPeakOnly, (done, total) => onProgress("Bilder werden gescannt", done, total), signal);
  return { ...report, failed: report.failed + failedTours };
}

function entryHtml({ peak, photos }: PeakEntry): string {
  const peakKey = `${peak.elevation}:${peak.name.toLowerCase()}`;
  const thumbs = photos.map((photo) => {
    const caption = photo.tourDate ? `${photo.tourTitle} (${photo.tourDate})` : photo.tourTitle;
    return `<a class="hikr-ext-snow-thumb-link" href="${esc(buildPhotoFullUrl(photo.photoId))}" target="_blank" rel="noopener noreferrer" data-photo-id="${esc(photo.photoId)}" data-peak-key="${esc(peakKey)}" data-tour="${esc(caption)}" title="${esc(caption)}"><img src="${esc(buildPhotoThumbUrl(photo.photoId))}" alt="${esc(peak.name)}" loading="lazy" /></a>`;
  }).join("");
  const name = peak.dirUrl
    ? `<a class="hikr-ext-snow-peak-name" href="${esc(peak.dirUrl)}" target="_blank" rel="noopener noreferrer">${esc(peak.name)}</a>`
    : `<span class="hikr-ext-snow-peak-name">${esc(peak.name)}</span>`;
  const tours = [...new Map(photos.map((photo) => [photo.tourUrl, photo])).values()].map((photo) =>
    `<a href="${esc(photo.tourUrl)}" target="_blank" rel="noopener noreferrer">${esc(photo.tourTitle)}</a>${photo.tourDate ? ` (${esc(photo.tourDate)})` : ""}`
  ).join(", ");
  return `<div class="hikr-ext-snow-entry">
      <div class="hikr-ext-snow-meta">
        <span class="hikr-ext-snow-elevation">▲ ${peak.elevation} m</span>
        ${name}
        <span class="hikr-ext-snow-tours">${tours}</span>
      </div>
      <div class="hikr-ext-snow-thumbs">${thumbs}</div>
    </div>`;
}

/** Fill `container` with the report. Photos open in a lightbox inside `host`. */
export function renderSnowEntries(container: HTMLElement, host: HTMLElement, report: SnowReport, emptyText: string): void {
  container.innerHTML = report.entries.map(entryHtml).join("") || `<p class="hikr-ext-snow-empty">${esc(emptyText)}</p>`;
  container.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>(".hikr-ext-snow-thumb-link");
    if (!link) return;
    event.preventDefault();
    openSnowLightbox(host, link, report.photoAnnotations);
  });
}

export function downloadSnowJson(entries: PeakEntry[]): void {
  const peaks = entries.map(({ peak, photos }) => ({
    name: peak.name,
    elevation: peak.elevation,
    dirUrl: peak.dirUrl,
    photos: photos.map((photo) => ({
      ...photo,
      photoUrl: buildPhotoFullUrl(photo.photoId),
      thumbUrl: buildPhotoThumbUrl(photo.photoId)
    }))
  }));
  const json = JSON.stringify({ exportedAt: new Date().toISOString(), peaks }, null, 2);
  // chrome.downloads only exists in the background worker.
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "HIKR_Schneelagen.json";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function renderModal(root: HTMLElement, report: SnowReport): void {
  root.querySelector(".hikr-ext-snow-modal")?.remove();
  const modal = document.createElement("div");
  modal.className = "hikr-ext-snow-modal";
  modal.innerHTML = `
    <div class="hikr-ext-snow-frame">
      <div class="hikr-ext-snow-header">
        <span>Schneelagenrecherche – ${report.entries.length} Punkte mit Annotationen</span>
        <div style="display:flex;gap:8px;align-items:center">
          ${report.entries.length ? `<button class="hikr-ext-snow-export" type="button">📥 JSON</button>` : ""}
          <button class="hikr-ext-snow-close" type="button" aria-label="Schließen">✕</button>
        </div>
      </div>
      <div class="hikr-ext-snow-body"></div>
    </div>`;
  root.append(modal);
  renderSnowEntries(modal.querySelector<HTMLElement>(".hikr-ext-snow-body")!, modal, report,
    "Keine annotierten Bilder in den sichtbaren Touren gefunden.");
  modal.querySelector(".hikr-ext-snow-close")?.addEventListener("click", () => modal.remove());
  modal.querySelector(".hikr-ext-snow-export")?.addEventListener("click", () => downloadSnowJson(report.entries));
  modal.addEventListener("click", (event) => { if (event.target === modal) modal.remove(); });
  document.addEventListener("keydown", function handler(event) {
    if (!modal.isConnected) { document.removeEventListener("keydown", handler); return; }
    // The open photo handles its own Escape first.
    if (event.key === "Escape" && !modal.querySelector(".hikr-ext-snow-lightbox")) modal.remove();
  });
}

function openSnowLightbox(modal: HTMLElement, clickedLink: HTMLAnchorElement, photoAnnotations: Map<string, AnnotatedPeak[]>): void {
  modal.querySelector(".hikr-ext-snow-lightbox")?.remove();

  const allLinks = [...modal.querySelectorAll<HTMLAnchorElement>(".hikr-ext-snow-thumb-link")];
  let currentIndex = allLinks.indexOf(clickedLink);

  function showAt(index: number): void {
    currentIndex = (index + allLinks.length) % allLinks.length;
    const link = allLinks[currentIndex]!;
    const pid = link.dataset.photoId ?? "";
    const activePeakKey = link.dataset.peakKey ?? "";
    const photoPageUrl = `https://www.hikr.org/gallery/photo${pid}.html`;
    const tourTitle = link.dataset.tour ?? "";

    // Use all peaks for this photo so every annotation is visible in lightbox
    const peaks = photoAnnotations.get(pid) ?? [];
    const overlays = peaks.map(peak => {
      if (peak.x === undefined || peak.y === undefined) return "";
      const key = `${peak.elevation}:${peak.name.toLowerCase()}`;
      const cls = key === activePeakKey
        ? "hikr-ext-snow-annotation hikr-ext-snow-annotation--active"
        : "hikr-ext-snow-annotation";
      return `<div class="${cls}" style="left:${(peak.x * 100).toFixed(3)}%;top:${(peak.y * 100).toFixed(3)}%">${esc(peak.name)} ${peak.elevation} m</div>`;
    }).join("");

    const img = lb.querySelector<HTMLImageElement>(".hikr-ext-snow-lb-img")!;
    const annotContainer = lb.querySelector<HTMLElement>(".hikr-ext-snow-lb-annotations")!;

    // Clear while new image loads; set annotations after load so wrapper has correct size
    annotContainer.innerHTML = "";
    img.onload = () => {
      annotContainer.innerHTML = overlays;
    };
    img.src = buildPhotoFullUrl(pid);

    lb.querySelector<HTMLElement>(".hikr-ext-snow-lb-caption")!.textContent = tourTitle;
    lb.querySelector<HTMLElement>(".hikr-ext-snow-lb-counter")!.textContent = `${currentIndex + 1} / ${allLinks.length}`;
    lb.querySelector<HTMLAnchorElement>(".hikr-ext-snow-lb-photolink")!.href = photoPageUrl;
  }

  const lb = document.createElement("div");
  lb.className = "hikr-ext-snow-lightbox";
  lb.innerHTML = `
    <div class="hikr-ext-snow-lb-frame">
      <div class="hikr-ext-snow-lb-bar">
        <span class="hikr-ext-snow-lb-counter"></span>
        <span class="hikr-ext-snow-lb-caption"></span>
        <a class="hikr-ext-snow-lb-photolink" href="#" target="_blank" rel="noopener noreferrer" title="Annotiertes Foto auf hikr.org öffnen">↗ Fotoseite</a>
        <button class="hikr-ext-snow-lb-close" type="button">✕</button>
      </div>
      <div class="hikr-ext-snow-lb-stage">
        <button class="hikr-ext-snow-lb-nav hikr-ext-snow-lb-prev">&#8249;</button>
        <div class="hikr-ext-snow-lb-img-wrap">
          <img class="hikr-ext-snow-lb-img" alt="" />
          <div class="hikr-ext-snow-lb-annotations"></div>
        </div>
        <button class="hikr-ext-snow-lb-nav hikr-ext-snow-lb-next">&#8250;</button>
      </div>
    </div>`;
  modal.append(lb);

  lb.querySelector(".hikr-ext-snow-lb-close")?.addEventListener("click", () => lb.remove());
  lb.querySelector(".hikr-ext-snow-lb-prev")?.addEventListener("click", () => showAt(currentIndex - 1));
  lb.querySelector(".hikr-ext-snow-lb-next")?.addEventListener("click", () => showAt(currentIndex + 1));
  lb.addEventListener("click", (e) => { if (e.target === lb) lb.remove(); });
  document.addEventListener("keydown", function handler(e) {
    if (!lb.isConnected) { document.removeEventListener("keydown", handler, true); return; }
    if (e.key === "ArrowRight") showAt(currentIndex + 1);
    if (e.key === "ArrowLeft") showAt(currentIndex - 1);
    if (e.key === "Escape") { e.stopImmediatePropagation(); lb.remove(); }
  }, true);

  showAt(allLinks.indexOf(clickedLink));
}

let activeRun = 0;

async function runSnowResearch(context: Parameters<HikrFeature["run"]>[0]): Promise<void> {
  const runId = ++activeRun;
  const report = await scanTours(currentTourUrls(), context.settings.ui.snowHighestPeakOnly ?? true, (label, done, total) => {
    if (runId === activeRun) context.log(`${label} (${done}/${total})...`);
  });
  if (runId !== activeRun) return;
  context.log(`Schneelagenrecherche: ${report.entries.length} Punkte`);
  renderModal(context.root, report);
}

export const snowResearchFeature: HikrFeature = {
  id: "snowResearch",
  title: "Schneelagenrecherche",
  matchesPage: (context) => context.tourUrls.length > 0 && context.pageType === "searchResults",
  run(context) {
    document.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-hikr-action="snow"]');
      if (!button) return;
      void runSnowResearch(context).catch((error) => context.log(`Schneelagen: ${String(error)}`));
    });
  }
};
