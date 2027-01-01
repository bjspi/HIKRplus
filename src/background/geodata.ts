import { CFB } from "xlsx";
import { cache } from "../shared/cache";
import type { GeodataCacheRecord } from "../shared/types";

// KMZ files are ZIP archives around one KML file.
function unzip(bytes: Uint8Array): Uint8Array {
  const archive = CFB.read(bytes, { type: "array" });
  const entry = archive.FileIndex.find((file: { name: string }) => /\.(kml|gpx)$/i.test(file.name));
  if (!entry) throw new Error("No track inside the archive");
  return new Uint8Array(entry.content as ArrayLike<number>);
}

export function decodeGeodata(data: Uint8Array): string {
  const bytes = data[0] === 0x50 && data[1] === 0x4b ? unzip(data) : data;
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  const encoding = head.match(/encoding=["']([\w-]+)["']/i)?.[1] ?? "utf-8";
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(encoding);
  } catch {
    decoder = new TextDecoder();
  }
  const text = decoder.decode(bytes);
  if (!/<(?:\w+:)?(?:gpx|kml)[\s>]/i.test(text)) throw new Error("Not a GPX or KML file");
  return text;
}

// HIKR serves tracks from f.hikr.org without CORS, so a content script cannot
// read them. Uploaded files never change, hence no expiry.
export async function getGeodata(url: string): Promise<GeodataCacheRecord> {
  const source = new URL(url);
  source.protocol = "https:";
  if (!/(^|\.)hikr\.org$/.test(source.hostname)) throw new Error("Expected a HIKR track");
  const cached = await cache.getGeodata(source.href);
  if (cached) return cached;
  const response = await fetch(source, { credentials: "include" });
  if (!response.ok) throw new Error(`HIKR HTTP ${response.status}`);
  const text = decodeGeodata(new Uint8Array(await response.arrayBuffer()));
  return cache.putGeodata({ id: source.href, text, fetchedAt: Date.now() });
}
