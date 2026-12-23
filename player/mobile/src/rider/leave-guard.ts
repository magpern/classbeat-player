// "Leave" that leaves at once (docs/design/app-rider-join.md, "Leaving"): a press that starts in the
// first 500 ms after the key appears, appears again or takes another key's place is not one, so a
// second tap meant for the key before it cannot end a class. And the repeats of a held key are never
// a press, of this key or any other: a held Enter would go from "Leave" to "Keep riding" and back.
//
// A finger and Space press as they go up, so when they came down is kept until then. One that is
// cancelled presses nothing and leaves nothing behind: the next press may be a screen reader's, which
// has no such moment, and is not to be taken for the one that was cancelled.

export const LEAVE_WAIT_MS = 500;

/** Whether a press that began `at` counts, on a key that has been there since `since`. */
export const counts = (since: number, at: number): boolean => at - since >= LEAVE_WAIT_MS;

const leaveOf = (at: EventTarget | null): Element | null => (at instanceof Element ? at.closest('[data-action="leave"]') : null);

export class LeaveGuard {
  /** Which "Leave" that leaves at once is shown, if one is, and since when. */
  private shown: string | null = null;
  private since = 0;
  /** When the finger now down came down; the first one, as a second finger presses nothing. */
  private finger: number | null = null;
  /** When Space went down, and on which key. */
  private space: { readonly at: number; readonly on: EventTarget | null } | null = null;
  private readonly now: () => number;

  constructor(host: HTMLElement, now: () => number) {
    this.now = now;
    const on = <K extends keyof HTMLElementEventMap>(type: K, hear: (e: HTMLElementEventMap[K]) => void): void => host.addEventListener(type, hear, { capture: true });
    on("pointerdown", (e) => e.isPrimary && (this.finger = now()));
    on("pointercancel", (e) => e.isPrimary && (this.finger = null));
    on("pointerup", (e) => {
      // Gone up beside the key: no press comes of it.
      if (e.isPrimary && !leaveOf(document.elementFromPoint(e.clientX, e.clientY))) this.finger = null;
    });
    on("keydown", (e) => this.onKey(e));
    on("keyup", (e) => {
      if (e.key === " " && e.target !== this.space?.on) this.space = null;
    });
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
    if (e.key === " ") this.space = { at: this.now(), on: e.target };
  }

  private onClick(e: MouseEvent): void {
    // A finger's or Space's press began when it came down; Enter's and a screen reader's begin now.
    const at = (e.detail > 0 ? this.finger : this.space?.at) ?? this.now();
    this.finger = null;
    this.space = null;
    if (!this.early(e, at)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}
