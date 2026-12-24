// The class view with the phone's text above its ordinary size (issue #1363; docs/design/rider.md,
// "Large text"). The keys have the box they always have (rider.css), and their words grow as far as it
// holds them. The rest is drawn at the phone's size while the view holds it. A text that is too wide is
// held by itself (large-width.ts). While the height runs out, the groups of ORDER give way one after
// another, and get back what a later one left free. Nothing runs at 100 %.
import { HeldText, STEPS, spills, wider } from "../../room/held-text.ts";
import { NUMBERS, WidthFit } from "./large-width.ts";
import { ROW_STEPS, dropNextRows } from "./next-rows.ts";

/** Texts that give way together: held in steps by a property of the view, then left out, if they can be. */
interface Group {
  readonly hold?: string;
  /** In how many steps the group is left out after that. */
  readonly goes?: number;
  readonly go?: (run: HTMLElement, step: number) => void;
}

const without = (name: string) => (run: HTMLElement, step: number): void => void run.classList.toggle(name, step > 0);
const rows = (run: HTMLElement, step: number): void => {
  const coming = run.querySelector(".coming");
  if (coming) dropNextRows(coming, step);
};
const GAUGES = without("no-gauges");
/** What gives way when the height runs out, the first first. */
const ORDER: readonly Group[] = [
  { hold: "--hold-line", goes: 1, go: without("no-hint") },
  { hold: "--hold-detail", goes: 1, go: without("no-detail") },
  { hold: "--hold-more", goes: ROW_STEPS, go: rows },
  { goes: 1, go: GAUGES },
  { hold: "--hold-label" },
  { hold: "--hold-rest" },
  { hold: "--hold-effort" },
];
const EFFORT = ORDER.findIndex((g) => g.hold === "--hold-effort");
const ROWS = ORDER.findIndex((g) => g.go === rows);
const HOLDS = ORDER.flatMap((g) => g.hold ?? []);
const EFFORT_PARTS = ".effort .lbl, .effort .ev, .effort .rd, .effort .hint, .effort .splate";

/** Whether everything of the view is on the screen, whole. */
function fits(run: HTMLElement): boolean {
  const effort = run.querySelector<HTMLElement>(".effort");
  const keys = run.querySelector<HTMLElement>(".keys");
  // The keys' foot is the view's own: below it the parts over them are too high together.
  if (keys && keys.getBoundingClientRect().bottom > run.getBoundingClientRect().bottom - parseFloat(getComputedStyle(run).paddingBottom) + 0.5) return false;
  if (run.scrollHeight > run.clientHeight || (effort && effort.scrollHeight > effort.clientHeight)) return false;
  return ![...run.querySelectorAll<HTMLElement>(":scope > :not(.keys, [aria-hidden])")].some(spills);
}

/** Both keys' words are drawn in one size: the largest step their boxes hold, whatever the words are. */
function fitKeys(run: HTMLElement, scale: number): void {
  const words = [...run.querySelectorAll<HTMLElement>(".keys .kl")];
  const held = (): boolean =>
    words.every((w) => {
      const key = w.closest<HTMLElement>(".key")!;
      return !wider(key) && !wider(w) && w.offsetHeight + KEY_AIR <= key.clientHeight;
    });
  for (const step of [scale, ...STEPS.filter((s) => s < scale)]) {
    run.style.setProperty("--hold-keys", String(step / scale));
    if (held()) return;
  }
}
/** The least space over and under a key's word together, in CSS px. */
const KEY_AIR = 8;

/** Takes every hold off again, and brings back what was left out. */
export function releaseLargeText(run: HTMLElement): void {
  run.classList.remove("large");
  for (const g of ORDER) g.go?.(run, 0);
  for (const p of ["--text-scale", "--hold-keys", "--gauge-least", ...HOLDS, ...WidthFit.PROPERTIES]) run.style.removeProperty(p);
}

