// Text held below the phone's text size where a view has no room for it (docs/design/companion.md and
// rider.md, "Large text"; issues #1340 and #1363). A view's texts are in groups, and each group's size
// is multiplied by one custom property of the view. A group is held by a short fixed list of steps down
// to the ordinary size, never below it. Nothing is searched for. What is held, and in which order, is
// the view's own.

/** The steps a text at a larger size is held to, as a share of the ordinary size. */
export const STEPS: readonly number[] = [1.5, 1.25, 1];

export class HeldText {
  private readonly held = new Map<string, number>();
  private readonly view: HTMLElement;
  /** The size the text is drawn at, as a share of the ordinary size: over 1. */
  private readonly scale: number;

  constructor(view: HTMLElement, scale: number) {
    this.view = view;
    this.scale = scale;
  }

  /** What a property holds its texts to, as a share of the ordinary size. */
  level(name: string): number {
    return this.held.get(name) ?? this.scale;
  }

  set(name: string, step: number): void {
    if (this.held.get(name) === step) return;
    this.held.set(name, step);
    this.view.style.setProperty(name, String(step / this.scale));
  }

  /** Not held any more: at the phone's size. */
  free(name: string): void {
    this.held.delete(name);
    this.view.style.removeProperty(name);
  }

  /** One step after another while `short` says that room is needed. */
  hold(name: string, short: () => boolean): void {
    for (const step of STEPS) if (step < this.level(name) && short()) this.set(name, step);
  }

  /** Holds `name` while something is short of room, and not at all where that gives it none. */
  holdFor(name: string, short: () => number): void {
    const [was, before] = [this.held.get(name), short()];
    this.hold(name, () => short() > 0);
    if (this.held.get(name) === was || short() < before) return;
    if (was === undefined) this.free(name);
    else this.set(name, was);
  }

  /** The largest step up to `most` that `good` allows; as it was where none is. */
  raise(name: string, most: number, good: () => boolean): void {
    const was = this.level(name);
    for (const step of [most, ...STEPS].filter((s) => s > was && s <= most).sort((a, b) => b - a)) {
      this.set(name, step);
      if (good()) return;
      this.set(name, was);
    }
  }
}

export const wider = (e: HTMLElement): boolean => e.scrollWidth > e.clientWidth + 1;

/** By how much `what` is too wide, in all. */
export const excess = (view: HTMLElement, what: string): number => [...view.querySelectorAll<HTMLElement>(what)].filter(wider).reduce((sum, e) => sum + e.scrollWidth - e.clientWidth, 0);

/** The share of a text of one line that shows: under 1 where it ends in an ellipsis. */
export const share = (e: HTMLElement): number => (wider(e) ? e.clientWidth / e.scrollWidth : 1);

/** Whether a box in `part` reaches past it, by more than `by`. Boxes, not glyphs: a line under 1 high lets those out. */
export function spills(part: HTMLElement, by = 1): boolean {
  const { top, bottom } = part.getBoundingClientRect();
  return [...part.querySelectorAll<HTMLElement>(":scope > *, :scope > * > *")].some((e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    // Room a name has for its letters, taken back by a negative margin, is not part of its box.
    const [up, down] = [s.marginTop, s.marginBottom].map((m) => Math.min(0, parseFloat(m) || 0));
    return s.display !== "inline" && r.height > 0 && (r.top - up < top - by || r.bottom + down > bottom + by);
  });
}
