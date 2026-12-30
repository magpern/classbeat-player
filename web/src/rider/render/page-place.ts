// Where a page is scrolled to stays where it is when the page is fitted again (large-page.ts; issue
// #1363; docs/design/rider.md, "Large text"). While it is fitted a page is shorter for a moment, and
// the browser would scroll it back for good. So the page keeps its height until it is fitted, and is
// then scrolled so that what the rider pressed last, or else the first text on the screen, is where
// it was, as far as the page's new height allows. A field that has the focus and showed before is whole
// on the screen after that; one the rider scrolled away from is left where it is, unless the rider asked
// for an answer: a refused form puts the focus on what is wrong.

/** What can be held in its place: the texts, the keys and the fields. */
const PARTS = "[data-tier], .key, .input";

interface Part {
  readonly at: Element;
  /** The same part of a page that was built anew: its id, its action, or its words. */
  readonly name: string;
  /** From the top of the page. */
  readonly y: number;
  readonly height: number;
}

/** A page as it was when it was fitted last, and what has happened on it since. */
interface Place {
  readonly root: HTMLElement;
  readonly title: string;
  readonly height: number;
  /** The window's height just before the next fit. */
  screen: number;
  readonly parts: readonly Part[];
  /** What was pressed, got the focus or was typed in last, and whether the press is still under way. */
  touched: string;
  down: boolean;
  /** A finger scrolls the page: the browser has taken the press for that. */
  scrolling: boolean;
  /** Join, Done or Enter in a field is the last thing the rider did. */
  asked: boolean;
  /** Where the page is scrolled to, as the browser last told while it was fitted. */
  scroll: number;
  /** How far the page ended above where it was to be scrolled to: a page that is longer again goes on from there. */
  short: number;
}

const nameOf = (e: Element): string => e.id || (e instanceof HTMLElement && e.dataset.action) || (e.textContent ?? "");
/** The field of `root` that has the focus. */
const focusedIn = (root: Element): HTMLElement | null => {
  const at = document.activeElement;
  return at instanceof HTMLInputElement && root.contains(at) ? at : null;
};
/** What asks for an answer of the form. */
const ASKS = ":is([data-action=join], [data-action=done])";
const titleOf = (root: Element): string => root.querySelector("h1")?.textContent ?? "";
const partsOf = (root: Element): Part[] =>
  [...root.querySelectorAll(PARTS)].map((e) => {
    const r = e.getBoundingClientRect();
    return { at: e, name: nameOf(e), y: r.top + scrollY, height: r.height };
  });

/** Whether any of `p` was on the screen with the page scrolled to `from`. */
const shows = (place: Place, p: Part, from: number): boolean => p.height > 0 && p.y + p.height > from + 1 && p.y < from + place.screen;

/** The page that was fitted last: one with the same heading that is put in its stead goes on from it. */
let last: Place | null = null;
/** The field that has the focus, and whether any of it was on the screen when the page last stood as it was fitted. */
let field = { id: "", showed: false };

export class PagePlace {
  private place: Place | null;
  private readonly root: HTMLElement;

  /**
   * `root` is not on the page yet: what it takes the place of still is. `fitted`: whether the page is
   * still of the width and the text size it was fitted for; if not, the browser may have moved it.
   */
  constructor(root: HTMLElement, fitted: () => boolean) {
    this.root = root;
    this.place = last?.root.isConnected && last.title === titleOf(root) ? last : null;
    const off = new AbortController();
    const always = (types: readonly string[], hear: (e: Event) => void): void => {
      const heard = (e: Event): void => (root.isConnected ? hear(e) : off.abort());
      for (const type of types) addEventListener(type, heard, { capture: true, passive: true, signal: off.signal });
    };
    const on = (types: readonly string[], hear: (place: Place, e: Event) => void): void => always(types, (e) => void (this.place && hear(this.place, e)));
    on(["pointerdown", "focusin", "input"], (place, e) => {
      const part = e.target instanceof Element ? (e.target.closest(".key, .input") ?? e.target.closest(PARTS)) : null;
      place.touched = part ? nameOf(part) : "";
      place.short = 0;
      if (e.type !== "pointerdown") return;
      place.down = true;
      place.scrolling = false;
    });
    on(["pointerup", "pointercancel"], (place, e) => {
      place.down = false;
      place.scrolling = e.type === "pointercancel" && e instanceof PointerEvent && e.pointerType !== "mouse";
    });
    on(["touchend", "touchcancel"], (place) => void (place.scrolling = false));
    on(["pointerdown", "wheel", "input", "keydown", "click"], (place, e) => {
      const at = e.target instanceof Element ? e.target : null;
      place.asked = e.type === "click" ? !!at?.closest(ASKS) : e instanceof KeyboardEvent && e.key === "Enter" && !!at?.matches(".input");
    });
    // Kept only: a change of the height alone fits nothing and moves nothing. The browser shows the field itself when a keyboard opens.
    on(["resize", "scroll"], (place) => {
      if (!fitted()) return;
      if (Math.abs(scrollY - place.scroll) > 1) place.short = 0;
      [place.screen, place.scroll] = [innerHeight, scrollY];
    });
    always(["resize", "scroll", "focusin"], () => {
      if (fitted() || focusedIn(root)?.id !== field.id) this.seeField();
    });
    this.hold();
  }

