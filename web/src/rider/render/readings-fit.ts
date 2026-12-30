// How the readings and a sensor plate fit the class view (docs/design/rider.md, "Fitting text"): where a
// gauge stands sideways, the room a plate keeps, and the steps in which the view gives way at the
// ordinary text size. Larger text takes the same steps in an order of its own (large-text.ts).
import { planOver } from "./letters.ts";
import { ROW_STEPS, dropNextRows, droppedNextRows } from "./next-rows.ts";

/** The least length of a gauge sideways, and the least room under a plate, in CSS px: 8, as far as half a pixel can say. */
const GAUGE_LEAST = 80;
export const PLATE_AIR = 7.5;

/** One step in which the view gives way: a class of the view, which sensors.css draws. */
const part = (name: string) => (run: HTMLElement, on: boolean): void => void run.classList.toggle(name, on);
/** A lost measure without its gauge: upright its dash stands on the line of its plan. */
export const dropLostGauges = part("no-lost");
/** Upright, a reading without a plan on the line of its label. */
export const joinCadence = part("solo-beside");
export const dropDetail = part("no-detail");
/** The line under the readings: what a sensor does not give, or where to add a number. */
export const dropHint = part("no-hint");
const planUnitOff = part("no-plan-unit");
export const dropGauges = (run: HTMLElement, on: boolean): void => {
  run.classList.toggle("no-gauges", on);
  planUnitOff(run, false);
};
/** Upright a reading without its gauge stands beside its plan: where that reaches it, its unit is said once, after the reading. */
const readingsBeside = (run: HTMLElement): void => {
  dropGauges(run, true);
  if (!sideways()) withWidestReadings(run, () => planUnitOff(run, planOver(run, ".m:not(.lost):has(> .gauge)") > 0));
};
const gaugesUnder = part("gauges-under");

const sideways = (): boolean => matchMedia("(orientation: landscape)").matches;
export const plateOf = (run: HTMLElement): HTMLElement | null => run.querySelector<HTMLElement>(".effort.sens > .splate");
export const plateUpright = (run: HTMLElement): boolean => plateOf(run) !== null && !sideways();
/** Upright the cadence goes beside its label for a plate, and for a hint. */
export const cadenceGivesWay = (run: HTMLElement): boolean => !sideways() && run.querySelector(".effort.sens > :is(.splate, .hint)") !== null;

/** Whether a plate keeps its room to what is under it: the next rows, sideways the keys. */
export function plateHasRoom(run: HTMLElement): boolean {
  const plate = plateOf(run);
  const under = run.querySelector(sideways() ? ".keys" : ".coming");
  return !plate || !under || under.getBoundingClientRect().top - plate.getBoundingClientRect().bottom >= PLATE_AIR;
}

/**
 * Sideways a gauge stands beside its plan, in the third column, while that is long enough. Otherwise
 * all of them stand on a line of their own, and with a plate a lost measure has none. Neither changes
 * a column, so the view can be read as it is.
 */
export function placeGauges(run: HTMLElement): void {
  const effort = run.querySelector<HTMLElement>(".effort.sens");
  if (!effort || !sideways()) return gaugesUnder(run, false);
  const short = effort.querySelector(".gauge:not(.none)") !== null && !(parseFloat(getComputedStyle(effort).gridTemplateColumns.split(" ")[2]) >= GAUGE_LEAST);
  gaugesUnder(run, short);
  dropLostGauges(run, short && plateOf(run) !== null);
}

/** What is left out of the view: the plate's detail line, how many steps of the next rows, and the gauges. */
export const leftOut = (run: HTMLElement): readonly [detail: number, rows: number, gauges: number] => [Number(run.classList.contains("no-detail")), droppedNextRows(run), Number(run.classList.contains("no-gauges"))];

/** Every step back: the view as it is drawn. */
export function releaseReadings(run: HTMLElement): void {
  for (const step of [dropLostGauges, joinCadence, dropDetail, dropHint, dropGauges, gaugesUnder]) step(run, false);
  dropNextRows(run, 0);
}

