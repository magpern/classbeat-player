// A page that the browser brings back (Back and Forward may keep a page as it was left) is drawn
// again as if it had just been loaded (docs/design/site.md, "A page that the browser brings back").
// The page is hidden as it is left, so what the browser keeps shows nothing; it is shown again only
// once `again` has put a new page in the old one's place. If `again` fails, it stays hidden.

/** `again` draws the page as it is before anything was asked, and asks. Called each time the page is brought back. */
export function onBroughtBack(again: () => void): void {
  const root = document.documentElement;
  window.addEventListener("pagehide", () => {
    root.style.visibility = "hidden";
  });
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    again();
    root.style.visibility = "";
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
