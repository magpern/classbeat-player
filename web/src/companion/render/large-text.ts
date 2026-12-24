// The class view with the phone's text above its ordinary size (issue #1340; companion.md, "Large
// text"). The text is drawn at that size while the view holds it. Where it does not, text is held
// below that size, each time by a short fixed list of steps down to its ordinary size, so the view
// ends at the latest as it is at 100 %. First each part that is too wide is held by itself. Then,
// while the height runs out, the groups are held one after another. Nothing is searched for, and
// nothing runs at 100 %.
import { cutNextRows, fitCue, overflows, restoreNextRows } from "./fit.ts";
import { fitKeys } from "./key-words.ts";

/** Held first to last: song title and artist; the further next rows; labels; the rest; keys and cue. */
const ORDER = ["--hold-side", "--hold-more", "--hold-label", "--hold-rest", "--hold-main"] as const;
/** The groups a key's words are in: its hint is a label, its own word holds with the cue. */
const ON_KEYS: ReadonlySet<string> = new Set(["--hold-label", "--hold-main"]);
/** The steps a text is held to, as a share of the ordinary size. */
const STEPS = [1.5, 1.25, 1] as const;
/**
 * The zone name and the cue stop a little above it: on the smallest screens they are under their
 * floor's 5 % margin at the ordinary size.
 */
const LEAST = 1.05;
/** The parts that can be too wide, each with the variable that holds it and what must fit in it. */
const WIDE = [
  ["--wide-top", ".top", ".top"],
  ["--wide-gel", ".gel", ".gel, .gel-txt, .gel-name, .gel-tg"],
  ["--wide-clock", ".clock", ".clock, .song .when"],
  ["--wide-next", ".coming", ".coming > .next:first-of-type, .coming > .next:first-of-type .nm"],
  ["--wide-keys", ".keys", ".keys, .notice, .notice .nt, .notice .h, .notice .dt"],
] as const;

const wider = (e: HTMLElement): boolean => e.scrollWidth > e.clientWidth + 1;
const tooWide = (run: HTMLElement, what: string): boolean => [...run.querySelectorAll<HTMLElement>(what)].some(wider);

/** Whether a box in `part` reaches past it. Boxes, not glyphs: a line under 1 high lets those out. */
function spills(part: HTMLElement): boolean {
  const { top, bottom } = part.getBoundingClientRect();
  return [...part.querySelectorAll<HTMLElement>(":scope > *, :scope > * > *")].some((e) => {
    const r = e.getBoundingClientRect();
    return getComputedStyle(e).display !== "inline" && r.height > 0 && (r.top < top - 1 || r.bottom > bottom + 1);
  });
}

/** Whether everything of the view is on the screen, whole. */
function fits(run: HTMLElement): boolean {
  const cue = run.querySelector<HTMLElement>(".cue");
  if (cue && overflows(cue)) return false;
  const keys = run.querySelector<HTMLElement>(".keys");
  const foot = run.getBoundingClientRect().bottom - parseFloat(getComputedStyle(run).paddingBottom);
  if (keys && keys.getBoundingClientRect().bottom > foot + 1) return false;
  return ![...run.querySelectorAll<HTMLElement>(".top, .gel, .clock, .coming")].some(spills);
}

/** A zone name of two lines that would need a third ends in an ellipsis: its part is held for it too. */
function clamped(run: HTMLElement): boolean {
  const name = run.querySelector<HTMLElement>("span.gel-name");
  return !!name && name.scrollHeight > name.clientHeight + parseFloat(getComputedStyle(name).lineHeight) / 2;
}

/** Takes every hold off again. */
export function releaseText(run: HTMLElement): void {
  for (const p of ["--text-scale", "--least", ...ORDER, ...WIDE.map(([v]) => v)]) run.style.removeProperty(p);
}

/** Fits the class view with its text drawn at `scale` times the ordinary size. */
export function fitLargeText(run: HTMLElement, scale: number): void {
  releaseText(run);
  run.classList.remove("tight", "tighter");
  for (const e of run.querySelectorAll(".cut")) e.classList.remove("cut");
  run.style.setProperty("--text-scale", String(scale));
  run.style.setProperty("--least", String(Math.min(1, LEAST / scale)));
  // A word that is too wide shows as overflow while the view is fitted, instead of breaking.
  run.classList.add("whole");
  fitKeys(run);
  const hold = (name: string, step: number, keys: boolean): void => {
    run.style.setProperty(name, String(step / scale));
    if (keys) fitKeys(run);
  };
  for (const [name, part, what] of WIDE) {
    for (const step of STEPS) if (step < scale && (tooWide(run, `${part}, ${what}`) || (part === ".gel" && clamped(run)))) hold(name, step, part === ".keys");
  }
  for (const group of ORDER) {
    for (const step of STEPS) if (step < scale && !fits(run)) hold(group, step, ON_KEYS.has(group));
    // The further next rows go before anything of a later group is held.
    if (group === "--hold-more") cutNextRows(run, () => !fits(run));
  }
  // A later hold can free the room a row went for.
  restoreNextRows(run, () => fits(run));
  run.classList.remove("whole");
  // Only what does not fit at the ordinary size either is left: the steps of that size.
  const cue = run.querySelector<HTMLElement>(".cue");
  if (cue && overflows(cue)) fitCue(run);
}
