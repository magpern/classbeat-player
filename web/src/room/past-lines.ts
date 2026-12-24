// A clamped name's box is a little taller than its lines, so that its lowest letters are whole
// (issue #1359). Chrome draws the lines past a clamp, so their tops would show in that room: they
// are not painted (their fill is clear; their colour, as read, stays the name's). The words stay in the page, where they were, for a screen reader.
import { el } from "./dom.ts";

/** Where the text's first line past `lines` begins, as an index in it; -1: there is none. */
function startOfLine(text: Text, lines: number): number {
  const range = document.createRange();
  let top = -Infinity;
  let line = -1;
  for (let i = 0; i < text.length; i += 1) {
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const r = range.getClientRects()[0];
    if (!r || !r.width || r.top <= top + r.height / 2) continue;
    top = r.top;
    line += 1;
    if (line === lines) return i;
  }
  return -1;
}

const names = (view: ParentNode): NodeListOf<HTMLElement> => view.querySelectorAll<HTMLElement>(".gel-name, .intro h1");

/** Every word painted again. Call before a view's names are measured, so that no mark of an earlier fit is left. */
export function clearPastLines(view: ParentNode): void {
  for (const name of names(view)) if (name.querySelector(".unshown")) name.replaceChildren(name.textContent ?? "");
}

/** Call after the names have their final size: each fit of a view, whichever step it ends at. */
export function blankPastLines(view: ParentNode): void {
  clearPastLines(view);
  for (const name of names(view)) {
    const lines = parseInt(getComputedStyle(name).getPropertyValue("-webkit-line-clamp"), 10);
    const text = name.firstChild;
    if (!lines || !(text instanceof Text)) continue;
    const at = startOfLine(text, lines);
    if (at < 0) continue;
    const rest = text.splitText(at);
    name.append(el("span", { class: "unshown", style: { "-webkit-text-fill-color": "transparent" } }, [rest]));
  }
}
