// The lost-result check, pure: it counts, per test file, the tests the runner saw registered
// against the results it saw reported, and says which file is short. A test file that reports
// no test, or fewer results than it registered, is a failure of the run (issue #1163): a result
// lost on the way to the report must never pass silently. It also says which files are still open
// and have reported nothing for a while, for a line in the log: silence alone proves nothing (a
// synchronous test reports nothing until it yields), so it is never a failure. No I/O here; the
// reporter feeds it events and the clock.

export interface RunEvent {
  type: string;
  data?: {
    file?: string;
    name?: string;
    nesting?: number;
    type?: string;
    skip?: boolean | string;
    details?: { type?: string };
  };
}

interface FileCount {
  registered: number;
  reported: number;
  /** A result for a test (not a suite), or a suite skipped on purpose. */
  hasTest: boolean;
  started: boolean;
  ended: boolean;
  lastEventAt: number;
}

/** The runner's own entry for a file: nesting 0, named by the file's path (relative to where it ran). */
export function isFileEntry(data: NonNullable<RunEvent['data']>): boolean {
  if (data.nesting !== 0 || data.file === undefined || data.name === undefined) return false;
  const file = data.file.replaceAll('\\', '/');
  const name = data.name.replaceAll('\\', '/');
  return file === name || file.endsWith(`/${name}`);
}

// The events about a test or a file. The others (a file's console output, diagnostics) are left
// out: the runner names their file by a relative path, which would count as a second, empty file.
const COUNTED = ['test:enqueue', 'test:dequeue', 'test:start', 'test:complete', 'test:pass', 'test:fail'];

export class LostResults {
  private readonly files = new Map<string, FileCount>();

  private entry(file: string, now: number): FileCount {
    let count = this.files.get(file);
    if (count === undefined) {
      count = { registered: 0, reported: 0, hasTest: false, started: false, ended: false, lastEventAt: now };
      this.files.set(file, count);
    }
    return count;
  }

  add(event: RunEvent, now: number = Date.now()): void {
    const data = event.data;
    if (data?.file === undefined || !COUNTED.includes(event.type)) return;
    const count = this.entry(data.file, now);
    count.lastEventAt = now;
    // The file's own entry (named after the file) is the runner's, not a test the file registered.
    if (isFileEntry(data)) {
      if (event.type === 'test:dequeue') count.started = true;
      if (['test:complete', 'test:pass', 'test:fail'].includes(event.type)) count.ended = true;
      return;
    }
    if (event.type === 'test:enqueue') count.registered += 1;
    else if (event.type === 'test:pass' || event.type === 'test:fail') {
      count.reported += 1;
      const suite = (data.details?.type ?? data.type) === 'suite';
      if (!suite || (data.skip !== undefined && data.skip !== false)) count.hasTest = true;
    }
  }

  /**
   * One line per file that is short: fewer results than registered tests, or no test at all. More
   * results than registrations is not a loss (a failing suite hook reports tests that never
   * registered, and fails the run itself). A filtered run may leave a file with no test to run.
   */
  problems(label: (file: string) => string = (file) => file, filtered = false): string[] {
    const lines: string[] = [];
    for (const [file, { registered, reported, hasTest }] of this.files) {
      if (reported < registered) {
        lines.push(`${label(file)}: ${registered} tests registered, ${reported} reported`);
      } else if (!hasTest && !filtered) {
        lines.push(`${label(file)}: no test was registered or reported`);
      }
    }
    return lines;
  }

  /** Files that started, have not ended, and have had nothing reported for `quietMs`. */
  quiet(now: number, quietMs: number, label: (file: string) => string = (file) => file): string[] {
    const open: string[] = [];
    for (const [file, c] of this.files) {
      if (c.started && !c.ended && now - c.lastEventAt >= quietMs) open.push(label(file));
    }
    return open;
  }
}
