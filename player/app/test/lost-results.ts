// The lost-result check, pure: it counts, per test file, the tests the runner saw registered
// against the results it saw reported, and says which file is short. A test file that reports
// nothing, or fewer results than it registered, is a failure of the run (issue #1163): a result
// lost on the way to the report must never pass silently. No I/O here; the reporter feeds it.

export interface RunEvent {
  type: string;
  data?: { file?: string; name?: string; nesting?: number };
}

interface FileCount {
  registered: number;
  reported: number;
}

/** The runner's own entry for a file: nesting 0, named by the file's path (relative to where it ran). */
export function isFileEntry(data: NonNullable<RunEvent['data']>): boolean {
  if (data.nesting !== 0 || data.file === undefined || data.name === undefined) return false;
  const file = data.file.replaceAll('\\', '/');
  const name = data.name.replaceAll('\\', '/');
  return file === name || file.endsWith(`/${name}`);
}

export class LostResults {
  private readonly files = new Map<string, FileCount>();

  add(event: RunEvent): void {
    const data = event.data;
    if (data?.file === undefined) return;
    const counted = ['test:enqueue', 'test:pass', 'test:fail'].includes(event.type);
    // The file's own entry (named after the file) is the runner's, not a test the file registered.
    if (!counted || isFileEntry(data)) return;
    const count = this.files.get(data.file) ?? { registered: 0, reported: 0 };
    if (event.type === 'test:enqueue') count.registered += 1;
    else count.reported += 1;
    this.files.set(data.file, count);
  }

  /** Marks a file the runner started, so one that registers no test at all is still counted. */
  seen(file: string): void {
    if (!this.files.has(file)) this.files.set(file, { registered: 0, reported: 0 });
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
}
