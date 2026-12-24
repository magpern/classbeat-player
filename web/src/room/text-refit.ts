// A change of the system's text size reaches a page that is running in Android's web view as
// another size of every text (`textZoom`), and no `resize` or font load tells of it, so what was
// fitted would stay as it was until the next redraw (issue #1275). So a view holds one unseen
// space in a fixed size and face: its box follows the text size and nothing else, and the view fits
// again when that box changes. Fitting never changes the box, so it cannot call itself.
import { el } from "./dom.ts";

const UNSEEN = { position: "absolute", top: "0", left: "0", visibility: "hidden", "pointer-events": "none", "white-space": "pre", font: "100px/normal monospace" };

export interface TextSizeRefit {
  /** The view's fit calls this first: what it measures is at the text size of this moment. */
  fitted(): void;
  /** How large the text is drawn now, as a share of its ordinary size: 1, or 2 at 200 %. */
  scale(): number;
  /** Call this when the view is done with. */
  release(): void;
}

/**
 * Calls `fit` whenever the text size is no longer the one the view was last fitted in, while `view`
 * is on the page. That includes the observer's first call, so a change between a view's drawing and
 * its first rendering step is not missed, and an ordinary first drawing is not fitted again. The view
 * gets one more child, out of the layout.
 */
export function fitAgainOnTextSize(view: Element, fit: () => void): TextSizeRefit {
  if (typeof ResizeObserver !== "function") return { fitted: () => undefined, scale: () => 1, release: () => undefined };
  const space = el("span", { text: "\u00a0", style: UNSEEN });
  space.setAttribute("aria-hidden", "true");
  view.append(space);
  /** Off the page the space has no box: "". */
  const box = (): string => (space.isConnected ? `${space.offsetWidth} ${space.offsetHeight}` : "");
  /** The box at the size the view was last fitted in; "" while it has not been fitted on the page. */
  let size = "";
  const watch = new ResizeObserver(() => {
    const now = box();
    // Off the page there is no change of the text.
    if (!now || now === size) return;
    size = now;
    fit();
  });
  watch.observe(space);
  const scale = (): number => (space.isConnected ? parseFloat(getComputedStyle(space).fontSize) / 100 || 1 : 1);
  return { fitted: () => void (size = box()), scale, release: () => watch.disconnect() };
}
