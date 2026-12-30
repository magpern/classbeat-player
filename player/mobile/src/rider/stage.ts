// Which of rider mode's pages is on the screen, and where the focus is (docs/design/app-rider-join.md,
// "Keyboard, screen reader and focus"). A new page takes the focus where its row of the table says.
// The same page drawn again never moves it; if the control that had it is gone, it goes to the
// page's heading. A view that a page takes the place of is let go of at once (issue #1199).
import { PressHold } from "../modes/press-hold.ts";
import { patch } from "./patch.ts";

export const HEADING = "h1, [role=heading]";
export const byAction = (action: string): string => `[data-action="${action}"]`;

export class Stage {
  /** The page now shown; "" before the first. */
  page = "";
  private key = "";
  private letGo: (() => void) | null = null;
  private root: HTMLElement | null = null;
  private readonly host: HTMLElement;
  private readonly press = new PressHold();
  private readonly redraw: () => void;

  /** `redraw`: draws the state as it is now; asked for once a press that held a drawing back is over. */
  constructor(host: HTMLElement, redraw: () => void) {
    this.host = host;
    this.redraw = redraw;
  }

  /** Shows `page`, built only when it is another page or its `key` changed. `first`: what has the focus when it appears. */
  show(page: string, key: string, first: string, build: () => HTMLElement): void {
    const root = this.host.firstElementChild;
    if (page === this.page && root) {
      // The same page is not drawn again under a press; another page takes its place at once.
      if (key === this.key || this.press.holds(this.redraw)) return;
      this.key = key;
      return this.keepFocus(() => patch(root, build()));
    }
    this.replace(page, build(), null);
    this.key = key;
    this.focus(first);
  }

  /** Shows a view that draws itself; `letGo` is called when another page takes its place. */
  view(page: string, root: HTMLElement, letGo: () => void): void {
    this.replace(page, root, letGo);
  }

  private replace(page: string, root: HTMLElement, letGo: (() => void) | null): void {
    // What a press held back was for the page that goes.
    this.press.drop();
    this.letGo?.();
    this.letGo = letGo;
    this.page = page;
    this.key = "";
    // The page is the host's first element; what follows it (the live region) stays in the document.
    if (this.root) this.root.replaceWith(root);
    else this.host.prepend(root);
    this.root = root;
  }

  /**
   * Runs `draw`; if the control that had the focus is gone after it, the page's heading has it. A
   * control drawn anew in another place (a sensor's row that changed places) is the same one by its id.
   */
  keepFocus(draw: () => void): void {
    const had = this.host.contains(document.activeElement) && document.activeElement !== this.host ? document.activeElement : null;
    draw();
    const lost = (): boolean => document.activeElement === null || document.activeElement === document.body;
    if (had && had.id !== "" && lost()) document.getElementById(had.id)?.focus();
    if (had && lost()) this.focus(HEADING);
  }

  /** The focus on the first element `selector` finds; a view with no such thing takes it itself. */
  focus(selector: string): void {
    const found = this.host.querySelector<HTMLElement>(selector) ?? this.host.querySelector<HTMLElement>("main");
    if (!found) return;
    // A heading, or the class view itself: reached by the page, never by Tab.
    if (!found.matches("input, button")) found.tabIndex = -1;
    found.focus();
  }

  /** The focus on the first field in error; false when there is none. */
  focusError(): boolean {
    if (!this.host.querySelector("[aria-invalid=true]")) return false;
    this.focus("[aria-invalid=true]");
    return true;
  }
}
