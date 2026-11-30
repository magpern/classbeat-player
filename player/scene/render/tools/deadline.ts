// A bound on every stage of the shots run (#1104). Playwright's evaluate, a page's own requestAnimationFrame promise and a
// "play until done" loop have no timeout of their own, so a page that stops answering would hold the CI step until the job's
// limit. `withDeadline` fails the run with the name of what it was waiting for; `closeBounded` keeps the browser's close
// from becoming the next hang.

export class DeadlineError extends Error {
  readonly what: string;
  readonly ms: number;
  constructor(what: string, ms: number) {
    super(`timed out after ${Math.round(ms / 1000)} s waiting for: ${what}`);
    this.name = "DeadlineError";
    this.what = what;
    this.ms = ms;
  }
}

/** Resolves with `work`, or rejects with a DeadlineError naming `what` once `ms` have passed. The work is not cancelled; the caller ends the process. */
export async function withDeadline<T>(what: string, ms: number, work: Promise<T> | (() => Promise<T>)): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DeadlineError(what, ms)), ms); });
  try {
    return await Promise.race([typeof work === "function" ? work() : work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Closes without waiting longer than `ms`; a close that does not finish is reported, not waited for. */
export async function closeBounded(close: () => Promise<unknown>, ms: number): Promise<string | null> {
  try {
    await withDeadline("the browser to close", ms, close());
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
