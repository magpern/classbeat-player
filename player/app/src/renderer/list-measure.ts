// What the class list measures when it paints (the plate's form, the scroll to the selection) depends
// on the window's size and on its fonts: this starts the list once the fonts are in, and measures
// again when either changes (#724, #1160).

/** The longest the first paint waits for the fonts: a safety net, the paint normally follows them at once. */
export const FONT_WAIT_MS = 1000;

export interface ListMeasure {
  /** The instructor moved the selection: a late font no longer moves the list. */
  moved(): void;
  /** Runs `go` once every face has loaded or failed, or after FONT_WAIT_MS. */
  start(go: () => void): void;
}

export function listMeasure(fit: () => void, list: () => HTMLElement | null): ListMeasure {
  let moved = false;
  let started = false;
  // A wheel, a drag of the scroll bar or a touch on the list is the instructor's scroll.
  for (const type of ["wheel", "pointerdown"]) {
    document.addEventListener(type, (e) => void (moved ||= list()?.contains(e.target as Node) === true), { capture: true, passive: true });
  }
  window.addEventListener("resize", fit);

  /** A face that came after the first paint: the plate, then the scroll as a new list would have it. */
  function late(): void {
    fit();
    const box = list();
    if (box === null || moved) return;
    box.scrollTop = 0;
    box.querySelector(".sel")?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }

  return {
    moved: () => void (moved = true),
    start(go) {
      const once = (): void => {
        if (started) return;
        started = true;
        go();
      };
      setTimeout(once, FONT_WAIT_MS);
      const faces = [...document.fonts].map((f) => f.load().then(() => void (started && late())));
      void Promise.allSettled(faces).then(once);
    },
  };
}
