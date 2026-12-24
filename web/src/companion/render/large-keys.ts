// The keys with the phone's text above its ordinary size (issue #1340; companion.md, "Large text").
// No word above the keys moves a key: a key's words grow only as far as the box it has at the
// ordinary size holds them. The notice in the keys' place is held the same way. With the resync
// notice on an upright phone the keys sit lower than at 100 %, as its detail line is gone.
import { fitKey, fitKeys } from "./key-words.ts";
import { STEPS } from "./large-steps.ts";

const places = (run: HTMLElement): string =>
  [...run.querySelectorAll(".keys, .key, .notice")]
    .map((e) => e.getBoundingClientRect())
    .map((r) => [r.left, r.top, r.width, r.height].map(Math.round).join(" "))
    .join(", ");

/** How much of `part` is wider than its room: a word of the notice that would break. */
const excess = (part: HTMLElement): number => [part, ...part.querySelectorAll<HTMLElement>("*")].filter((e) => e.scrollWidth > e.clientWidth + 1).reduce((sum, e) => sum + e.scrollWidth - e.clientWidth, 0);

/** "Back 5 s" and "Forward 5 s" are read as a pair: the larger word takes the smaller one's size. */
function pair(run: HTMLElement): void {
  const words = [...run.querySelectorAll<HTMLElement>("[data-action=nudge] .kl")];
  const sizes = words.map((w) => parseFloat(getComputedStyle(w).fontSize));
  const least = Math.min(...sizes);
  words.forEach((w, i) => {
    if (sizes[i] <= least) return;
    const by = parseFloat(w.style.getPropertyValue("--word-fit") || "1");
    w.style.setProperty("--word-fit", String((by * least) / sizes[i]));
  });
}

/** What can take a step of its own in the keys' place. */
const PARTS = ".keys .notice, .keys .key, .keys .msg";

/**
 * The space between a number and its unit in the notice's heading: at large text one that does not
 * break. Written only when it changes.
 */
function unitSpace(run: HTMLElement, space: " " | "\u00a0"): void {
  const head = run.querySelector<HTMLElement>(".notice .h");
  const text = head?.textContent?.replace(/(\d)[ \u00a0]s\b/g, `$1${space}s`);
  if (head && text !== undefined && text !== head.textContent) head.textContent = text;
}

/** Takes the parts' own holds off again. */
export function releaseKeys(run: HTMLElement): void {
  unitSpace(run, " ");
  for (const part of run.querySelectorAll<HTMLElement>(PARTS)) for (const p of ["--hold-keys", "--hold-hint"]) part.style.removeProperty(p);
}

/**
 * Each key, the notice and the line in the keys' place take the largest step at which no key moves
 * or changes its size; the ordinary size keeps them.
 */
export function fitLargeKeys(run: HTMLElement, scale: number): void {
  releaseKeys(run);
  unitSpace(run, "\u00a0");
  run.style.setProperty("--hold-keys", String(1 / scale));
  run.style.setProperty("--hold-hint", String(1 / scale));
  fitKeys(run);
  const ordinary = places(run);
  // The notice before its own key, which takes a step of its own.
  for (const part of run.querySelectorAll<HTMLElement>(PARTS)) {
    const before = excess(part);
    const kept = (word: number, hint: number): boolean => {
      part.style.setProperty("--hold-keys", String(word / scale));
      part.style.setProperty("--hold-hint", String(hint / scale));
      // Only this part's words changed: the other keys keep their fit, so it takes fewer layouts.
      if (part.matches(".key")) fitKey(part);
      else fitKeys(part);
      return places(run) === ordinary && excess(part) <= before;
    };
    for (const step of [scale, ...STEPS.filter((s) => s < scale)]) {
      // A hint is a label: it is held before its key's word.
      if (kept(step, step) || kept(step, 1)) break;
    }
  }
  pair(run);
}
