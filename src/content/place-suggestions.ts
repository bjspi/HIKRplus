import { parseCoordinateField } from "../shared/coordinates";
import { escapeHtml as esc } from "../shared/html";
import { sendMessage } from "../shared/messages";
import { handleSuggestionKey } from "../shared/suggestion-keys";
import type { Coordinates } from "../shared/types";

export interface Place {
  name: string;
  coordinates: Coordinates;
}

/** Offer address suggestions below an input. Coordinates typed by hand are left alone. */
export function attachPlaceSuggestions(input: HTMLInputElement, onPick: (place: Place) => void): void {
  input.setAttribute("autocomplete", "off");
  const wrap = document.createElement("div");
  wrap.className = "hikr-ext-suggest-wrap";
  input.before(wrap);
  const list = document.createElement("ul");
  list.className = "hikr-ext-suggest-list";
  list.hidden = true;
  wrap.append(input, list);

  let timer: number | undefined;
  let seq = 0;
  function hide() {
    window.clearTimeout(timer);
    seq++;
    list.hidden = true;
    list.innerHTML = "";
  }

  input.addEventListener("input", () => {
    hide();
    const query = input.value.trim();
    if (query.length < 3 || parseCoordinateField(query)) return;
    const current = ++seq;
    timer = window.setTimeout(async () => {
      try {
        const response = await sendMessage({ type: "GEOCODE_SUGGESTIONS", query });
        if (current !== seq) return;
        const geocodes = "geocodes" in response ? response.geocodes : [];
        list.innerHTML = geocodes.map((item) =>
          `<li><button type="button" data-lat="${item.coordinates.lat}" data-lng="${item.coordinates.lng}">${esc(item.displayName)}</button></li>`
        ).join("");
        list.hidden = !geocodes.length;
      } catch {
        if (current === seq) hide();
      }
    }, 600);
  });

  list.addEventListener("mousedown", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-lat]");
    if (!button) return;
    event.preventDefault();
    onPick({
      name: button.textContent ?? "",
      coordinates: { lat: Number(button.dataset.lat), lng: Number(button.dataset.lng) }
    });
    hide();
    input.focus();
  });
  input.addEventListener("blur", () => window.setTimeout(hide, 150));
  input.addEventListener("keydown", (event) => {
    if (handleSuggestionKey(event, list)) return;
    if (event.key === "Escape") hide();
  });
}
