// Fixture for lost-results.test.ts: 80 tests that all pass, to be killed early by --test-force-exit.
// It writes to stdout and stderr, which the runner reports under another spelling of the file.
import process from 'node:process';
import { test } from 'node:test';
process.stdout.write('out\n');
process.stderr.write('err\n');
for (let i = 0; i < 80; i++) test(`t${i}`, () => {});
