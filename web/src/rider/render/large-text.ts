// The class view with the phone's text above its ordinary size (issue #1363; docs/design/rider.md,
// "Large text"). The keys have the box they always have (rider.css), and their words grow as far as it
// holds them. The rest is drawn at the phone's size while the view holds it. A text that is too wide is
// held by itself (large-width.ts). While the height runs out, the groups of ORDER give way one after
// another, and get back what a later one left free. Nothing runs at 100 %.
import { HeldText, STEPS, spills, wider } from "../../room/held-text.ts";
import { COUNT, NUMBERS, WidthFit } from "./large-width.ts";
import { ROW_STEPS, dropNextRows } from "./next-rows.ts";
import { PLATE_AIR, cadenceGivesWay, dropDetail, dropGauges, dropHint, dropLostGauges, fitReadings, joinCadence, leftOut, placeGauges, plateHasRoom, plateOf, plateUpright, releaseReadings, withWidestReadings } from "./readings-fit.ts";

/** Texts that give way together: held in steps by a property of the view, then left out, if they can be. */
interface Group {
  readonly hold?: string;
  /** The same for those of them in the effort block. */
  readonly block?: string;
  /** In how many steps the group is left out after that. */
  readonly goes?: number;
  readonly go?: (run: HTMLElement, step: number) => void;
  /** What a view must have for the group: without it nothing is tried. */
  readonly needs?: string;
}

