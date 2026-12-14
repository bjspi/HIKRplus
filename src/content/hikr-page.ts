// Issue site requests from the HIKR tab with its own session and language.
export async function fetchHikrPage(url: string): Promise<string> {
  const page = new URL(url, location.href);
  if (page.origin !== "https://www.hikr.org") throw new Error("Expected a HIKR page");
  const response = await fetch(page, { credentials: "same-origin", mode: "same-origin" });
  if (!response.ok) throw new Error(`HIKR HTTP ${response.status}`);
  return response.text();
}
