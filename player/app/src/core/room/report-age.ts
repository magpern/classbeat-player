// How old a report from the room window's audio is when the shell gets to it (#1101, #1103). Pure.
// The room stamps each report with when it read the position (`Date.now()`: the room and the shell
// share a machine and that clock), and a busy shell may handle a queued report late. Both the mix
// (main/mix/mix-player.ts) and the local files (main/local/local-player.ts) age a playing report's
// position by that wait, and drop a report too old to say where the music is now.

/** A report read longer ago than this says nothing about where the music is: it is dropped, not aged. */
export const MAX_REPORT_AGE_MS = 15_000;

/** A report's `sentAt` as the room sends it: the system clock's ms, a safe integer of at least 1. */
export const isSentAt = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;

/**
 * How long ago the room read the report, in ms, as seen at `now` (the shell's `Date.now()`), or null when
 * that is longer than MAX_REPORT_AGE_MS. Never negative: a report "from the future" (the clock was set back,
 * or two reads straddle a tick) counts as just read.
 */
export function reportAge(now: number, sentAt: number): number | null {
  const age = Math.max(0, now - sentAt);
  return age > MAX_REPORT_AGE_MS ? null : age;
}
