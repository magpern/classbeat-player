// How small a key's word may be set (docs/design/companion.md, "The words of a key"): the text
// floors of K1, with the 5 % over them that every floored text keeps. Pure: no DOM, no I/O.

/** The tiers a key's words are in: its label is "key labels", its hint "labels and hints". */
export type WordTier = "minor" | "label";
/** The two faces of system.md, by their role. */
export type Face = "text" | "number";

/** K1: portrait and landscape shares of the viewport height, and CSS pixels, as cap height. */
const FLOORS: Readonly<Record<WordTier, readonly [number, number, number]>> = {
  minor: [0.019, 0.034, 12.5],
  label: [0.015, 0.027, 10],
};
/** Cap height of a font size: Atkinson Hyperlegible, and Big Shoulders Display. */
const CAP: Readonly<Record<Face, number>> = { text: 0.67, number: 0.8 };
const MARGIN = 1.05;

/** The smallest font size in CSS pixels that keeps a word of `tier` over its floor. */
export function minFontPx(tier: WordTier, face: Face, width: number, height: number): number {
  const [portrait, landscape, px] = FLOORS[tier];
  const share = width > height ? landscape : portrait;
  return (Math.max(share * height, px) * MARGIN) / CAP[face];
}
