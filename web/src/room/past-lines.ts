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

/** Call after the names have their final size: each fit of a view. */
export function blankPastLines(view: ParentNode): void {
  for (const name of view.querySelectorAll<HTMLElement>(".gel-name, .intro h1")) {
    if (name.querySelector(".unshown")) name.replaceChildren(name.textContent ?? "");
    const lines = parseInt(getComputedStyle(name).getPropertyValue("-webkit-line-clamp"), 10);
    const text = name.firstChild;
    if (!lines || !(text instanceof Text)) continue;
    const at = startOfLine(text, lines);
    if (at < 0) continue;
    const rest = text.splitText(at);
    name.append(el("span", { class: "unshown", style: { "-webkit-text-fill-color": "transparent" } }, [rest]));
  }
}