/** `run.fit()` with every digit of a reading the widest: a reading changes each second and its digits have no cells. */
export function withWidestReadings(run: HTMLElement, fit: () => void): void {
  const readings = [...run.querySelectorAll<HTMLElement>(".rd .n")].map((n) => [n, n.textContent ?? ""] as const);
  for (const [n, text] of readings) n.textContent = text.replace(/\d/g, "0");
  fit();
  for (const [n, text] of readings) n.textContent = text;
}

/** The views whose gauges were under their measures at the last fit at the ordinary size. */
const under = new WeakSet<HTMLElement>();

/** Fits the view at the ordinary text size: one step after another, while it does not fit. */
export function fitReadings(run: HTMLElement): void {
  const effort = run.querySelector<HTMLElement>(".effort.sens");
  if (!effort) return;
  const plate = plateOf(run) !== null;
  placeGauges(run);
  // Once they are under their measures the gauges stay there until the widest digits leave them room: a
  // reading changes each second, and its digits' width does not move them to and fro.
  if (under.has(run) && !run.classList.contains("gauges-under")) withWidestReadings(run, () => placeGauges(run));
  if (run.classList.contains("gauges-under")) under.add(run);
  else under.delete(run);
  // The effort sits in a track that may shrink to nothing, so its readings can spill over the next
  // rows without the page growing: either overflow makes the view give way. A plate has its own room.
  const short = (): boolean => run.scrollHeight > run.clientHeight || (plate ? !plateHasRoom(run) : effort.scrollHeight > effort.clientHeight);
  const rows = Array.from({ length: ROW_STEPS }, (_, i) => (): void => dropNextRows(run, i + 1));
  const [lost, cadence, detail, line] = [dropLostGauges, joinCadence, dropDetail, dropHint].map((step) => (): void => step(run, true));
  const gauges = (): void => readingsBeside(run);
  // Where it alone says which sensor is lost, the detail line is the last to go (sensors.ts).
  const last = effort.querySelector(".dt.last") !== null;
  const hint = !plate && effort.querySelector(".hint") !== null;
  // A line that is advice goes before the further next rows; one about a silent sensor after them.
  const advice = hint && effort.querySelector(".hint.advice") !== null;
  const lines = advice ? [line, ...rows] : [...rows, line];
  // With no line the cadence takes its label's line only where the rows gave too little.
  let steps = hint ? [cadence, ...lines] : sideways() ? rows : [...rows, cadence];
  if (plate && !sideways()) steps = [lost, cadence, ...rows, ...(last ? [gauges, detail] : [detail, gauges])];
  // Sideways a plate moves the next rows under the countdown (sensors.css): hiding them frees nothing
  // for the effort, and neither does a gauge beside its plan.
  else if (sideways()) steps = [...(plate ? (last ? [] : [detail]) : hint ? lines : rows), ...(run.classList.contains("gauges-under") ? [gauges] : []), ...(last ? [detail] : [])];
  for (const step of steps) {
    if (!short()) break;
    step();
  }
  // Upright with a plate, where a line went, and where the cadence gave way last, what went first has its
  // place back where a later step left it room, the last of them first.
  const unhinted = run.classList.contains("no-hint");
  const joined = !hint && run.classList.contains("solo-beside");
  if (!unhinted && !joined && (!plate || sideways())) return;
  const back = (step: (on: boolean) => void): boolean => {
    step(false);
    if (short()) step(true);
    return !short();
  };
  if (run.classList.contains("no-detail") && run.classList.contains("no-gauges") && !last) back((on) => dropDetail(run, on));
  while (droppedNextRows(run) > 0 && !short()) {
    const n = droppedNextRows(run);
    back((on) => dropNextRows(run, on ? n : n - 1));
    if (droppedNextRows(run) === n) break;
  }
  // Advice went before the rows: it has its place back where they left it room.
  if (advice && unhinted) back((on) => dropHint(run, on));
}
