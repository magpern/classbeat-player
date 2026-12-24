// Where a page is scrolled to stays where it is when the page is fitted again (large-page.ts; issue
// #1363; docs/design/rider.md, "Large text"). While it is fitted a page is shorter for a moment, and
// the browser would scroll it back for good. So the page keeps its height until it is fitted, and is
// then scrolled so that what the rider pressed last, or else the first text on the screen, is where
// it was, as far as the page's new height allows.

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
  readonly screen: number;
  readonly parts: readonly Part[];
  /** What was pressed or got the focus last, and whether the press is still under way. */
  touched: string;
  down: boolean;
  /** Where the page is scrolled to, as the browser last told. */
  scroll: number;
}

const nameOf = (e: Element): string => e.id || (e instanceof HTMLElement && e.dataset.action) || (e.textContent ?? "");
const titleOf = (root: Element): string => root.querySelector("h1")?.textContent ?? "";
const partsOf = (root: Element): Part[] =>
  [...root.querySelectorAll(PARTS)].map((e) => {
    const r = e.getBoundingClientRect();
    return { at: e, name: nameOf(e), y: r.top + scrollY, height: r.height };
  });

/** The page that was fitted last: one with the same heading that is put in its stead goes on from it. */
let last: Place | null = null;

export class PagePlace {
  private place: Place | null;
  private readonly root: HTMLElement;

  /** `root` is not on the page yet: what it takes the place of still is. */
  constructor(root: HTMLElement) {
    this.root = root;
    this.place = last?.root.isConnected && last.title === titleOf(root) ? last : null;
    const off = new AbortController();
    const on = (types: readonly string[], hear: (place: Place, e: Event) => void): void => {
      const heard = (e: Event): void => {
        if (!root.isConnected) off.abort();
        else if (this.place) hear(this.place, e);
      };
      for (const type of types) addEventListener(type, heard, { capture: true, passive: true, signal: off.signal });
    };
    on(["pointerdown", "focusin"], (place, e) => {
      const part = e.target instanceof Element ? (e.target.closest(".key, .input") ?? e.target.closest(PARTS)) : null;
      place.touched = part ? nameOf(part) : "";
      place.down ||= e.type === "pointerdown";
    });
    on(["pointerup", "pointercancel"], (place) => void (place.down = false));
    on(["scroll"], (place) => void (place.scroll = scrollY));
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
    let to = from;
    // At its top a page stays there, but for what is under the finger.
    if (place?.title === title && (from > 0 || place.down)) {
      const seen = place.parts.filter((p) => p.height > 0 && p.y > from - 1 && p.y < from + place.screen);
      for (const p of [...seen.filter((s) => s.name === place.touched), ...seen]) {
        const now = parts.find((o) => o.at === p.at) ?? parts.find((o) => o.name === p.name);
        if (!now?.height) continue;
        to = now.y - Math.min(p.y - from, Math.max(0, innerHeight - now.height));
        break;
      }
    }
    if (Math.abs(to - scrollY) > 0.5) scrollTo({ top: to, behavior: "instant" });
    this.place = last = { root, title, height: root.offsetHeight, screen: innerHeight, parts, touched: place?.touched ?? "", down: place?.down ?? false, scroll: scrollY };
  }

  /** The page is at the ordinary text size, where nothing of this is needed. */
  release(): void {
    for (const p of ["min-height", "overflow-anchor"]) this.root.style.removeProperty(p);
    this.place = last = null;
  }
}
