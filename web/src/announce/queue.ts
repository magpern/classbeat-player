// What a page's one live region says, and when: how long words stay in it, and what waits for it.
// Pure: no DOM, no I/O, no clock of its own. `S` is whatever the page calls the screen it is on.
// Words get the time they take to be read before anything replaces or empties them. What the screen
// still shows is found again when the region is free; what could be gone by then waits in a queue.
// The page decides what there is to say, in which order, and what drops what.

export const LEAST_MS = 1000;
export const LEAST_MS_PER_CHARACTER = 50;
export const MOST_LEAST_MS = 4000;
/** Words leave the region when they have been there this long. */
export const EMPTY_AFTER_MS = 10_000;

/** How long these words stay, whatever comes. */
export const leastMs = (words: string): number => Math.min(MOST_LEAST_MS, LEAST_MS + LEAST_MS_PER_CHARACTER * words.length);

export type Still<S> = (screen: S) => boolean;

/** Words to say, and whether they are still so on a screen. */
export interface Say<S> {
  readonly words: string;
  readonly still: Still<S>;
}

/** What is in the region, and since when. */
export interface There<S> extends Say<S> {
  readonly at: number;
}

export interface Waiting<S, K extends string> extends Say<S> {
  readonly kind: K;
  /** At most one item of a key waits: a newer one takes its place. */
  readonly key?: string;
  /** For the page to compare items by, such as when the press behind one was made. */
  readonly order?: number;
}

/** With `item` added, or in the place of the one with its key; the higher `order` of the two is kept. */
export function withWaiting<S, K extends string>(queue: readonly Waiting<S, K>[], item: Waiting<S, K>): readonly Waiting<S, K>[] {
  const old = item.key === undefined ? undefined : queue.find((w) => w.key === item.key);
  if (!old) return [...queue, item];
  const order = old.order === undefined ? item.order : Math.max(old.order, item.order ?? old.order);
  return queue.map((w) => (w === old ? { ...item, order } : w));
}

/** The first of the kind that waits. */
export const firstOf = <S, K extends string>(queue: readonly Waiting<S, K>[], kind: K): Waiting<S, K> | undefined => queue.find((w) => w.kind === kind);

export interface Turn<S, N> {
  readonly there: There<S> | null;
  /** What to write in the region: words, "" to empty it, or null to leave it. */
  readonly words: string | null;
  /** What `next` gave, when its words are written now. */
  readonly said: N | null;
}

/**
 * One look at the region: nothing while its words have not had their time; else what `next` gives;
 * else it is emptied when its words are no longer so, or have been there long enough.
 */
export function turn<S, N extends Say<S>>(there: There<S> | null, screen: S, at: number, next: () => N | null): Turn<S, N> {
  const age = there ? at - there.at : 0;
  if (there && age < leastMs(there.words)) return { there, words: null, said: null };
  const said = next();
  if (said) return { there: { words: said.words, at, still: said.still }, words: said.words, said };
  if (there && (age >= EMPTY_AFTER_MS || !there.still(screen))) return { there: null, words: "", said: null };
  return { there, words: null, said: null };
}
