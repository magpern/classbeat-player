// What shows of a text, letter by letter and word by word: for the fitting of larger text
// (large-width.ts, large-page.ts). Both read the layout and change nothing.
import { wider } from "../../room/held-text.ts";

let paper: CanvasRenderingContext2D | null = null;
/** The width of an ellipsis in the letters of `e`. */
function dots(e: HTMLElement): number {
  paper ??= document.createElement("canvas").getContext("2d");
  if (!paper) return 0;
  const { fontWeight, fontSize, fontFamily } = getComputedStyle(e);
  paper.font = `${fontWeight} ${fontSize} ${fontFamily}`;
  return paper.measureText("…").width;
}

/** How many letters of a name show: those before its ellipsis. A name that is left out loses none. */
export function lettersOf(name: HTMLElement): number {
  const text = name.firstChild;
  if (!(text instanceof Text) || !name.offsetWidth) return Infinity;
  if (!wider(name) && name.scrollHeight <= name.clientHeight + parseFloat(getComputedStyle(name).lineHeight) / 2) return text.data.replace(/\s/g, "").length;
  const box = name.getBoundingClientRect();
  const range = document.createRange();
  /** The right end of each letter that is in the box, line by line. */
  const lines = new Map<number, number[]>();
  for (let i = 0; i < text.length; i += 1) {
    if (!text.data[i].trim()) continue;
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const r = range.getClientRects()[0];
    if (r && r.right <= box.right + 1 && (r.top + r.bottom) / 2 < box.bottom) lines.set(Math.round(r.top), [...(lines.get(Math.round(r.top)) ?? []), r.right]);
  }
  const last = [...lines.values()].pop() ?? [];
  const end = box.right - dots(name) + 0.1;
  return [...lines.values()].reduce((sum, l) => sum + l.length, 0) - last.filter((right) => right > end).length;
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

/** Whether a word of `e` breaks inside itself that would fit a line of `own` px at the ordinary size: `grown` is how much larger `e` is drawn. */
export function breaksWord(e: HTMLElement, own: number, grown: number): boolean {
  const text = e.firstChild;
  if (!(text instanceof Text)) return false;
  const range = document.createRange();
  return [...text.data.matchAll(/[^\s-]+-?/g)].some((word) => {
    range.setStart(text, word.index);
    range.setEnd(text, word.index + word[0].length);
    // A word that breaks has a box on each of its lines.
    const boxes = [...range.getClientRects()].filter((r) => r.width > 0);
    return boxes.some((r) => Math.abs(r.top - boxes[0].top) > r.height / 2) && boxes.reduce((sum, r) => sum + r.width, 0) / grown <= own;
  });
}

/** By how much the plan of these measures reaches past the gap before the dash or the reading on its line. */
export function planOver(run: HTMLElement, measures = ".no-lost .m.lost"): number {
  return [...run.querySelectorAll<HTMLElement>(measures)].reduce((most, m) => {
    const [plan, dash] = [m.querySelector(".ev > :last-child")?.getBoundingClientRect(), m.querySelector(".rd > :first-child")?.getBoundingClientRect()];
    if (!plan || !dash || dash.top >= plan.bottom) return most;
    return Math.max(most, plan.right + PLAN_GAP - dash.left);
  }, 0);
}
/** The least space between a plan and the dash or the reading on its line, in CSS px. */
const PLAN_GAP = 6;
