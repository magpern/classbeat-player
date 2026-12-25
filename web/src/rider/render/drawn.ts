// What the class view draws, as one text: whatever a fit reads of the view is in it, so the view is fitted
// again when it changes and at no other time (run.ts; docs/design/rider.md, "Large text"). A part of it that
// could be left out would be no part: rider-fit-starts.test.ts has a case for each.

/** A running time: its digits stand in cells of one width, so only their number counts. */
const TIMES = ".count, .ct .val";
/** A reading: above the ordinary text size it is fitted with the widest digit (readings-fit.ts). */
const READINGS = ".rd .n";
/** What gives way in another order while its words are the same: a measure whose sensor is lost, and a detail that alone names it. */
const LOST = ".m.lost, .dt.last";

/** Every text of `parts`, in its order, and what is lost. `widest`: a reading's digits do not count. */
export function drawn(parts: readonly HTMLElement[], widest: boolean): string {
  const read = (e: Element): string => {
    const text = e.matches("[data-tier]") ? (e.textContent ?? "") : "";
    return `${e.matches(LOST) ? "lost:" : ""}${e.matches(TIMES) || (widest && e.matches(READINGS)) ? text.replace(/\d/g, "0") : text}`;
  };
  return parts.flatMap((p) => [...p.querySelectorAll(`[data-tier], ${LOST}`)].map(read)).join("|");
}
