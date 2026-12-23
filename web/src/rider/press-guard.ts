// A press does what the key said when it began, or nothing (docs/design/sensors.md; issue #1251). A
// sensor's key changes its words by itself, when a sensor is lost or comes back, and a finger or
// Space presses only as it goes up: in between, "Disconnect" can become "Reconnect", or another
// sensor's key can come under the finger. Such a press is marked with preventDefault, which the
// page's keys (render/parts.ts, render/form.ts) take for no press. Nor are the repeats of a held Enter
// or Space: the key that keeps the focus while its words change would be pressed again with the new words.
//
// Each press is kept by itself until its own click. A page that is slow for a moment hears of two
// quick taps as down, up, down, up, click, click.

/** The longest a click comes after its finger or key went up, by the events' own times, which a slow page does not change. */
export const CLICK_WITHIN_MS = 500;

interface Press {
  /** What could be pressed when it began, and what each key said then. */
  readonly keys: ReadonlyMap<HTMLButtonElement, string>;
  /** The time of the event it went up with; null while it is down. */
  up: number | null;
}

const keyOf = (at: EventTarget | null): HTMLButtonElement | null => (at instanceof Element ? at.closest("button") : null);
const said = (k: HTMLButtonElement): string => JSON.stringify([k.id, k.dataset.action, k.textContent]);
const mayClick = (p: Press, at: number): boolean => p.up === null || at - p.up < CLICK_WITHIN_MS;

export class PressGuard {
  /** The fingers, pens and mouse, by pointer id, oldest first; a symbol for a press whose id is in use again. */
  private readonly pointers = new Map<number | symbol, Press>();
  /** Space, on the key that has the focus. */
  private space: Press | null = null;
  private readonly off = new AbortController();

  constructor(root: Document) {
    const on = <K extends keyof DocumentEventMap>(type: K, hear: (e: DocumentEventMap[K]) => void): void => root.addEventListener(type, hear, { capture: true, signal: this.off.signal });
    on("pointerdown", (e) => {
      const k = keyOf(e.target);
      const before = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      // A mouse has one id: the press before this one may still have its click to come.
      if (before && before.up !== null) this.pointers.set(Symbol(), before);
      // Down beside every key: a browser may give the press to the nearest one, as it was then.
      this.pointers.set(e.pointerId, { keys: new Map((k ? [k] : [...root.querySelectorAll("button")]).map((b) => [b, said(b)])), up: null });
    });
    on("pointerup", (e) => {
      const p = this.pointers.get(e.pointerId);
      if (p) p.up = e.timeStamp;
    });
    on("pointercancel", (e) => void this.pointers.delete(e.pointerId));
    on("keydown", (e) => {
      const k = keyOf(e.target);
      if (!k || (e.key !== "Enter" && e.key !== " ")) return;
      if (e.repeat) e.preventDefault();
      else if (e.key === " ") this.space = { keys: new Map([[k, said(k)]]), up: null };
    });
    on("keyup", (e) => {
      if (e.key === " " && this.space) this.space.up = e.timeStamp;
    });
    on("focusout", () => (this.space = null));
    on("click", (e) => {
      const k = keyOf(e.target);
      const began = e.detail > 0 ? this.pointerOf(e, k) : this.spaceOf(e);
      if (k && began.length > 0 && !began.some((p) => [...p.keys.values()].includes(said(k)))) e.preventDefault();
    });
  }

  /**
   * The press `e`, on the key `k`, comes of. A browser may not say whose click it is: then it is the
   * oldest press that went up, of those on this very key if there are any, as clicks come in the
   * order of their presses. None is left for assistive software's click, which begins and ends at once.
   */
  private pointerOf(e: MouseEvent, k: HTMLButtonElement | null): readonly Press[] {
    const id = (e as Partial<PointerEvent>).pointerId;
    const own = id === undefined ? undefined : this.pointers.get(id);
    // A press too old for this click is too old for every later one.
    for (const [other, p] of this.pointers) if (p !== own && !mayClick(p, e.timeStamp)) this.pointers.delete(other);
    if (id !== undefined && own) {
      // One that went up before this one and had no click gets none.
      for (const [other, p] of this.pointers) {
        if (p.up !== null) this.pointers.delete(other);
        if (other === id) break;
      }
      return [own];
    }
    const gone = id === undefined ? [...this.pointers].filter(([, p]) => p.up !== null) : [];
    const first = gone.find(([, p]) => k && p.keys.has(k)) ?? gone[0];
    if (!first) return [...this.pointers.values()];
    this.pointers.delete(first[0]);
    return [first[1]];
  }

  /** Space's own click comes as it goes up; Enter's, or a screen reader's, may come while it is down. */
  private spaceOf(e: MouseEvent): readonly Press[] {
    const p = this.space;
    if (!p || p.up === null) return [];
    this.space = null;
    return mayClick(p, e.timeStamp) ? [p] : [];
  }

  dispose(): void {
    this.off.abort();
  }
}
