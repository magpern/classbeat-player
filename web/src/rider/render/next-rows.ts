// The steps in which the next rows give way: three rows, then two, then one (docs/design/sensors.md,
// "Fitting"). One class for each way the phone is held (sensors.css).
const STEPS = [["fit-L2", "fit-P2"], ["fit-L1", "fit-P1"]] as const;

/** How many of the two steps can be taken; 0: all rows. */
export const ROW_STEPS = STEPS.length;

/** Takes the first `step` steps, and no other. */
export function dropNextRows(run: HTMLElement, step: number): void {
  const coming = run.querySelector(".coming");
  if (coming) STEPS.forEach((s, i) => (i < step ? coming.classList.add(...s) : coming.classList.remove(...s)));
}

/** How many steps are taken. */
export const droppedNextRows = (run: HTMLElement): number => STEPS.filter(([name]) => run.querySelector(".coming")?.classList.contains(name)).length;
