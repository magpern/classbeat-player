// A test reporter that adds the lost-result check (test/lost-results.ts) to the run: it prints
// nothing while the run goes on, and at the end names each file that reported fewer results than it
// registered, or none, and fails the run. A file whose tests are all reported but which never
// ends (a handle its tests left open) is named and ends the run at once, instead of waiting for
// the job's own limit. It runs beside the `spec` reporter, to stderr.
import { relative } from 'node:path';
import { LostResults, type RunEvent } from './lost-results.ts';

// Quiet time before a file with every test reported is called stuck. Not a test timeout: it only
// names a file the runner would otherwise wait on for ever. Tests may set it shorter.
const QUIET_MS = Number(process.env['LOST_RESULTS_QUIET_MS'] ?? 60_000);
// Forward slashes on every system, so a line reads the same in all three CI logs.
const label = (file: string) => relative(process.cwd(), file).replaceAll('\\', '/');

export default async function* lostResultsReporter(source: AsyncIterable<RunEvent>) {
  const tally = new LostResults();
  const watchdog = setInterval(() => {
    const stuck = tally.stuck(Date.now(), QUIET_MS, label);
    if (stuck.length === 0) return;
    process.exitCode = 1;
    const text = `\nSTUCK TEST FILE: the run is stopped.\n${stuck.map((l) => `  ${l}\n`).join('')}`;
    process.stderr.write(text, () => process.exit(1));
  }, Math.min(5000, Math.max(100, QUIET_MS / 4)));
  watchdog.unref();
  try {
    for await (const event of source) tally.add(event);
  } finally {
    clearInterval(watchdog);
  }
  const problems = tally.problems(label);
  if (problems.length === 0) return;
  process.exitCode = 1;
  yield `\nLOST TEST RESULTS: the run fails, because a file did not report every test it registered.\n`;
  for (const line of problems) yield `  ${line}\n`;
}
