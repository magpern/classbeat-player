// What the class view draws, as one text: whatever a fit reads of the view is in it, so the view is fitted
// again when it changes and at no other time (run.ts; docs/design/rider.md, "Large text").

/** A running time: its digits stand in cells of one width, so only their number counts. */
const TIMES = ".count, .ct .val";
/** A reading: above the ordinary text size it is fitted with the widest digit (readings-fit.ts). */
const READINGS = ".rd .n";
/** The classes a fit writes itself (next-rows.ts). */
const FITTED = /^fit-/;

const words = (e: Element, widest: boolean): string => {
  const text = e.textContent ?? "";
  return e.matches(TIMES) || (widest && e.matches(READINGS)) ? text.replace(/\d/g, "0") : text;
};

/** Every element of `parts` by its classes, down to the texts, with their words. `widest`: a reading's digits do not count. */
export function drawn(parts: readonly HTMLElement[], widest: boolean): string {
  const read = (e: Element): string => {
    const name = [...e.classList].filter((c) => !FITTED.test(c)).join(".");
    // A text is one thing, however it is cut up (its cells, its past lines).
    if (e.matches("[data-tier]") || e.children.length === 0) return `${name}:${words(e, widest)}`;
    return `${name}(${[...e.children].map(read).join("|")})`;
  };
  return parts.map(read).join("||");
}
