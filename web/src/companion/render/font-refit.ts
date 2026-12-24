// A fitting step measured while a font is still on its way was measured in the fallback face, and
// nothing draws the view again for a font that arrives (issue #1176). So the view fits again each
// time the browser has finished loading fonts. Nothing waits: the view is drawn at once, and a font
// that never answers leaves the fallback on screen, which is what was measured.

/**
 * Calls `fit` after each finished font load while `view` is on the page. The page calls what this
 * returns when it replaces the view; a view that left without that is let go at the next load.
 */
export function fitAgainOnFonts(view: Element, fit: () => void): () => void {
  const fonts = document.fonts;
  const letGo = (): void => fonts.removeEventListener("loadingdone", again);
  const again = (): void => {
    if (view.isConnected) fit();
    else letGo();
  };
  fonts.addEventListener("loadingdone", again);
  return letGo;
}

/** Calls `fit` once the fonts now on their way are in; nothing to do when none is. */
export function fitOnceFontsIn(fit: () => void): void {
  if (document.fonts.status === "loading") void document.fonts.ready.then(fit);
}
