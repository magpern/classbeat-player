// Texts of the class view that are too wide at a larger text size: each is held by itself, on its own
// line and beside its neighbours, outside the order in which the height gives way (large-text.ts;
// docs/design/rider.md, "Large text"). A name that ends in an ellipsis is too wide where it shows less
// of itself than at the ordinary size.
import { HeldText, STEPS, excess } from "../../room/held-text.ts";
import { lettersOf, planOver, wordsOver } from "./letters.ts";

/** Texts beside each other. */
interface Area {
  /** The properties that hold them, the first held first, each with the holds in the height of the same texts: the smaller one counts. */
  readonly holds: readonly (readonly [property: string, ...groups: string[]])[];
  /** What shows that they are too wide. */
  readonly boxes: string;
  readonly names?: string;
  /** What can be left out in it. */
  readonly parts?: keyof LeftOut;
}

/** What is left out of the view: the steps of the next rows, and what makes other lines of the readings. */
export interface LeftOut {
  readonly rows: number;
  /** 1: a lost measure's gauge is left out, 2: the cadence is on its label's line, 4: no gauge at all. */
  readonly readings: number;
}

/** The planned values and the readings: one step for all, as they stand side by side. */
export const NUMBERS = "--wide-number";
/** The countdown, the tallest text of its group. */
export const COUNT = "--wide-count";

const [LABEL, REST, BLOCK_LABEL] = ["--hold-label", "--hold-rest", "--hold-block-label"];
/** The effort's labels and units grow together: one step for all of them ("--wide-words"). */
const AREAS: readonly Area[] = [
  { holds: [["--wide-link", LABEL], ["--wide-time", LABEL, REST]], boxes: ".top, .top .link.alert", names: ".who-t" },
  { holds: [["--wide-name", REST], ["--wide-num", REST]], boxes: ".gel, .gel-txt, .gel-tg", names: "span.gel-name" },
  { holds: [["--wide-song-label", LABEL], ["--wide-caption", LABEL], ["--wide-when", REST], [COUNT, REST]], boxes: ".clock, .cl, .song, .song .when" },
  { holds: [["--wide-next-label", LABEL], ["--wide-more", "--hold-more"], ["--wide-next", REST]], boxes: ".coming, .coming > .next", names: ".coming .nm", parts: "rows" },
  { holds: [["--wide-words", BLOCK_LABEL], [NUMBERS, "--hold-effort"]], boxes: ".effort, .effort .ev:not(.no-lost .lost > *), .effort .rd", parts: "readings" },
];

/** What was found for an area: the step of each hold, and whether everything in it is whole with them. */
interface Found {
  /** The steps the height left them. */
  readonly most: readonly number[];
  readonly steps: readonly number[];
  readonly whole: boolean;
}

/** By how much a word of the zone's name is wider than its line, to the fraction of a pixel: it would break. */
function wordOver(run: HTMLElement): number {
  const name = run.querySelector<HTMLElement>(".gel-name");
  return name ? wordsOver(name, name.getBoundingClientRect().width) : 0;
}

export class WidthFit {
  static readonly PROPERTIES: readonly string[] = AREAS.flatMap((a) => a.holds.map(([p]) => p));
  /** The letters each name shows at the ordinary size. */
  private readonly names: ReadonlyMap<HTMLElement, number>;
  private readonly found = new Map<string, Found>();
  /** The most the countdown is drawn at, where the others of its group are larger. */
  mostCount = Infinity;
  private readonly run: HTMLElement;
  private readonly held: HeldText;

