// The lost-result check, pure: it counts, per test file, the tests the runner saw registered
// against the results it saw reported, and says which file is short. A test file that reports
// nothing, or fewer results than it registered, is a failure of the run (issue #1163): a result
// lost on the way to the report must never pass silently. It also names a file that has reported
// every test it registered and still has not ended: a timer or socket its tests left open, which
// the runner no longer hides now that nothing forces the process to exit. No I/O here; the
// reporter feeds it events and the clock.

export interface RunEvent {
  type: string;
  data?: { file?: string; name?: string; nesting?: number };
}

interface FileCount {
  registered: number;
  reported: number;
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
      count = { registered: 0, reported: 0, started: false, ended: false, lastEventAt: now };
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
    else if (event.type === 'test:pass' || event.type === 'test:fail') count.reported += 1;
  }

  /** One line per file that is short: no tests at all, or fewer results than registered tests. */
  problems(label: (file: string) => string = (file) => file): string[] {
    const lines: string[] = [];
    for (const [file, { registered, reported }] of this.files) {
      if (registered === 0) lines.push(`${label(file)}: no test was registered or reported`);
      else if (reported !== registered) {
        lines.push(`${label(file)}: ${registered} tests registered, ${reported} reported`);
      }
    }
    return lines;
  }

  /**
   * Files that started, have reported every test they registered, and have said nothing for
   * `quietMs` without ending: something their tests left open keeps the process alive.
   */
  stuck(now: number, quietMs: number, label: (file: string) => string = (file) => file): string[] {
    const lines: string[] = [];
    for (const [file, c] of this.files) {
      if (!c.started || c.ended || c.reported !== c.registered || now - c.lastEventAt < quietMs) continue;
      lines.push(`${label(file)}: every test reported, but the file did not end within ${quietMs / 1000} s; a timer, socket or process its tests left open keeps it alive`);
    }
    return lines;
  }
}
