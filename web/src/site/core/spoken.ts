// What the website tells a screen reader, and when (docs/design/site.md, "What a screen reader is
// told"; issue #1295). Pure: no DOM, no I/O, no clock of its own. What was told before and the
// notices now on the page go in; the words come out, or "" to empty the region, or null to leave
// it. The least time is src/announce/queue.ts's. Nothing waits in a queue: each notice is found
// again on the page, so one that has gone is never said.
import { turn } from "../../announce/queue.ts";
import type { Say, There } from "../../announce/queue.ts";

/** What needs the person, then what was done, then what is under way, then the filter's count. */
export const KINDS = ["plate", "note", "working", "count"] as const;
export type Kind = (typeof KINDS)[number];

export interface Notice {
  /**
   * Which event put it there: it goes up when the notice's cause happens again (a new failed
   * answer), not when the page draws it again. 0: a standing notice with no such cause.
   */
  readonly event: number;
  readonly kind: Kind;
  readonly words: string;
}

export interface Screen {
  readonly at: number;
  readonly notices: readonly Notice[];
}

export interface Told {
  readonly there: There<Screen> | null;
  /** The notices on the page that were told, or were there when it was opened. */
  readonly said: readonly string[];
}

/** A plate's or a note's words: its head, then its detail. */
export const noticeWords = (head: string, detail: string): string => (!detail ? head : /[.!?…]$/.test(head) ? `${head} ${detail}` : `${head}. ${detail}`);

const keyOf = (n: Notice): string => `${n.kind} ${n.event} ${n.words}`;
const there = (s: Screen, key: string): boolean => s.notices.some((n) => keyOf(n) === key);

/** The page as it was opened: its notices are not said. */
export const opened = (s: Screen): Told => ({ there: null, said: s.notices.map(keyOf) });

interface Next extends Say<Screen> {
  readonly key: string;
}

function next(said: readonly string[], s: Screen): Next | null {
  for (const kind of KINDS) {
    const n = s.notices.find((x) => x.kind === kind && x.words !== "" && !said.includes(keyOf(x)));
    if (n) return { words: n.words, key: keyOf(n), still: (now) => there(now, keyOf(n)) };
  }
  return null;
}

export interface Spoken {
  readonly told: Told;
  readonly words: string | null;
}

/** What to do with the region for the page now, after what was told before. */
export function tell(before: Told, screen: Screen): Spoken {
  // A notice that has gone is forgotten.
  const said = before.said.filter((key) => there(screen, key));
  const r = turn(before.there, screen, screen.at, () => next(said, screen));
  return { told: { there: r.there, said: r.said ? [...said, r.said.key] : said }, words: r.words };
}
