function isAuthorFooter(el: HTMLElement): boolean {
  const style = el.getAttribute("style") ?? "";
  const text = (el.textContent ?? "").replace(/\s+/g, " ");
  return /clear\s*:\s*both/i.test(style) || el.style.clear === "both" || /Publiziert von/i.test(text);
}

export function findAuthorFooter(card: HTMLElement): HTMLElement | undefined {
  let node = card.nextSibling;
  while (node) {
    if (node.nodeType === Node.TEXT_NODE && !(node.textContent ?? "").trim()) {
      node = node.nextSibling;
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return undefined;
    const el = node as HTMLElement;
    if (el.classList.contains("content-list")) return undefined;
    return isAuthorFooter(el) ? el : undefined;
  }
  return undefined;
}

export function readGeodataCount(footer: HTMLElement | undefined): number | undefined {
  if (!footer) return undefined;
  const text = (footer.textContent ?? "").replace(/\s+/g, " ");
  // Hikr uses Geodata in EN/IT and Géodonnées in FR, also in mixed-language
  // lists where additional pages were fetched by the background worker.
  const match = text.match(/\b(?:Geodaten|Geodata|Géodonnées)\s*:\s*(\d+)/i);
  return match ? Number(match[1]) : 0;
}
