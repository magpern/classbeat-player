// The states of the one resend after a busy answer (ADR 0002, section 10; #1038): the first answer
// is busy, the resend is held, so a shot shows the waiting state through the wait and the resend.
import type { Page } from "playwright-core";
import type { Reply } from "./site-fake.ts";

/** The backend's busy answer: `Retry-After` of one second, so the page sends once more. */
export const BUSY: Reply = { status: 429, body: { error: "too_many_requests" }, headers: { "Retry-After": "1" } };

/** The busy answer, then the resend held until the shot is taken. */
export const BUSY_THEN_HELD: readonly Reply[] = [BUSY, { status: 200, hold: true }];

/** Runs `start`, then waits until `path` (under /api/site/) has been sent a second time: the resend. */
export const thenResent = (start: (page: Page) => Promise<void>, path: string) => async (page: Page): Promise<void> => {
  let n = 0;
  const resent = page.waitForRequest((r) => new URL(r.url()).pathname === `/api/site/${path}` && ++n === 2, { timeout: 10000 });
  await start(page);
  await resent;
};
