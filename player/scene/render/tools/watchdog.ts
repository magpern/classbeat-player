// A progress watchdog for the shots run (#1104). The run is slow on purpose (the last green runs took 43 to 71 minutes, shared 1 alone
// 20 to 34), so a total bound per stage would kill healthy runs. What marks a hang is that nothing finishes: no page opens, no shot
// is taken, no frame batch comes back. `progress.begin(item)` says what the run is about to wait on; the item before it has finished.
// `watch` fails a stage only when no `begin` has come for `idleMs`, and names the last item finished and the item waited on.

export class StallError extends Error {
  readonly stage: string;
  readonly lastFinished: string;
  readonly waitingOn: string;
  constructor(stage: string, idleMs: number, lastFinished: string, waitingOn: string) {
    super(`no progress for ${Math.round(idleMs / 1000)} s in ${stage}; last finished: ${lastFinished}; waiting on: ${waitingOn}`);
    this.name = "StallError";
    this.stage = stage;
    this.lastFinished = lastFinished;
    this.waitingOn = waitingOn;
  }
}

export class Watchdog {
  private finished = "(nothing yet)";
  private current = "(nothing yet)";
  private at: number;
  private readonly now: () => number;
  constructor(now: () => number = Date.now) { this.now = now; this.at = now(); }

  /** The previous item is done; `item` is what the run waits on now. */
  begin(item: string): void {
    this.finished = this.current;
    this.current = item;
    this.at = this.now();
  }

  /** Resolves with `work`, or rejects with a StallError once `idleMs` pass with no `begin`. The work is not cancelled; the caller ends the process. */
  async watch<T>(stage: string, idleMs: number, work: () => Promise<T>, checkMs = Math.min(1000, idleMs / 4)): Promise<T> {
    this.begin(`start of ${stage}`);
    let timer: NodeJS.Timeout | undefined;
    const stalled = new Promise<never>((_, reject) => {
      timer = setInterval(() => { if (this.now() - this.at >= idleMs) reject(new StallError(stage, this.now() - this.at, this.finished, this.current)); }, checkMs);
    });
    try {
      return await Promise.race([work(), stalled]);
    } finally {
      clearInterval(timer);
    }
  }
}

/** The run's one watchdog: the shot, steady and flash stages call `progress.begin` as they go. */
export const progress = new Watchdog();
