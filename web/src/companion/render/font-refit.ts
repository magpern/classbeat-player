// A fitting step measured while a font is still on its way was measured in the fallback face, and
// nothing draws the view again for a font that arrives (issue #1176). So the view fits again each
// time the browser has finished loading fonts. Nothing waits: the view is drawn at once, and a font
// that never answers leaves the fallback on screen, which is what was measured.

/** Calls `fit` after each finished font load while `view` is on the page; the next one after it has left lets it go. */
export function fitAgainOnFonts(view: Element, fit: () => void): void {
  const fonts = document.fonts;
  const again = (): void => {
    if (view.isConnected) fit();
    else fonts.removeEventListener("loadingdone", again);
  };
  fonts.addEventListener("loadingdone", again);
}
