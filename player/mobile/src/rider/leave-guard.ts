// "Leave" that leaves at once (docs/design/app-rider-join.md, "Leaving"): a press that starts in the
// first 500 ms after the key appears, appears again or takes another key's place is not one, so a
// second tap meant for the key before it cannot end a class. And the repeats of a held key are never
// a press, of this key or any other: a held Enter would go from "Leave" to "Keep riding" and back.

export const LEAVE_WAIT_MS = 500;

/** Whether a press that began `at` counts, on a key that has been there since `since`. */
export const counts = (since: number, at: number): boolean => at - since >= LEAVE_WAIT_MS;

const isLeave = (e: Event): boolean => e.target instanceof Element && e.target.closest('[data-action="leave"]') !== null;

export class LeaveGuard {
  /** Which "Leave" that leaves at once is shown, if one is, and since when. */
  private shown: string | null = null;
  private since = 0;
  /** When the finger now down came down. */
  private down: number | null = null;
  private readonly now: () => number;

  constructor(host: HTMLElement, now: () => number) {
    this.now = now;
    host.addEventListener("pointerdown", () => (this.down = now()), { capture: true });
    host.addEventListener("keydown", (e) => this.onKey(e), { capture: true });
    host.addEventListener("click", (e) => this.onClick(e), { capture: true });
  }

  /** Told after each drawing: the "Leave" now shown, by a name of its own; null where none leaves at once. */
  follow(shown: string | null): void {
    if (shown === this.shown) return;
    this.shown = shown;
    this.since = this.now();
  }

  private early(e: Event, at: number): boolean {
    return this.shown !== null && isLeave(e) && !counts(this.since, at);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (!(e.target instanceof HTMLButtonElement)) return;
    // Space presses on its way up: refused on its way down, it does not press at all.
    if (e.repeat || this.early(e, this.now())) e.preventDefault();
  }

  private onClick(e: MouseEvent): void {
    // A finger's press began when it came down; a key's or a screen reader's has no such moment.
    const at = e.detail > 0 && this.down !== null ? this.down : this.now();
    this.down = null;
    if (!this.early(e, at)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}
