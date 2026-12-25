// The class view with the phone's text above its ordinary size (issue #1363; docs/design/rider.md,
// "Large text"). The keys have the box they always have (rider.css), and their words grow as far as it
// holds them. The rest is drawn at the phone's size while the view holds it. A text that is too wide is
// held by itself (large-width.ts). While the height runs out, the groups of ORDER give way one after
// another, and get back what a later one left free. Nothing runs at 100 %.
import { HeldText, STEPS, spills, wider } from "../../room/held-text.ts";
import { COUNT, NUMBERS, WidthFit } from "./large-width.ts";
import { ROW_STEPS, dropNextRows, fitNextRows } from "./next-rows.ts";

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
/** What gives way when the height runs out, the first first. */
const ORDER: readonly Group[] = [
  { hold: "--hold-line", goes: 1, go: without("no-hint") },
  { hold: "--hold-detail", goes: 1, go: without("no-detail") },
  { hold: "--hold-more", goes: ROW_STEPS, go: rows },
  { goes: 1, go: without("no-gauges") },
  { hold: "--hold-label" },
  { hold: "--hold-rest" },
  { hold: "--hold-effort" },
];
const ROWS = ORDER.findIndex((g) => g.go === rows);
const REST = ORDER.findIndex((g) => g.hold === "--hold-rest");
const GAUGES = ROWS + 1;
const HOLDS = ORDER.flatMap((g) => g.hold ?? []);
const EFFORT_PARTS = ".effort .lbl, .effort .ev, .effort .rd, .effort .hint, .effort .splate";

/** By how much the effort is higher than its place. */
const tooHigh = (run: HTMLElement): number => {
  const effort = run.querySelector<HTMLElement>(".effort");
  return effort ? effort.scrollHeight - effort.clientHeight : 0;
};

/** Whether everything of the view is on the screen, whole. `over`: how far the effort may reach out of its place. */
function fits(run: HTMLElement, over: number): boolean {
  const keys = run.querySelector<HTMLElement>(".keys");
  // The keys' foot is the view's own: below it the parts over them are too high together.
  if (keys && keys.getBoundingClientRect().bottom > run.getBoundingClientRect().bottom - parseFloat(getComputedStyle(run).paddingBottom) + 0.5) return false;
  if (run.scrollHeight > run.clientHeight || tooHigh(run) > over) return false;
  return ![...run.querySelectorAll<HTMLElement>(":scope > :not(.keys, [aria-hidden])")].some((p) => spills(p, p.matches(".effort") ? Math.max(1, over) : 1));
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

/** The size each text is drawn at now, but for the keys' words. */
const sizes = (run: HTMLElement): Map<Element, number> => new Map([...run.querySelectorAll("[data-tier]:not(.kl)")].filter((e) => e.getClientRects().length > 0).map((e) => [e, parseFloat(getComputedStyle(e).fontSize)]));

function fitWords(run: HTMLElement, scale: number): void {
  const held = new HeldText(run, scale);
  for (const p of [...HOLDS, ...WidthFit.PROPERTIES]) held.set(p, 1);
  const width = new WidthFit(run, held);
  const ordinary = sizes(run);
  // At the ordinary size the effort can reach a little into the gap under it, with one next row left.
  // It may at a larger size too, or the ordinary view would be too high for itself.
  rows(run, ROW_STEPS);
  const [ordinaryOver, gap] = [tooHigh(run), parseFloat(getComputedStyle(run).rowGap)];
  const over = ordinaryOver <= gap / 2 && !run.querySelector(".splate") ? Math.max(0, ordinaryOver) : 0;

  const level = ORDER.map(() => scale);
  const gone = ORDER.map(() => 0);
  const effortBottom = (): number => Math.max(0, ...[...run.querySelectorAll<HTMLElement>(EFFORT_PARTS)].map((e) => e.getBoundingClientRect().bottom));
  const draw = (): void => {
    ORDER.forEach((g, i) => {
      if (g.hold) held.set(g.hold, level[i]);
      g.go?.(run, i === GAUGES ? 0 : gone[i]);
    });
    const out = { rows: gone[ROWS], gauges: false };
    width.fit(out);
    if (gone[GAUGES] === 0 || !run.querySelector(".gauge")) return;
    // Without its gauge a reading stands beside its plan. Only where that saves height and the
    // numbers need not be smaller for it; the labels and the units can be.
    const [bottom, numbers] = [effortBottom(), held.level(NUMBERS)];
    ORDER[GAUGES].go!(run, 1);
    if (width.fit({ ...out, gauges: true }) && held.level(NUMBERS) >= numbers && effortBottom() < bottom - 1) return;
    ORDER[GAUGES].go!(run, 0);
    width.fit(out);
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
    return fits(run, over);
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
  /** Whether the view on the screen is the one that `level` and `gone` say. */
  let drawn = true;

  /** Keeps `value` at `i` of `list` where there is room for it. */
  const back = (list: number[], i: number, value: number): boolean => {
    const was = list[i];
    list[i] = value;
    draw();
    drawn = fits(run, over);
    if (!drawn) list[i] = was;
    return drawn;
  };
  /** The same for the countdown's group with the countdown as it is: it is the tallest, and has room for less than the others. */
  const backButCount = (value: number): boolean => {
    if (!drawn) draw();
    width.mostCount = held.level(COUNT);
    if (back(level, REST, value)) return true;
    width.mostCount = Infinity;
    return false;
  };
  /** Back to the groups before one that was held in steps and left room, the last one first, and none further than the one after it. */
  const giveBack = (): void => {
    let most = scale;
    for (const i of [...ORDER.keys()].reverse()) {
      while (gone[i] > 0 && back(gone, i, gone[i] - 1));
      // While something is left out, nothing before it is larger than ordinary.
      if (gone[i] > 0) most = 1;
      if (!ORDER[i].hold) continue;
      const larger = (): number[] => [scale, ...steps].filter((s) => s > level[i] && s <= most);
      larger().some((s) => back(level, i, s));
      if (i === REST) larger().some(backButCount);
      most = Math.min(most, level[i], i === REST ? width.mostCount : most);
    }
    if (!drawn) draw();
  };
  giveBack();
  // Nothing is given up for nothing: with no text larger for it, the view is the one at the ordinary size.
  if (gone.some((n) => n > 0) && ![...sizes(run)].some(([e, size]) => size > (ordinary.get(e) ?? size) * 1.02)) {
    const was = [[...level], [...gone]] as const;
    level.fill(1);
    gone.fill(0);
    draw();
    fitNextRows(run);
    // Where that view is not whole itself, the one that is stays.
    if (!fits(run, ordinaryOver < gap ? Math.max(0, ordinaryOver) : 0)) {
      was.forEach((list, k) => list.forEach((n, i) => ([level, gone][k][i] = n)));
      draw();
    }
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
