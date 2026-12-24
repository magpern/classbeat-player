// The page's one live region (docs/design/companion.md, "What a screen reader is told"): in the
// document from the start, and only its text is written. The visible texts are not live regions, so
// nothing is told twice.

/** Writes `words`, or empties with "". The same words again get a trailing space, so they are a change and are read. */
export function say(region: HTMLElement, words: string): void {
  region.textContent = words !== "" && region.textContent === words ? `${words}\u00a0` : words;
}
