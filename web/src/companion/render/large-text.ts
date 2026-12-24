// The class view with the phone's text above its ordinary size (issue #1340; companion.md, "Large
// text"). The keys come first, in the boxes they have at the ordinary size (large-keys.ts): what
// is left is for the words above them. Those are drawn at the phone's size while the view holds
// them. Where it does not, a text is held below that size, by a short fixed list of steps down to
// its ordinary size. First a text that is too wide is held by itself, and whatever takes a song
// title's room. Then, while the height runs out, the groups are held one after another, and get
// back what a later group left free. Nothing is searched for, and nothing runs at 100 %.
import { HeldText, excess, share, spills } from "../../room/held-text.ts";
import { cutNextRows, fitCue, overflows, releaseCue, restoreNextRows } from "./fit.ts";
import { fitLargeKeys, releaseKeys } from "./large-keys.ts";

/** Held first to last: song title and artist; the further next rows; labels; the rest; the cue. */
const ORDER = ["--hold-side", "--hold-more", "--hold-label", "--hold-rest", "--hold-main"] as const;
/**
 * The zone name and the cue stop a little above the ordinary size: on the smallest screens they are
 * under their floor's 5 % margin at that size.
 */
const LEAST = 1.05;

const FIRST_ROW = ".coming > .next:first-of-type, .coming > .next:first-of-type .nm";
const CLOCK = ".clock, .cl, .song, .song .when";
/** The texts that can be too wide: the variable that holds each, and what shows that it is. */
const WIDE = [
  ["--wide-link", ".top"],
  ["--wide-time", ".top"],
  ["--wide-name", ".gel, .gel-txt, .gel-name, .gel-tg"],
  ["--wide-count", CLOCK],
  ["--wide-caption", CLOCK],
  ["--wide-song-label", CLOCK],
  ["--wide-when", CLOCK],
  ["--wide-next", FIRST_ROW],
] as const;
/** What takes the room of a song title or artist, in the order it is held for them. */
const BESIDE_TITLE = ["--hold-side", "--wide-count", "--wide-caption", "--wide-song-label", "--wide-when"] as const;

/** The share of each song title and artist that shows. */
const shown = (run: HTMLElement): number[] => [...run.querySelectorAll<HTMLElement>(".song .st, .song .sa")].map(share);

/** Whether everything of the view is on the screen, whole. */
function fits(run: HTMLElement): boolean {
  const cue = run.querySelector<HTMLElement>(".cue");
  if (cue && overflows(cue)) return false;
  const keys = run.querySelector<HTMLElement>(".keys");
  const foot = run.getBoundingClientRect().bottom - parseFloat(getComputedStyle(run).paddingBottom);
  if (keys && keys.getBoundingClientRect().bottom > foot + 1) return false;
  return ![...run.querySelectorAll<HTMLElement>(".top, .gel, .clock, .coming")].some(spills);
}

/** A zone name of two lines that would need a third ends in an ellipsis: it is held for that too. */
function clamped(run: HTMLElement): boolean {
  const name = run.querySelector<HTMLElement>("span.gel-name");
  return !!name && name.scrollHeight > name.clientHeight + parseFloat(getComputedStyle(name).lineHeight) / 2;
}

/** Takes every hold off again. */
export function releaseText(run: HTMLElement): void {
  releaseKeys(run);
  run.classList.remove("large");
  for (const p of ["--text-scale", "--least", "--hold-keys", "--hold-hint", ...ORDER, ...WIDE.map(([v]) => v)]) run.style.removeProperty(p);
}

/** Holds the words above the keys, the text being drawn at `scale` times the ordinary size. */
function fitWords(run: HTMLElement, scale: number): void {
  const held = new HeldText(run, scale);

  // What shows of a song title at the ordinary size: no larger text takes any of it away.
  for (const name of [...ORDER, ...WIDE.map(([v]) => v)]) run.style.setProperty(name, String(1 / scale));
  const ordinary = shown(run);
  for (const name of [...ORDER, ...WIDE.map(([v]) => v)]) run.style.removeProperty(name);
  const titleShort = (): number => shown(run).reduce((sum, s, i) => sum + (s < ordinary[i] - 0.005 ? ordinary[i] - s : 0), 0);
  // A name in an ellipsis counts as one too many, however wide it is.
  const tooWide = (name: string, what: string): number => excess(run, what) + (name === "--wide-name" && clamped(run) ? 1 : 0);

  for (const [name, what] of WIDE) held.holdFor(name, () => tooWide(name, what));
  for (const name of BESIDE_TITLE) held.holdFor(name, titleShort);

  for (const group of ORDER) {
    held.hold(group, () => !fits(run));
    // The further next rows go before anything of a later group is held.
    if (group === "--hold-more") cutNextRows(run, () => !fits(run));
  }
  // A group held in steps can leave room: back to the groups held before it, the last one first,
  // and none further than the one after it.
  const good = (): boolean => fits(run) && !titleShort() && !WIDE.some(([name, what]) => tooWide(name, what));
  let most = scale;
  // While a next row is out, nothing held before it is raised over the ordinary size.
  const rowOut = (): boolean => !!run.querySelector(".next.cut");
  for (const group of [...ORDER].reverse()) {
    if (group === "--hold-side" && rowOut()) most = 1;
    held.raise(group, most, good);
    most = held.level(group);
  }
  restoreNextRows(run, () => fits(run));
  // And to a text held by itself, where the holds since have made room for it.
  for (const [name] of WIDE) held.raise(name, scale, good);
  // The title is not raised over the further next rows, which give way after it.
  held.raise("--hold-side", rowOut() ? 1 : held.level("--hold-more"), good);
}

/** Fits the class view with its text drawn at `scale` times the ordinary size. */
export function fitLargeText(run: HTMLElement, scale: number): void {
  releaseText(run);
  releaseCue(run);
  run.classList.add("large");
  run.style.setProperty("--text-scale", String(scale));
  run.style.setProperty("--least", String(Math.min(1, LEAST / scale)));
  // A word that is too wide shows as overflow while the view is fitted, instead of breaking.
  run.classList.add("whole");
  // The time to the song counts down and its digits have no cells: it is fitted with the widest.
  const when = run.querySelector<HTMLElement>(".song .when");
  const words = when?.textContent ?? "";
  if (when) when.textContent = words.replace(/\d/g, "5");
  fitLargeKeys(run, scale);
  fitWords(run, scale);
  if (when) when.textContent = words;
  run.classList.remove("whole");
  // Only what does not fit at the ordinary size either is left: the steps of that size.
  const cue = run.querySelector<HTMLElement>(".cue");
  if (cue && overflows(cue)) {
    run.style.removeProperty("--least");
    if (overflows(cue)) fitCue(run);
  }
}
