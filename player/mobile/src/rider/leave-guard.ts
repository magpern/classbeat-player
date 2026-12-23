// "Leave" that leaves at once (docs/design/app-rider-join.md, "Leaving"): a press that starts in the
// first 500 ms after the key appears, appears again or takes another key's place is not one, so a
// second tap meant for the key before it cannot end a class. And the repeats of a held key are never
// a press, of this key or any other: a held Enter would go from "Leave" to "Keep riding" and back.
//
// A finger and Space press as they go up, so when they came down is kept until the click that comes
// of it. A finger beside a key presses it too (the browser gives it the nearest one), so where it goes
// up does not tell whether a click follows: only the click does, which comes at once or not at all.
// A press that is cancelled or makes no click leaves nothing behind: the next one may be a screen
// reader's, which has no such moment, and is not to be taken for the one before it.

export const LEAVE_WAIT_MS = 500;

/** Whether a press that began `at` counts, on a key that has been there since `since`. */
export const counts = (since: number, at: number): boolean => at - since >= LEAVE_WAIT_MS;

const leaveOf = (at: EventTarget | null): Element | null => (at instanceof Element ? at.closest('[data-action="leave"]') : null);

export class LeaveGuard {
  /** Which "Leave" that leaves at once is shown, if one is, and since when. */
  private shown: string | null = null;
  private since = 0;
  /** The first finger, as a second one presses nothing: when it came down, and the time of the event it went up with. */
  private finger: { readonly at: number; up: number | null } | null = null;
  /** Space, on the key that has the focus: when it went down, and whether it has gone up. */
  private space: { readonly at: number; up: boolean } | null = null;
  private readonly now: () => number;

  constructor(host: HTMLElement, now: () => number) {
    this.now = now;
    const on = <K extends keyof HTMLElementEventMap>(type: K, hear: (e: HTMLElementEventMap[K]) => void): void => host.addEventListener(type, hear, { capture: true });
    on("pointerdown", (e) => e.isPrimary && (this.finger = { at: now(), up: null }));
    on("pointercancel", (e) => e.isPrimary && (this.finger = null));
    on("pointerup", (e) => e.isPrimary && this.finger && (this.finger.up = e.timeStamp));
    on("keydown", (e) => this.onKey(e));
    on("keyup", (e) => e.key === " " && this.space && (this.space.up = true));
    on("focusout", () => (this.space = null));
    on("click", (e) => this.onClick(e));
  }

  /** Told after each drawing: the "Leave" now shown, by a name of its own; null where none leaves at once. */
  shows(shown: string | null): void {
    if (shown === this.shown) return;
    this.shown = shown;
    this.since = this.now();
  }

  private early(e: Event, at: number): boolean {
    return this.shown !== null && leaveOf(e.target) !== null && !counts(this.since, at);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (!(e.target instanceof HTMLButtonElement)) return;
    // Space refused on its way down does not press at all.
    if (e.repeat || this.early(e, this.now())) return e.preventDefault();
    if (e.key === " ") this.space = { at: this.now(), up: false };
  }

  /** When the finger or the Space that `e` comes of came down; null for Enter's click and a screen reader's. */
  private began(e: MouseEvent): number | null {
    const { finger, space } = this;
    if (e.detail > 0) {
      // A finger that is still down has its own click to come.
      if (finger === null || finger.up === null) return finger?.at ?? null;
      this.finger = null;
      // By the events' own times, so a page that is slow to hear of the click still knows whose it is.
      return e.timeStamp - finger.up < LEAVE_WAIT_MS ? finger.at : null;
    }
    // Enter may press while Space is down; Space's own click comes as it goes up.
    if (!space?.up) return null;
    this.space = null;
    return space.at;
  }

  private onClick(e: MouseEvent): void {
    if (!this.early(e, this.began(e) ?? this.now())) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}
