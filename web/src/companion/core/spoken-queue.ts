// How long words stay in the live region, and what waits for it (spoken.ts). Pure. Words get the
// time they take to be read before anything replaces or empties them. What the screen still shows
// is found again when the region is free; what could be gone by then waits here: the end of the
// class, every refusal and missing answer, and the latest change of status.
import type { Screen } from "./spoken.ts";

export const LEAST_MS = 1000;
export const LEAST_MS_PER_CHARACTER = 50;
export const MOST_LEAST_MS = 4000;

/** How long these words stay, whatever comes. */
export const leastMs = (words: string): number => Math.min(MOST_LEAST_MS, LEAST_MS + LEAST_MS_PER_CHARACTER * words.length);

export type Still = (s: Screen) => boolean;

export interface Waiting {
  /** "end" and "refusal" are always said; "status" only while it is so. */
  readonly kind: "end" | "refusal" | "status";
  readonly words: string;
  readonly still: Still;
}

/** With `item` added. A newer status takes the place of one that waits. */
export const withWaiting = (queue: readonly Waiting[], item: Waiting): readonly Waiting[] =>
  [...(item.kind === "status" ? withoutStatus(queue) : queue), item];

export const withoutStatus = (queue: readonly Waiting[]): readonly Waiting[] => queue.filter((w) => w.kind !== "status");

/** The first of the kind that waits. */
export const firstOf = (queue: readonly Waiting[], kind: Waiting["kind"]): Waiting | undefined => queue.find((w) => w.kind === kind);