  /** Before anything of the page is measured or changed: it is as high as it was. */
  hold(): void {
    if (!this.place) return;
    this.root.style.minHeight = `${this.place.height}px`;
    // The browser's own way to do this is not in every browser, and would add to what is done here.
    this.root.style.setProperty("overflow-anchor", "none");
  }

  /**
   * The page is fitted: what was held in its place is there again. `moved`: the window or the text
   * size changed, so the browser may have scrolled the page before it was held.
   */
  restore(moved: boolean): void {
    const { root, place } = this;
    const from = moved && place ? place.scroll : scrollY;
    root.style.removeProperty("min-height");
    root.style.setProperty("overflow-anchor", "none");
    const parts = partsOf(root);
    const title = titleOf(root);
    const showField = this.wantsField();
    let to = from;
    // At its top a page stays there, but for what is under the finger.
    if (place?.title === title && (from > 0 || place.down)) {
      const shown = place.parts.filter((p) => shows(place, p, from));
      // What was pressed or typed in last, when any of it shows; else the first that starts on the screen.
      for (const p of [...shown.filter((s) => s.name === place.touched), ...shown.filter((s) => s.y > from - 1)]) {
        const now = parts.find((o) => o.at === p.at) ?? parts.find((o) => o.name === p.name);
        if (!now?.height) continue;
        to = now.y - Math.min(p.y - from - place.short, Math.max(0, innerHeight - now.height));
        break;
      }
    }
    if (Math.abs(to - scrollY) > 0.5) scrollTo({ top: to, behavior: "instant" });
    const short = to - scrollY > 1 && !showField ? to - scrollY : 0;
    if (showField) this.showField();
    const { touched = "", down = false, scrolling = false, asked = false } = place ?? {};
    this.seeField();
    this.place = last = { root, title, height: root.offsetHeight, screen: innerHeight, parts, touched, down, scrolling, asked, scroll: scrollY, short };
  }

  /** Keeps whether any of the field that has the focus is on the screen. */
  private seeField(): void {
    const at = focusedIn(this.root);
    const box = at?.getBoundingClientRect();
    field = { id: at?.id ?? "", showed: !!box && box.bottom > 1 && box.top < innerHeight };
  }

  /** Whether the page moves for that field: some of it showed, or the rider asked. Never while a finger is down. */
  private wantsField(): boolean {
    const { place } = this;
    return !place?.down && !place?.scrolling && (!!place?.asked || field.showed);
  }

  /** The field that has the focus is on the screen, with what is wrong with it where both have room. */
  private showField(): void {
    const at = focusedIn(this.root);
    // The browser's own way: it knows what a keyboard covers. The field comes last, so it wins.
    for (const e of [at?.parentElement?.querySelector(".err-line"), at]) e?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  }

  /** The page is at the ordinary text size and has nothing to fit there, so nothing of this is needed. */
  release(): void {
    for (const p of ["min-height", "overflow-anchor"]) this.root.style.removeProperty(p);
    // It was larger until now.
    if (this.place && this.wantsField()) this.showField();
    this.seeField();
    this.place = last = null;
  }
}
