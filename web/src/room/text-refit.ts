// A change of the system's text size reaches a page that is running in Android's web view as
// another size of every text (`textZoom`), and no `resize` or font load tells of it, so what was
// fitted would stay as it was until the next redraw (issue #1275). So a view holds one unseen
// space in a fixed size and face: its box follows the text size and nothing else, and the view fits
// again when that box changes. Fitting never changes the box, so it cannot call itself.
import { el } from "./dom.ts";

const UNSEEN = { position: "absolute", top: "0", left: "0", visibility: "hidden", "pointer-events": "none", "white-space": "pre", font: "100px/normal monospace" };

/**
 * Calls `fit` after each change of the text size while `view` is on the page. The view gets one more
 * child, last and out of the layout. Call what this returns when the view is done with.
 */
export function fitAgainOnTextSize(view: Element, fit: () => void): () => void {
  if (typeof ResizeObserver !== "function") return () => undefined;
  const space = el("span", { text: "\u00a0", style: UNSEEN });
  space.setAttribute("aria-hidden", "true");
  view.append(space);
  /** The box at the size the view was last fitted in; "" until it has been laid out. */
  let fitted = "";
  const watch = new ResizeObserver(() => {
    // Off the page it has no box, which is no change of the text.
    if (!space.isConnected) return;
    const size = `${space.offsetWidth} ${space.offsetHeight}`;
    if (fitted && size !== fitted) fit();
    fitted = size;
  });
  watch.observe(space);
  return () => watch.disconnect();
}
