// What a page of the apps tells a screen reader, and when (docs/design/class-list.md, "What a screen
// reader is told"; issue #1295). Pure: no DOM, no I/O, no clock of its own. A page is made of areas
// that are drawn from separate answers; each gives its notices, and the website's rule says which
// words are next (web/src/site/core/spoken.ts, over web/src/announce/queue.ts). What an area shows
// when it is first drawn is the state the page opens on: it is not said.
import { noticeWords, opened, tell } from "../../../../../web/src/site/core/spoken.ts";
import type { Kind, Notice, Told } from "../../../../../web/src/site/core/spoken.ts";

export { noticeWords };
export type { Notice };

/** A notice; none where there are no words. */
export const notice = (kind: Kind, words: string | null, event = 0): Notice[] => (words ? [{ kind, words, event }] : []);

export interface Board {
  readonly areas: ReadonlyMap<string, readonly Notice[]>;
  readonly told: Told;
  /** Areas of a page that is out of sight: what they are given is taken as told. */
  readonly muted: ReadonlySet<string>;
}

export const EMPTY_BOARD: Board = { areas: new Map(), told: opened({ at: 0, notices: [] }), muted: new Set() };

/** `area` now shows `notices`. `quiet`: what is on it is taken as told, whatever it is. */
export function drawn(b: Board, area: string, notices: readonly Notice[], quiet = false): Board {
  const areas = new Map(b.areas).set(area, notices);
  if (b.areas.has(area) && !quiet && !b.muted.has(area)) return { ...b, areas };
  return { ...b, areas, told: taken(b.told, notices) };
}

const taken = (told: Told, notices: readonly Notice[]): Told => ({ ...told, said: [...new Set([...told.said, ...opened({ at: 0, notices }).said])] });

/**
 * The areas now out of sight, in place of those before. What they hold, and what they are given while
 * they are, is never said, then or when they are back.
 */
export function muted(b: Board, areas: readonly string[]): Board {
  return { ...b, muted: new Set(areas), told: taken(b.told, areas.flatMap((a) => b.areas.get(a) ?? [])) };
}

/** `area` is off the page: when it is drawn again, it opens again. */
export function dropped(b: Board, area: string): Board {
  const areas = new Map(b.areas);
  areas.delete(area);
  return { ...b, areas };
}

/** What to write in the region now: words, "" to empty it, or null to leave it. */
export function look(b: Board, at: number): { readonly board: Board; readonly words: string | null } {
  const s = tell(b.told, { at, notices: [...b.areas.values()].flat() });
  return { board: { ...b, told: s.told }, words: s.words };
}
