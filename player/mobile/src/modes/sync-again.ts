// When the class list's page asks for a sync by itself as the app comes back to the front
// (docs/design/class-list.md, "Classes that could not be read, on the phones"). Pure.

/** Not within a minute of the last sync this page asked for, whatever started that one. */
export const SYNC_AGAIN_MS = 60_000;

/**
 * Whether to ask now: never while an ask is unanswered. The times are the wall clock's, so time spent
 * locked counts; a clock set back since the last ask counts as passed.
 */
export function maySyncAgain(now: number, asked: number, unanswered: number): boolean {
  return unanswered === 0 && (now - asked >= SYNC_AGAIN_MS || now < asked);
}
