/** Arrow keys and Enter for a suggestion list. Returns true when the key was used. */
export function handleSuggestionKey(event: KeyboardEvent, list: HTMLElement | null | undefined): boolean {
  if (!list || list.hidden) return false;
  const options = [...list.querySelectorAll<HTMLButtonElement>("button")];
  if (!options.length) return false;
  const current = options.findIndex((option) => option.classList.contains("is-active"));
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = current < 0 && step < 0 ? options.length - 1 : (current + step + options.length) % options.length;
    options.forEach((option, index) => option.classList.toggle("is-active", index === next));
    options[next].scrollIntoView?.({ block: "nearest" });
    return true;
  }
  if (event.key !== "Enter" || current < 0) return false;
  event.preventDefault();
  // The tab lists select on mousedown (before blur), the options page on click.
  options[current].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  if (options[current].isConnected) options[current].click();
  return true;
}