function fitWords(run: HTMLElement, scale: number): void {
  const held = new HeldText(run, scale);
  for (const p of [...HOLDS, ...WidthFit.PROPERTIES]) held.set(p, 1);
  const width = new WidthFit(run, held, scale);

  const level = ORDER.map(() => scale);
  const gone = ORDER.map(() => 0);
  const effortBottom = (): number => Math.max(0, ...[...run.querySelectorAll<HTMLElement>(EFFORT_PARTS)].map((e) => e.getBoundingClientRect().bottom));
  const draw = (): void => {
    ORDER.forEach((g, i) => {
      if (g.hold) held.set(g.hold, level[i]);
      g.go?.(run, g.go === GAUGES ? 0 : gone[i]);
    });
    const key = `${gone[ROWS]} rows less`;
    width.fit(key);
    if (gone[ORDER.findIndex((g) => g.go === GAUGES)] === 0 || !run.querySelector(".gauge")) return;
    // Without its gauge a reading stands beside its plan. Only where that saves height and the
    // numbers need not be smaller for it; the labels and the units can be.
    const size = (): number => Math.min(held.level(NUMBERS), level[EFFORT]);
    const [bottom, numbers] = [effortBottom(), size()];
    GAUGES(run, 1);
    if (width.fit(`${key} no gauges`) && size() >= numbers && effortBottom() < bottom - 1) return;
    GAUGES(run, 0);
    width.fit(key);
  };

  const steps = STEPS.filter((s) => s < scale);
  /** One change after another, in the order in which the groups give way. */
  const changes = ORDER.flatMap((g, i) => [...(g.hold ? steps.map((s) => [level, i, s] as const) : []), ...Array.from({ length: g.goes ?? 0 }, (_, s) => [gone, i, s + 1] as const)]);
  /** Draws the view with the first `count` changes, and says whether it fits. */
  const drawWith = (count: number): boolean => {
    level.fill(scale);
    gone.fill(0);
    for (const [list, i, value] of changes.slice(0, count)) list[i] = value;
    draw();
    return fits(run);
  };
  // The fewest changes the view fits with, by halves: each drawing costs a layout.
  if (drawWith(0)) return;
  let [few, enough] = [0, changes.length];
  while (enough - few > 1) {
    const half = (few + enough) >> 1;
    if (drawWith(half)) enough = half;
    else few = half;
  }
  drawWith(enough);

  /** Draws `list` with `value` at `i` where there is room for it, else as it was. */
  const back = (list: number[], i: number, value: number): boolean => {
    const was = list[i];
    list[i] = value;
    draw();
    if (fits(run)) return true;
    list[i] = was;
    draw();
    return false;
  };
  // A group held in steps can leave room: back to the groups before it, the last one first, and none
  // further than the one after it. While something is left out, nothing before it is larger than ordinary.
  let most = scale;
  for (const i of [...ORDER.keys()].reverse()) {
    while (gone[i] > 0 && back(gone, i, gone[i] - 1));
    if (gone[i] > 0) most = 1;
    if (!ORDER[i].hold) continue;
    [scale, ...steps].filter((s) => s > level[i] && s <= most).some((s) => back(level, i, s));
    most = Math.min(most, level[i]);
  }
}

/** Fits the class view with its text drawn at `scale` times the ordinary size. */
export function fitLargeText(run: HTMLElement, scale: number): void {
  releaseLargeText(run);
  // `whole`: a word that is too wide shows as overflow while the view is fitted, instead of breaking.
  run.classList.add("large", "whole");
  run.style.setProperty("--text-scale", String(scale));
  // A reading changes each second and its digits have no cells: it is fitted with the widest.
  const readings = [...run.querySelectorAll<HTMLElement>(".rd .n")].map((n) => [n, n.textContent ?? ""] as const);
  for (const [n, text] of readings) n.textContent = text.replace(/\d/g, "0");
  fitKeys(run, scale);
  fitWords(run, scale);
  for (const [n, text] of readings) n.textContent = text;
  run.classList.remove("whole");
}
