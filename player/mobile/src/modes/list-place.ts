// A class list that changes order keeps the part on the screen where it is (issue #1374;
// docs/design/app.md, "Large text on the app's pages"): a renamed class takes another place, and the
// rows between its old place and its new one close up or make room by its height.

/** The shift most rows share, so that the most of them stay; of two as common the smaller. 0 with none. */
export function commonShift(shifts: readonly number[]): number {
  const rounded = shifts.map((s) => Math.round(s));
  const count = (v: number): number => rounded.filter((o) => o === v).length;
  return [...rounded].sort((a, b) => count(b) - count(a) || Math.abs(a) - Math.abs(b))[0] ?? 0;
}

/** Whether the rows of `now` that were in `was` stand in another order there. */
export function reordered(was: readonly string[], now: readonly string[]): boolean {
  const both = was.filter((id) => now.includes(id));
  return now.filter((id) => was.includes(id)).some((id, i) => id !== both[i]);
}

/**
 * Runs `draw`, which puts `rows` in another order, and scrolls a scrolled page so that the rows on the
 * screen stay. Any other change of the list is left to the page itself.
 */
export function keepingPlace(rows: Element, draw: () => void): void {
  const shown = [...rows.children].map((e) => ({ id: e.id, box: e.getBoundingClientRect() })).filter(({ box }) => box.bottom > 0 && box.top < innerHeight);
  const scrolled = scrollY > 0;
  draw();
  if (!scrolled) return;
  // After the page has fitted itself to what was drawn (large-page.ts), which it does before this runs.
  queueMicrotask(() => {
    const shifts = shown.flatMap(({ id, box }) => {
      const now = document.getElementById(id);
      return now ? [now.getBoundingClientRect().top - box.top] : [];
    });
    const by = commonShift(shifts);
    if (by !== 0) scrollBy({ top: by, behavior: "instant" });
  });
}
