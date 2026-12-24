// The words of a key always fit inside it, and a key keeps its size and place when its word changes
// (issue #1311; companion.md, "The words of a key"). Each changing word carries the key's own word
// in `data-own`: the size is taken from that one, and another word is fitted into it. A word that
// is too wide is set in the condensed face, and then smaller, never under its floor.
import { minFontPx } from "../core/word-fit.ts";
import type { WordTier } from "../core/word-fit.ts";

const NARROW = "narrow";
const FIT = "--word-fit";

/** The width a word needs: its longest word alone, or the whole of it on one line. */
function need(word: HTMLElement, how: "min-content" | "max-content"): number {
  word.style.width = how;
  const w = word.getBoundingClientRect().width;
  word.style.removeProperty("width");
  return w;
}

/** Sets the word smaller until it needs no more than `room`, or it is at its floor. */
function shrink(word: HTMLElement, room: number, how: "min-content" | "max-content"): void {
  const wide = need(word, how);
  if (wide <= room) return;
  const face = word.classList.contains(NARROW) ? "number" : "text";
  const size = parseFloat(getComputedStyle(word).fontSize);
  // The layout viewport: a phone's window grows with a page that overflows, the screen does not.
  const view = document.documentElement;
  const floor = minFontPx(word.dataset.tier as WordTier, face, view.clientWidth, view.clientHeight);
  const by = Math.min(1, Math.max(floor / size, (room / wide) * 0.99));
  word.style.setProperty(FIT, String(by));
}

const lines = (word: HTMLElement): number => Math.round(word.getBoundingClientRect().height / parseFloat(getComputedStyle(word).lineHeight));

function plain(word: HTMLElement): void {
  word.classList.remove(NARROW);
  for (const p of [FIT, "min-height", "width"]) word.style.removeProperty(p);
}

/** The key's own word: in its face while it fits there, else in the condensed one. */
function fitOwn(word: HTMLElement, room: number): void {
  shrink(word, room, "min-content");
  if (need(word, "min-content") <= room) return;
  word.style.removeProperty(FIT);
  word.classList.add(NARROW);
  shrink(word, room, "min-content");
}

/** Another word than the key's own: on no more lines than that one had. */
function fitOther(word: HTMLElement, room: number, ownLines: number): void {
  const how = ownLines > 1 ? "min-content" : "max-content";
  if (need(word, how) <= room) return;
  word.classList.add(NARROW);
  shrink(word, room, how);
}

/** Writes only another text: a screen reader's tree is not made new for the same words. */
function write(word: HTMLElement, text: string): void {
  if (word.textContent !== text) word.textContent = text;
}

export function fitKey(key: HTMLElement): void {
  const words = [...key.querySelectorAll<HTMLElement>("[data-own]")];
  const shown = words.map((w) => w.textContent ?? "");
  key.style.removeProperty("width");
  for (const w of words) {
    plain(w);
    write(w, w.dataset.own ?? "");
  }
  const style = getComputedStyle(key);
  const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  const room = (): number => key.clientWidth - padding;
  for (const w of words) fitOwn(w, room());
  // A key as wide as its words (Undo, in the notice) keeps the width of its own.
  if (key.closest(".notice")) key.style.width = `${key.getBoundingClientRect().width}px`;
  words.forEach((w, i) => {
    const height = w.getBoundingClientRect().height;
    const ownLines = lines(w);
    if (shown[i] !== w.dataset.own) {
      plain(w);
      write(w, shown[i]);
      fitOther(w, room(), ownLines);
    }
    w.style.minHeight = `${height}px`;
  });
}

/** Every key under `root` that is on the page. */
export function fitKeys(root: ParentNode): void {
  for (const key of root.querySelectorAll<HTMLElement>(".key")) if (key.isConnected) fitKey(key);
}

/** Writes another word on a key and fits it, only when the word changes. */
export function setWord(key: HTMLElement, selector: ".kl" | ".kh", text: string): void {
  const word = key.querySelector<HTMLElement>(selector);
  if (!word || word.textContent === text) return;
  word.textContent = text;
  if (key.isConnected) fitKey(key);
}
