// Texts of the class view that are too wide at a larger text size: each is held by itself, on its own
// line and beside its neighbours, outside the order in which the height gives way (large-text.ts;
// docs/design/rider.md, "Large text"). A name that ends in an ellipsis is too wide where it shows less
// of itself than at the ordinary size.
import { HeldText, excess } from "../../room/held-text.ts";
import { lettersOf, wordsOver } from "./letters.ts";

/** Texts beside each other: the properties that hold them, the first held first, and what shows that they are too wide. */
interface Area {
  readonly holds: readonly string[];
  readonly boxes: string;
  readonly names?: string;
  /** The holds in the height that these texts, and what is beside them, are drawn with. */
  readonly groups: readonly string[];
}

/** The planned values and the readings: one step for all, as they stand side by side. */
export const NUMBERS = "--wide-number";

const AREAS: readonly Area[] = [
  { holds: ["--wide-link", "--wide-time"], boxes: ".top, .top .link.alert", names: ".who-t", groups: ["--hold-label", "--hold-rest"] },
  { holds: ["--wide-name", "--wide-num"], boxes: ".gel, .gel-txt, .gel-tg", names: "span.gel-name", groups: ["--hold-label", "--hold-rest"] },
  { holds: ["--wide-song-label", "--wide-caption", "--wide-when", "--wide-count"], boxes: ".clock, .cl, .song, .song .when", groups: ["--hold-label", "--hold-rest"] },
  { holds: ["--wide-next-label", "--wide-more", "--wide-next"], boxes: ".coming, .coming > .next", names: ".coming .nm", groups: ["--hold-label", "--hold-more", "--hold-rest"] },
  { holds: ["--wide-effort-label", "--wide-unit", NUMBERS], boxes: ".effort, .effort .ev, .effort .rd", groups: ["--hold-label", "--hold-effort"] },
];

/** By how much a word of the zone's name is wider than its line, to the fraction of a pixel: it would break. */
function wordOver(run: HTMLElement): number {
  const name = run.querySelector<HTMLElement>(".gel-name");
  return name ? wordsOver(name, name.getBoundingClientRect().width) : 0;
}

export class WidthFit {
  static readonly PROPERTIES: readonly string[] = AREAS.flatMap((a) => a.holds);
  /** The letters each name shows at the ordinary size. */
  private readonly names: ReadonlyMap<HTMLElement, number>;
  /** What was found for each area drawn before: its levels, and whether it is whole with them. */
  private readonly found = new Map<string, readonly [readonly number[], boolean]>();
  private readonly run: HTMLElement;
  private readonly held: HeldText;
  private readonly scale: number;

  /** Reads the view at the ordinary size: everything is held there now. */
  constructor(run: HTMLElement, held: HeldText, scale: number) {
    this.run = run;
    this.held = held;
    this.scale = scale;
    this.names = new Map([...run.querySelectorAll<HTMLElement>(AREAS.flatMap((a) => a.names ?? []).join())].map((e) => [e, e.offsetWidth ? lettersOf(e) : 0]));
    const gauges = [...run.querySelectorAll<HTMLElement>(".gauge:not(.none)")].map((g) => g.offsetWidth);
    if (gauges.length) run.style.setProperty("--gauge-least", `${Math.min(...gauges) / 2}px`);
  }

  /** By how much an area's texts are too wide: past their box, or a name that shows less of itself. */
  private over(area: Area): number {
    const lost = area.names ? [...this.run.querySelectorAll<HTMLElement>(area.names)].reduce((sum, e) => sum + Math.max(0, (this.names.get(e) ?? 0) - lettersOf(e)), 0) : 0;
    return excess(this.run, area.boxes) + lost + (area.names === "span.gel-name" ? wordOver(this.run) : 0);
  }

  /** Holds each text that is too wide, as little as it can. `parts` names what is left out. False: some still are. */
  fit(parts: string): boolean {
    const { held, found } = this;
    const keys = AREAS.map((a, i) => [i, parts, ...a.groups.map((g) => held.level(g))].join());
    AREAS.forEach((a, i) => a.holds.forEach((p, k) => held.set(p, found.get(keys[i])?.[0][k] ?? this.scale)));
    for (const [i, area] of AREAS.entries()) {
      if (found.has(keys[i])) continue;
      if (this.over(area) > 0) {
        for (const p of area.holds) held.hold(p, () => this.over(area) > 0);
        // What was held for a neighbour that is held now has its size back.
        for (const p of [...area.holds].reverse()) held.raise(p, this.scale, () => this.over(area) === 0);
      }
      found.set(keys[i], [area.holds.map((p) => held.level(p)), this.over(area) === 0]);
    }
    return keys.every((k) => found.get(k)![1]);
  }
}
