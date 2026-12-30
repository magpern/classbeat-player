// A page of the app's own is not drawn again in place while a press is under way (issue #1374;
// docs/design/app.md, "A press on the app's pages"): what goes away above a key would move it from
// under the finger, and a finger presses only as it goes up. The press is over once it has had its
// click, is cancelled, or has gone up and no click came. What was held is then drawn.
import { CLICK_WITHIN_MS } from "../../../../web/src/rider/press-guard.ts";

export class PressHold {
  /** A finger, pen or mouse button is down, or has gone up and its click is still to come. The first finger only: a second presses nothing. */
  private down = false;
  private lapse: ReturnType<typeof setTimeout> | undefined;
  private again: (() => void) | null = null;

  constructor() {
    // At the window and first: it is told before anything that draws on a press.
    const on = <K extends keyof WindowEventMap>(type: K, hear: (e: WindowEventMap[K]) => void, capture = true): void => addEventListener(type, hear, { capture });
    on("pointerdown", (e) => {
      if (!e.isPrimary) return;
      clearTimeout(this.lapse);
      this.down = true;
    });
    on("pointerup", (e) => {
      if (e.isPrimary && this.down) this.lapse = setTimeout(() => this.end(), CLICK_WITHIN_MS);
    });
    on("pointercancel", (e) => void (e.isPrimary && this.end()));
    // The click is on its way to its key: what the key draws is drawn at once, what was held after it.
    on("click", () => (this.down = false));
    on("click", () => this.end(), false);
  }

  /**
   * Whether a press is under way. If it is, `again` is run once it is over, in place of what was held
   * before: it draws the page from the state of that moment.
   */
  holds(again: () => void): boolean {
    this.again = this.down ? again : null;
    return this.down;
  }

  /** Lets go of what is held: something newer is drawn, or its page is gone. */
  drop(): void {
    this.again = null;
  }

  private end(): void {
    clearTimeout(this.lapse);
    this.down = false;
    const { again } = this;
    this.again = null;
    again?.();
  }
}
