// The fitting steps of companion.md ("Fitting text"): when the cue does not fit its box, the page
// takes these steps in order until it does. It never sets the cue smaller than `--c-text-min`.
// 1. Next rows: three, then two, then one.
// 2. tight: the artist line goes (on its side the view has none).
// 3. small: the cue takes the type of a cue over 60 characters, `--c-text-min`.
// 4. tighter: the last next row goes.
// A cue that still does not fit shows whole lines only and ends in an ellipsis. All of it stays in
// the page for a screen reader.
// The keys and the notice in their place never change for a cue: a key would move under a thumb.

/** Steps 2 to 4, in their order: each a class of the view, and each kept when the next is taken. */
const STEPS = ["tight", "small", "tighter"] as const;

export const overflows = (cue: HTMLElement): boolean => cue.scrollHeight > cue.clientHeight + 1 || cue.scrollWidth > cue.clientWidth + 1;

/** Step 1: drops the last next row while more than one is left and `short` says room is needed. */
export function cutNextRows(run: HTMLElement, short: () => boolean): void {
  const rows = [...run.querySelectorAll<HTMLElement>(".coming > .next")];
  for (let n = rows.length - 1; n > 0 && short(); n -= 1) {
    const r = rows[n];
    r.classList.add("cut");
    (r.previousElementSibling as HTMLElement | null)?.classList.add("cut");
  }
}

/** Brings dropped rows back, the first one first, while `fits` says that there is room. */
export function restoreNextRows(run: HTMLElement, fits: () => boolean): void {
  for (const r of run.querySelectorAll<HTMLElement>(".coming > .next.cut")) {
    const both = [r, r.previousElementSibling as HTMLElement];
    for (const e of both) e.classList.remove("cut");
    if (fits()) continue;
    for (const e of both) e.classList.add("cut");
    return;
  }
}

/** Takes the steps back, and the clamp of a cue that did not fit. */
export function releaseCue(run: HTMLElement): void {
  run.classList.remove(...STEPS);
  for (const e of run.querySelectorAll(".cut")) e.classList.remove("cut");
  const cue = run.querySelector<HTMLElement>(".cue");
  cue?.classList.remove("clamped");
  for (const p of ["-webkit-line-clamp", "height"]) cue?.style.removeProperty(p);
}

/** Whole lines only: as many as the cue's box holds, the last one ending in an ellipsis. */
function clamp(cue: HTMLElement): void {
  const line = parseFloat(getComputedStyle(cue).lineHeight);
  const lines = Math.max(1, Math.floor(cue.clientHeight / line));
  cue.classList.add("clamped");
  cue.style.setProperty("-webkit-line-clamp", String(lines));
  cue.style.setProperty("height", `${lines * line}px`);
}

export function fitCue(run: HTMLElement): void {
  releaseCue(run);
  const cue = run.querySelector<HTMLElement>(".cue");
  if (!cue || !cue.textContent) return;
  cutNextRows(run, () => overflows(cue));
  for (const step of STEPS) {
    if (!overflows(cue)) return;
    run.classList.add(step);
  }
  if (overflows(cue)) clamp(cue);
}
