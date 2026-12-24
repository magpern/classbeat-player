// A page that the browser brings back (Back and Forward may keep a page as it was left) is drawn
// again as if it had just been loaded (docs/design/site.md, "A page that the browser brings back").
// The page is hidden as it is left, so what the browser keeps shows nothing, and no answer still
// under way reaches the page that comes back (core/page-life.ts). It is shown again once `again` has
// put a new page in the old one's place; if that fails, the page is loaded anew, never left hidden.
import { endLife } from "../core/page-life.ts";

/**
 * `again` draws the page as it is before anything was asked, and asks. Called each time the page is
 * shown again after it was left. `left`, if given, clears what hiding does not, as the page is left.
 */
export function onBroughtBack(again: () => void, left?: () => void): void {
  const root = document.documentElement;
  let away = false;
  window.addEventListener("pagehide", () => {
    away = true;
    endLife();
    root.style.visibility = "hidden";
    left?.();
  });
  window.addEventListener("pageshow", () => {
    // The first one follows the load, and nothing was left.
    if (!away) return;
    away = false;
    try {
      again();
      root.style.visibility = "";
    } catch {
      location.reload();
    }
  });
}

/** Runs `again` with the new `main` as tall as the old one until its content is in, so the scroll place holds. */
export function inPlace(again: () => void): void {
  const height = document.querySelector<HTMLElement>("main")?.offsetHeight ?? 0;
  again();
  const main = document.querySelector<HTMLElement>("main");
  if (!main) return;
  main.style.minHeight = `${height}px`;
  new MutationObserver((_, seen) => {
    seen.disconnect();
    main.style.minHeight = "";
  }).observe(main, { childList: true });
}
