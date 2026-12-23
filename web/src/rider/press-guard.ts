// A press does what the key said when it began, or nothing (docs/design/sensors.md; issue #1251). A
// sensor's key changes its words by itself, when a sensor is lost or comes back, and a finger or
// Space presses only as it goes up: in between, "Disconnect" can become "Reconnect", or another
// sensor's key can come under the finger. Such a press is marked with preventDefault, which the
// page's keys (render/parts.ts) take for no press. Nor are the repeats of a held Enter or
// Space: the key that keeps the focus while its words change would be pressed again with the new words.

const keyOf = (at: EventTarget | null): HTMLButtonElement | null => (at instanceof Element ? at.closest("button") : null);
const said = (k: HTMLButtonElement): string => JSON.stringify([k.id, k.dataset.action, k.textContent]);

export class PressGuard {
  /** What could be pressed when the finger now down came down. */
  private finger: ReadonlySet<string> | null = null;
  /** What the key said when Space went down on it. */
  private space: ReadonlySet<string> | null = null;
  private readonly off = new AbortController();

  constructor(root: Document) {
    const on = <K extends keyof DocumentEventMap>(type: K, hear: (e: DocumentEventMap[K]) => void): void => root.addEventListener(type, hear, { capture: true, signal: this.off.signal });
    on("pointerdown", (e) => {
      if (!e.isPrimary) return;
      const k = keyOf(e.target);
      // Down beside every key: a browser may give the press to the nearest one, as it was then.
      this.finger = new Set((k ? [k] : [...root.querySelectorAll("button")]).map(said));
    });
    on("pointercancel", (e) => {
      if (e.isPrimary) this.finger = null;
    });
    on("keydown", (e) => {
      const k = keyOf(e.target);
      if (!k || (e.key !== "Enter" && e.key !== " ")) return;
      if (e.repeat) e.preventDefault();
      else if (e.key === " ") this.space = new Set([said(k)]);
    });
    on("focusout", () => (this.space = null));
    on("click", (e) => {
      const k = keyOf(e.target);
      // A screen reader's press, or Enter's, begins and ends at once: nothing was noted for it.
      const began = e.detail > 0 ? this.finger : this.space;
      if (e.detail > 0) this.finger = null;
      else this.space = null;
      if (k && began && !began.has(said(k))) e.preventDefault();
    });
  }

  dispose(): void {
    this.off.abort();
  }
}
