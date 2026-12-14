type SearchField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

// HIKR leaves elevation and day inputs unnamed. Duration, grade and date
// controls share their names across several distinct ranges.
const repeatedNames = new Set(["rando_hours", "rando_minutes", "ai", "aa",
  "fromDay", "fromMonth", "fromYear", "toDay", "toMonth", "toYear"]);

function fieldKey(input: SearchField): string {
  if (!input.name && !input.matches("#mi, #ma, #ni, #na, #min_days, #max_days")) return "";
  return input.id && (!input.name || repeatedNames.has(input.name)) ? input.id : input.name;
}

export function collectForm(form: HTMLFormElement): Record<string, string | boolean> {
  const data: Record<string, string | boolean> = {};
  form.querySelectorAll<SearchField>("input, select, textarea").forEach((input) => {
    const key = fieldKey(input);
    if (!key || !input.offsetParent) return;
    if (input instanceof HTMLInputElement && ["button", "submit", "reset", "hidden"].includes(input.type)) return;
    if (input instanceof HTMLInputElement && input.type === "radio") {
      if (input.checked) data[key] = input.value;
    } else if (input instanceof HTMLInputElement && input.type === "checkbox") data[key] = input.checked;
    else data[key] = input.value;
  });
  return data;
}

export function restoreForm(form: HTMLFormElement, data: Record<string, string | boolean>) {
  form.querySelectorAll<SearchField>("input, select, textarea").forEach((input) => {
    const key = fieldKey(input);
    if (!key || !input.offsetParent) return;
    // Older presets used the shared field name for both date ranges.
    const value = data[key] ?? data[input.name];
    if (value === undefined) return;
    if (input instanceof HTMLInputElement && input.type === "radio") input.checked = String(value) === input.value;
    else if (input instanceof HTMLInputElement && input.type === "checkbox") input.checked = value === true;
    else input.value = String(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
