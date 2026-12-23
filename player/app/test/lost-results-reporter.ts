// A test reporter that adds the lost-result check (test/lost-results.ts) to the run: it prints
// nothing while the run goes on, and at the end names each file that reported fewer results than it
// registered, or none, and fails the run. It runs beside the `spec` reporter, to stderr.
import { relative } from 'node:path';
import { LostResults, isFileEntry, type RunEvent } from './lost-results.ts';

export default async function* lostResultsReporter(source: AsyncIterable<RunEvent>) {
  const tally = new LostResults();
  for await (const event of source) {
    // The runner announces each file itself before its tests.
    const d = event.data;
    if (event.type === 'test:enqueue' && d?.file !== undefined && isFileEntry(d)) tally.seen(d.file);
    tally.add(event);
  }
  const problems = tally.problems((file) => relative(process.cwd(), file));
  if (problems.length === 0) return;
  process.exitCode = 1;
  yield `\nLOST TEST RESULTS: the run fails, because a file did not report every test it registered.\n`;
  for (const line of problems) yield `  ${line}\n`;
}
