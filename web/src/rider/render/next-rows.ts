// The steps in which the next rows give way: three rows, then two, then one (docs/design/sensors.md,
// "Fitting"). One class for each way the phone is held (sensors.css).
const STEPS = [["fit-L2", "fit-P2"], ["fit-L1", "fit-P1"]] as const;

/** How many of the two steps can be taken; 0: all rows. */
export const ROW_STEPS = STEPS.length;

/** Takes the first `step` steps, and no other. */
export function dropNextRows(coming: Element, step: number): void {
  STEPS.forEach((s, i) => (i < step ? coming.classList.add(...s) : coming.classList.remove(...s)));
}

/** Drops the next rows at the ordinary text size, as many as the readings need the height of (docs/design/sensors.md, "Fitting"). */
export function fitNextRows(run: HTMLElement): void {
  const coming = run.querySelector<HTMLElement>(".coming");
  const effort = run.querySelector<HTMLElement>(".effort.sens");
  if (!coming || !effort) return;
  // A plate in landscape moves the next rows under the countdown (sensors.css): hiding them frees nothing for the effort.
  if (effort.querySelector(".splate") && matchMedia("(orientation: landscape)").matches) return;
  // The effort sits in a track that may shrink to nothing, so its readings can spill over the next
  // rows without the page growing: either overflow makes the next rows give way.
  const over = (): boolean => run.scrollHeight > run.clientHeight || effort.scrollHeight > effort.clientHeight;
  for (let step = 1; step <= ROW_STEPS && over(); step += 1) dropNextRows(coming, step);
}
