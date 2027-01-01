export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch));
}

/** Turn every run of spaces, tabs, line breaks and fixed spaces into one space. */
export function collapseSpaces(text: string): string {
  const plain = ["\n", "\r", "\t", "\u00a0"].reduce((result, space) => result.replaceAll(space, " "), text);
  return plain.split(" ").filter(Boolean).join(" ");
}
