import { expect, it, vi } from "vitest";
import { handleSuggestionKey } from "../shared/suggestion-keys";

it("moves through suggestions, wraps around and picks the active one", () => {
  const list = document.createElement("ul");
  list.innerHTML = "<li><button>A</button></li><li><button>B</button></li>";
  document.body.append(list);
  const pick = vi.fn();
  list.addEventListener("click", (event) => pick((event.target as HTMLElement).textContent));
  const press = (key: string) => handleSuggestionKey(new KeyboardEvent("keydown", { key, cancelable: true }), list);

  expect(press("Enter")).toBe(false);
  press("ArrowUp");
  press("ArrowDown");
  press("ArrowDown");
  expect(press("Enter")).toBe(true);
  expect(pick.mock.calls).toEqual([["B"]]);
  list.hidden = true;
  expect(press("ArrowDown")).toBe(false);
});