  /** Reads the view at the ordinary size: everything is held there now. */
  constructor(run: HTMLElement, held: HeldText) {
    this.run = run;
    this.held = held;
    // A word of the zone's name that breaks at the ordinary size breaks at every other: it is no reason to hold it.
    run.classList.toggle("name-breaks", wordOver(run) > 0);
    this.names = new Map([...run.querySelectorAll<HTMLElement>(AREAS.flatMap((a) => a.names ?? []).join())].map((e) => [e, e.offsetWidth ? lettersOf(e) : 0]));
    const gauges = [...run.querySelectorAll<HTMLElement>(".gauge:not(.none)")].map((g) => g.offsetWidth);
    if (gauges.length) run.style.setProperty("--gauge-least", `${Math.min(...gauges) / 2}px`);
  }

  /** By how much an area's texts are too wide: past their box, or a name that shows less of itself. */
  private over(area: Area): number {
    const lost = area.names ? [...this.run.querySelectorAll<HTMLElement>(area.names)].reduce((sum, e) => sum + Math.max(0, (this.names.get(e) ?? 0) - lettersOf(e)), 0) : 0;
    return excess(this.run, area.boxes) + lost + (area.names === "span.gel-name" ? wordOver(this.run) : 0) + (area.parts === "readings" ? planOver(this.run) : 0);
  }

  /**
   * Holds an area's texts as little as they can be, from `most`, the steps the height leaves them. It
   * is told after each step by how much they are too wide then, so that areas can be tried together.
   */
  private *hold(area: Area, most: readonly number[]): Generator<void, Found, number> {
    const { held } = this;
    const all = area.holds.map(([p], i) => [p, most[i]] as const);
    for (const [p, step] of all) held.set(p, step);
    let over = yield;
    for (const [p, from] of all) {
      for (const step of STEPS) {
        if (over <= 0 || step >= from) continue;
        held.set(p, step);
        over = yield;
      }
    }
    const whole = over <= 0;
    // What was held for a neighbour that is held now has its size back.
    if (whole) {
      for (const [p, from] of [...all].reverse()) {
        const was = held.level(p);
        for (const step of [from, ...STEPS.filter((s) => s > was && s < from)]) {
          if (step === was) break;
          held.set(p, step);
          if ((yield) <= 0) break;
          held.set(p, was);
        }
      }
    }
    return { most, steps: all.map(([p]) => held.level(p)), whole };
  }

  /**
   * What is known of an area from other steps of the height. With its texts at the ordinary size and
   * still too wide, no step helps. And what was found with larger steps holds where it is within the
   * smaller ones, or where nothing was held.
   */
  private known(area: string, most: readonly number[]): Found | undefined {
    for (const [key, f] of this.found) {
      if (!key.startsWith(area)) continue;
      if (!f.whole || (f.most.every((s, k) => s >= most[k]) && f.steps.every((s, k) => s <= most[k]))) return f;
      if (f.most.every((s, k) => s >= most[k] && f.steps[k] === s)) return { most, steps: most, whole: true };
    }
    return undefined;
  }

  /** Holds each text that is too wide, as little as it can. False: some still are. */
  fit(out: LeftOut): boolean {
    const { held, found } = this;
    const tasks = AREAS.map((area, i) => {
      const most = area.holds.map(([p, ...groups]) => Math.min(p === COUNT ? this.mostCount : Infinity, Math.max(...groups.map((g) => held.level(g)))));
      const part = area.parts ? out[area.parts] : "";
      const key = [i, part, ...most].join();
      const known = found.get(key) ?? this.known(`${i},${part},`, most);
      if (known) found.set(key, known);
      if (known) area.holds.forEach(([p], k) => held.set(p, known.steps[k]));
      return { area, key, steps: known ? null : this.hold(area, most) };
    });
    // One layout for all areas in each round.
    let open = tasks.filter((t) => t.steps);
    for (const t of open) t.steps!.next(0);
    while (open.length) {
      const over = open.map((t) => this.over(t.area));
      open = open.filter((t, i) => {
        const { done, value } = t.steps!.next(over[i]);
        if (done) found.set(t.key, value as Found);
        return !done;
      });
    }
    return tasks.every((t) => found.get(t.key)!.whole);
  }
}
