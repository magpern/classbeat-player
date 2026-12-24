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
}

export const EMPTY_BOARD: Board = { areas: new Map(), told: opened({ at: 0, notices: [] }) };

/** `area` now shows `notices`. `quiet`: what is on it is taken as told, whatever it is. */
export function drawn(b: Board, area: string, notices: readonly Notice[], quiet = false): Board {
  const areas = new Map(b.areas).set(area, notices);
  if (b.areas.has(area) && !quiet) return { areas, told: b.told };
  const said = [...new Set([...b.told.said, ...opened({ at: 0, notices }).said])];
  return { areas, told: { ...b.told, said } };
}

/** `area` is off the page: when it is drawn again, it opens again. */
export function dropped(b: Board, area: string): Board {
  const areas = new Map(b.areas);
  areas.delete(area);
  return { areas, told: b.told };
}

/** What to write in the region now: words, "" to empty it, or null to leave it. */
export function look(b: Board, at: number): { readonly board: Board; readonly words: string | null } {
  const s = tell(b.told, { at, notices: [...b.areas.values()].flat() });
  return { board: { areas: b.areas, told: s.told }, words: s.words };
}
