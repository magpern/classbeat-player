// What shows of a text, letter by letter and word by word: for the fitting of larger text
// (large-width.ts, large-page.ts). Both read the layout and change nothing.
import { wider } from "../../room/held-text.ts";

/** How many letters of a name show: those before its ellipsis. A name that is left out loses none. */
export function lettersOf(name: HTMLElement): number {
  const text = name.firstChild;
  if (!(text instanceof Text) || !name.offsetWidth) return Infinity;
  if (!wider(name) && name.scrollHeight <= name.clientHeight + parseFloat(getComputedStyle(name).lineHeight) / 2) return text.data.replace(/\s/g, "").length;
  const box = name.getBoundingClientRect();
  const range = document.createRange();
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (!text.data[i].trim()) continue;
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const r = range.getClientRects()[0];
    if (r && r.right <= box.right + 1 && (r.top + r.bottom) / 2 < box.bottom) count += 1;
  }
  return count;
}

/** By how much the words of a text are wider than `line`, in all: a word that is would break inside itself. */
export function wordsOver(e: HTMLElement, line: number): number {
  const range = document.createRange();
  let sum = 0;
  const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  for (let text = walk.nextNode() as Text | null; text; text = walk.nextNode() as Text | null) {
    // A text that stays on one line is one word: the class code, with its hyphen.
    const words = text.parentElement && getComputedStyle(text.parentElement).whiteSpace === "nowrap" ? /\S.*/g : /[^\s-]+-?/g;
    for (const word of text.data.matchAll(words)) {
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      sum += Math.max(0, range.getBoundingClientRect().width - line);
    }
  }
  return sum;
}
