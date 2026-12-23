// A test reporter that adds the lost-result check (test/lost-results.ts) to the run: at the end it
// names each file that reported fewer results than it registered, or no test, and fails the run.
// While a file is open and nothing has been reported for it for a while, it prints one line naming
// it, so that the log of a run that hangs (and is ended by the CI job's time limit) says where. That
// line never changes the exit code and nothing is stopped. It runs beside the `spec` reporter.
import { relative } from 'node:path';
import { LostResults, type RunEvent } from './lost-results.ts';

// How long a file is silent before it is named, and how often after that. Tests may set it shorter.
const QUIET_MS = Number(process.env['LOST_RESULTS_QUIET_MS'] ?? 60_000);
// A run narrowed on the command line may leave a file with no test to run.
const FILTERS = ['--test-only', '--test-name-pattern', '--test-skip-pattern'];
const filtered = [...process.execArgv, ...process.argv].some((arg) => FILTERS.some((f) => arg.startsWith(f)));
// Forward slashes on every system, so a line reads the same in all three CI logs.
const label = (file: string) => relative(process.cwd(), file).replaceAll('\\', '/');

export default async function* lostResultsReporter(source: AsyncIterable<RunEvent>) {
  const tally = new LostResults();
  let said = 0;
  const notice = setInterval(() => {
    const now = Date.now();
    const open = tally.quiet(now, QUIET_MS, label);
    if (open.length === 0 || now - said < QUIET_MS) return;
    said = now;
    process.stderr.write(`Still running, nothing reported for ${QUIET_MS / 1000} s: ${open.join(', ')}\n`);
  }, Math.min(5000, Math.max(100, QUIET_MS / 4)));
  notice.unref();
  try {
    for await (const event of source) tally.add(event);
  } finally {
    clearInterval(notice);
  }
  const problems = tally.problems(label, filtered);
  if (problems.length === 0) return;
  process.exitCode = 1;
  yield `\nLOST TEST RESULTS: the run fails, because a file did not report every test it registered.\n`;
  for (const line of problems) yield `  ${line}\n`;
}
