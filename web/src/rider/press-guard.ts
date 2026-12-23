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
  /** What could be pressed when it began. */
  readonly keys: ReadonlySet<string>;
  /** The time of the event it went up with; null while it is down. */
  up: number | null;
}

const keyOf = (at: EventTarget | null): HTMLButtonElement | null => (at instanceof Element ? at.closest("button") : null);
const said = (k: HTMLButtonElement): string => JSON.stringify([k.id, k.dataset.action, k.textContent]);
const mayClick = (p: Press, at: number): boolean => p.up === null || at - p.up < CLICK_WITHIN_MS;

export class PressGuard {
  /** The fingers, pens and mouse, by pointer id, oldest first. */
  private readonly pointers = new Map<number, Press>();
  /** Space, on the key that has the focus. */
  private space: Press | null = null;
  private readonly off = new AbortController();

  constructor(root: Document) {
    const on = <K extends keyof DocumentEventMap>(type: K, hear: (e: DocumentEventMap[K]) => void): void => root.addEventListener(type, hear, { capture: true, signal: this.off.signal });
    on("pointerdown", (e) => {
      const k = keyOf(e.target);
      this.pointers.delete(e.pointerId);
      // Down beside every key: a browser may give the press to the nearest one, as it was then.
      this.pointers.set(e.pointerId, { keys: new Set((k ? [k] : [...root.querySelectorAll("button")]).map(said)), up: null });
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
      else if (e.key === " ") this.space = { keys: new Set([said(k)]), up: null };
    });
    on("keyup", (e) => {
      if (e.key === " " && this.space) this.space.up = e.timeStamp;
    });
    on("focusout", () => (this.space = null));
    on("click", (e) => {
      const k = keyOf(e.target);
      const began = e.detail > 0 ? this.pointerOf(e) : this.spaceOf(e);
      if (k && began.length > 0 && !began.some((p) => p.keys.has(said(k)))) e.preventDefault();
    });
  }

  /**
   * The press `e` comes of. A browser that does not say whose click it is leaves every press it may
   * come of; none is left for assistive software's click, which begins and ends at once.
   */
  private pointerOf(e: MouseEvent): readonly Press[] {
    const id = (e as Partial<PointerEvent>).pointerId;
    const own = id === undefined ? undefined : this.pointers.get(id);
    if (id === undefined || !own) return [...this.pointers.values()].filter((p) => mayClick(p, e.timeStamp));
    // Clicks come in the order of their presses: one that went up before this one and had none gets none.
    for (const [other, p] of this.pointers) {
      if (p.up !== null) this.pointers.delete(other);
      if (other === id) break;
    }
    return [own];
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