/** What gives way when the height runs out, the first first. The first two lose nothing, and are for upright: a plate, and the second for a hint too. */
const ORDER: readonly Group[] = [
  { goes: 1, go: (run, step) => dropLostGauges(run, step > 0 && plateUpright(run)), needs: ".sens:has(.splate) .m.lost > .gauge" },
  { goes: 1, go: (run, step) => joinCadence(run, step > 0 && cadenceGivesWay(run)), needs: ".sens:has(> .splate, > .hint) .rd.solo" },
  { block: "--hold-line", goes: 1, go: (run, step) => dropHint(run, step > 0), needs: ".hint" },
  { block: "--hold-detail", needs: ".dt" },
  { goes: 1, go: (run, step) => dropDetail(run, step > 0), needs: ".dt:not(.last)" },
  { hold: "--hold-more", goes: ROW_STEPS, go: dropNextRows, needs: ".next ~ .next" },
  { goes: 1, go: (run, step) => dropGauges(run, step > 0), needs: ".gauge:not(.none)" },
  { hold: "--hold-label", block: "--hold-block-label" },
  { hold: "--hold-rest", block: "--hold-head" },
  { block: "--hold-effort" },
  // The one place that says which sensor is lost (sensors.ts).
  { goes: 1, go: (run, step) => step > 0 && dropDetail(run, true), needs: ".dt.last" },
];
/** How many of them, from the first, lose nothing. */
const FREE = 2;
const ROWS = ORDER.findIndex((g) => g.go === dropNextRows);
const REST = ORDER.findIndex((g) => g.hold === "--hold-rest");
const [HINT, DETAIL, GAUGES, LABELS] = [ROWS - 3, ROWS - 1, ROWS + 1, ROWS + 2];
const LAST = ORDER.length - 1;
const HOLDS = ORDER.flatMap((g) => [g.hold ?? [], g.block ?? []].flat());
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
  if (run.scrollHeight > run.clientHeight || tooHigh(run) > over || !plateHasRoom(run)) return false;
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
  releaseReadings(run);
  run.classList.remove("name-breaks");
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
  dropNextRows(run, ROW_STEPS);
  const [ordinaryOver, gap] = [tooHigh(run), parseFloat(getComputedStyle(run).rowGap)];
  // A plate can too, as far as it keeps its own room.
  const plate = plateOf(run) !== null;
  const over = plate ? Math.max(0, gap - PLATE_AIR) : ordinaryOver <= gap / 2 ? Math.max(0, ordinaryOver) : 0;

  // The steps of the groups: in the effort block, and in the rest of the view.
  const level = ORDER.map(() => scale);
  const block = ORDER.map(() => scale);
  // Sideways the effort block is in another column than the zone and the countdown: what one has no room
  // for is no reason to hold the other.
  const lying = matchMedia("(orientation: landscape)").matches;
  const columns = lying ? [[level], [block]] : [[level, block]];
  const gone = ORDER.map(() => 0);
  const effortBottom = (): number => Math.max(0, ...[...run.querySelectorAll<HTMLElement>(EFFORT_PARTS)].map((e) => e.getBoundingClientRect().bottom));
  /** The gauges are out of the view that fits: what has its size back from there on is no reason to have them again. */
  let bare = false;
  const draw = (): void => {
    ORDER.forEach((g, i) => {
      if (g.hold) held.set(g.hold, level[i]);
      if (g.block) held.set(g.block, block[i]);
      g.go?.(run, i === GAUGES ? 0 : gone[i]);
    });
    const out = { rows: gone[ROWS], readings: gone[0] + 2 * gone[1] };
    /** Draws it without its gauges: a reading stands beside its plan. False: something is too wide there. */
    const without = (): boolean => {
      ORDER[GAUGES].go!(run, 1);
      return width.fit({ ...out, readings: out.readings + 4 });
    };
    const maybe = gone[GAUGES] > 0 && run.querySelector(gone[0] ? ".m:not(.lost) > .gauge" : ".gauge") !== null;
    if (maybe && bare && without()) return;
    ORDER[GAUGES].go!(run, 0);
    width.fit(out);
    placeGauges(run);
    if (!maybe || bare) return;
    // Only where that saves height and the numbers need not be smaller for it; the labels and the units can be.
    const [bottom, numbers] = [effortBottom(), held.level(NUMBERS)];
    if (without() && held.level(NUMBERS) >= numbers && effortBottom() < bottom - 1) return;
    ORDER[GAUGES].go!(run, 0);
    width.fit(out);
    placeGauges(run);
  };

  const steps = STEPS.filter((s) => s < scale);
  const has = ORDER.map((g) => !g.needs || run.querySelector(g.needs) !== null);
  /** In how many steps a group can be left out of this view. */
  const goes = ORDER.map((g, i) => (has[i] ? (g.goes ?? 0) : 0));
  /** One change after another, in the order in which the groups give way. */
  const changes = ORDER.flatMap((g, i) => [...((g.hold || g.block) && has[i] ? steps.map((s) => [[level, block], i, s] as const) : []), ...Array.from({ length: goes[i] }, (_, s) => [[gone], i, s + 1] as const)]);
  /** Draws the view with the first `count` changes, and says whether it fits. */
  const drawWith = (count: number): boolean => {
    for (const list of [level, block]) list.fill(scale);
    gone.fill(0);
    for (const [lists, i, value] of changes.slice(0, count)) for (const list of lists) list[i] = value;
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
  bare = run.classList.contains("no-gauges");
  /** Whether the view on the screen is the one that `level` and `gone` say. */
  let drawn = true;

  /** Keeps `value` at `i` of `lists` where there is room for it. */
  const back = (lists: readonly number[][], i: number, value: number): boolean => {
    const was = lists.map((list) => list[i]);
    for (const list of lists) list[i] = value;
    draw();
    drawn = fits(run, over);
    if (!drawn) lists.forEach((list, k) => (list[i] = was[k]));
    return drawn;
  };
  /** The same for the countdown's group with the countdown as it is: it is the tallest, and has room for less than the others. */
  const backButCount = (lists: readonly number[][], value: number): boolean => {
    if (!drawn) draw();
    const was = width.mostCount;
    width.mostCount = held.level(COUNT);
    if (back(lists, REST, value)) return true;
    width.mostCount = was;
    return false;
  };
  /** Back to the groups before one that was held in steps and left room, the last one first, and in its column none further than the one after it. */
  const giveBack = (): void => {
    const most = columns.map(() => scale);
    for (const i of [...ORDER.keys()].reverse()) {
      const { hold, block: held } = ORDER[i];
      while (gone[i] > 0 && back([gone], i, gone[i] - 1));
      // While something is left out, nothing before it in its column is larger than ordinary. The last part had no room with all of them ordinary.
      if (gone[i] > 0 && i !== LAST) columns.forEach((lists, k) => (most[k] = !plate || lists.includes(i === ROWS ? level : block) ? 1 : most[k]));
      if (!has[i]) continue;
      for (const [k, lists] of columns.entries()) {
        const rest = lists.includes(level) && hold;
        if (!rest && !(held && lists.includes(block) && (i !== REST || plate))) continue;
        const larger = (): number[] => [scale, ...steps].filter((s) => s > lists[0][i] && s <= most[k]);
        larger().some((s) => back(lists, i, s));
        if (i === REST && rest) larger().some((s) => backButCount(lists, s));
        most[k] = Math.min(most[k], lists[0][i], i === REST && rest ? width.mostCount : scale);
      }
    }
    if (!drawn) draw();
  };
  /** A hint goes before a next row: one that has its room back gives it up again where a row fits instead, with labels beside it as small as that takes. */
  const rowForHint = (): void => {
    if (!goes[HINT] || gone[HINT] || !gone[ROWS]) return;
    const lists = columns[columns.length - 1];
    const was = lists.map((list) => list[LABELS]);
    [gone[HINT], gone[ROWS]] = [1, gone[ROWS] - 1];
    if ([scale, ...steps].filter((s) => s <= block[LABELS]).some((s) => back(lists, LABELS, s))) return;
    [gone[HINT], gone[ROWS]] = [0, gone[ROWS] + 1];
    lists.forEach((list, k) => (list[LABELS] = was[k]));
    draw();
  };
  giveBack();
  rowForHint();
  // Nothing is given up for nothing: with no text larger for it, the view is the one at the ordinary size.
  if (gone.some((n, i) => n > 0 && i >= FREE) && ![...sizes(run)].some(([e, size]) => size > (ordinary.get(e) ?? size) * 1.02)) {
    const was = [level, block, gone].map((list) => [...list]);
    for (const list of [level, block]) list.fill(1);
    gone.fill(0);
    draw();
    fitReadings(run);
    // Where that view is not whole itself, the one that is stays.
    if (!fits(run, plate ? over : ordinaryOver < gap ? Math.max(0, ordinaryOver) : 0)) {
      was.forEach((list, k) => list.forEach((n, i) => ([level, block, gone][k][i] = n)));
      draw();
    } else [gone[goes[LAST] ? LAST : DETAIL], gone[ROWS], gone[GAUGES]] = leftOut(run);
  }
}

/** Fits the class view with its text drawn at `scale` times the ordinary size. */
export function fitLargeText(run: HTMLElement, scale: number): void {
  releaseLargeText(run);
  // `whole`: a word that is too wide shows as overflow while the view is fitted, instead of breaking.
  run.classList.add("large", "whole");
  run.style.setProperty("--text-scale", String(scale));
  withWidestReadings(run, () => {
    fitKeys(run, scale);
    fitWords(run, scale);
  });
  run.classList.remove("whole");
}
