// The lost-result check (issue #1163): a test file that reports fewer tests than it registered,
// or none, fails the run, and the test scripts no longer force the process to exit.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { LostResults, type RunEvent } from '../lost-results.ts';

const appDir = join(import.meta.dirname, '..', '..');
const FILE = '/app/test/unit/a.test.ts';

const ev = (type: string, name: string, nesting = 0): RunEvent => ({
  type,
  data: { file: FILE, name, nesting },
});
const fileEntry = ev('test:enqueue', 'test/unit/a.test.ts');

function tally(events: RunEvent[]): LostResults {
  const t = new LostResults();
  for (const e of events) t.add(e);
  return t;
}

test('a file that reported every test it registered is clean, nested tests and skips included', () => {
  const t = tally([
    fileEntry,
    ev('test:enqueue', 'a'),
    ev('test:enqueue', 'd'),
    ev('test:pass', 'a'),
    ev('test:enqueue', 'b', 1),
    ev('test:enqueue', 'c', 1),
    ev('test:pass', 'b', 1),
    ev('test:pass', 'c', 1),
    ev('test:pass', 'd'),
  ]);
  assert.deepEqual(t.problems(), []);
});

test("a file's console output is not a second file that registered nothing", () => {
  const relativeName = { type: 'test:stdout', data: { file: 'test/unit/a.test.ts' } };
  const t = tally([fileEntry, ev('test:enqueue', 'a'), relativeName, ev('test:pass', 'a')]);
  assert.deepEqual(t.problems(), []);
});

test('a file that reported fewer results than it registered is named, with both numbers', () => {
  const t = tally([fileEntry, ev('test:enqueue', 'a'), ev('test:enqueue', 'b'), ev('test:pass', 'a')]);
  assert.deepEqual(t.problems(), [`${FILE}: 2 tests registered, 1 reported`]);
});

test('a failed test counts as reported: the failure itself fails the run elsewhere', () => {
  const t = tally([fileEntry, ev('test:enqueue', 'a'), ev('test:fail', 'a')]);
  assert.deepEqual(t.problems(), []);
});

test('a file that registered no test is named, even though the runner started it', () => {
  const t = tally([fileEntry, ev('test:dequeue', 'test/unit/a.test.ts'), ev('test:pass', 'test/unit/a.test.ts')]);
  assert.deepEqual(t.problems(), [`${FILE}: no test was registered or reported`]);
});

test('the label function lets the reporter show a short path', () => {
  const t = tally([fileEntry, ev('test:enqueue', 'a')]);
  assert.deepEqual(t.problems(() => 'a.test.ts'), ['a.test.ts: 1 tests registered, 0 reported']);
});

const dequeued = ev('test:dequeue', 'test/unit/a.test.ts');
const ended = ev('test:complete', 'test/unit/a.test.ts');

test('a suite alone is not a test; a suite skipped on purpose counts', () => {
  const suite = (skip?: boolean): RunEvent => ({
    type: 'test:pass',
    data: { file: FILE, name: 'd', nesting: 0, details: { type: 'suite' }, skip },
  });
  assert.deepEqual(tally([fileEntry, ev('test:enqueue', 'd'), suite()]).problems(), [
    `${FILE}: no test was registered or reported`,
  ]);
  assert.deepEqual(tally([fileEntry, ev('test:enqueue', 'd'), suite(true)]).problems(), []);
});

test('more results than registrations is not a loss; a filtered run may leave a file empty', () => {
  const extra = [fileEntry, ev('test:enqueue', 'd'), ev('test:fail', 'one', 1), ev('test:fail', 'd')];
  assert.deepEqual(tally(extra).problems(), []);
  const none = tally([fileEntry]);
  assert.deepEqual(none.problems(undefined, true), []);
  assert.equal(none.problems().length, 1);
});

test('a file is named as quiet only while it is open and silent, whatever its counts', () => {
  const open = new LostResults();
  for (const e of [fileEntry, dequeued, ev('test:enqueue', 'a')]) open.add(e, 1000);
  assert.deepEqual(open.quiet(1000 + 59_999, 60_000), []);
  assert.deepEqual(open.quiet(1000 + 60_000, 60_000, () => 'a.test.ts'), ['a.test.ts']);
  const done = new LostResults();
  for (const e of [fileEntry, dequeued, ev('test:pass', 'a'), ended]) done.add(e, 0);
  const queued = new LostResults();
  queued.add(fileEntry, 0);
  for (const t of [done, queued]) assert.deepEqual(t.quiet(10 ** 9, 60_000), []);
});

function run(args: string[], fixture: string, extraEnv: Record<string, string> = {}) {
  const reporters = [
    '--test-reporter=spec', '--test-reporter-destination=stdout',
    '--test-reporter=./test/lost-results-reporter.ts', '--test-reporter-destination=stderr',
  ];
  // This file itself runs under the test runner; a nested runner must not take it for its parent.
  const env = { ...process.env, ...extraEnv };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--test', ...reporters, ...args, `test/fixtures/lost-results/${fixture}`],
    { cwd: appDir, encoding: 'utf8', env, timeout: 30_000 },
  );
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('the reporter fails a run whose file registered no test, and names the file', () => {
  const r = run([], 'none.mjs');
  assert.equal(r.code, 1);
  assert.match(r.err, /test\/fixtures\/lost-results\/none\.mjs: no test was registered or reported/);
});

test('the reporter leaves a complete run alone', () => {
  const r = run([], 'many.mjs');
  assert.equal(r.code, 0);
  assert.equal(r.err, '');
  assert.match(r.out, /tests 80/);
});

test('a run cut short by --test-force-exit is never silent: fewer reported tests mean a failed run', () => {
  for (let i = 0; i < 6; i++) {
    const r = run(['--test-force-exit'], 'many.mjs');
    const reported = Number(/tests (\d+)/.exec(r.out)?.[1] ?? 0);
    if (reported < 80) {
      assert.equal(r.code, 1, `reported ${reported} of 80 yet the run passed`);
      assert.match(r.err, /many\.mjs: 80 tests registered/);
    } else {
      assert.equal(r.code, 0);
    }
  }
});

test('a file that leaves a timer running is named while the run waits for it, and nothing is stopped', () => {
  const started = Date.now();
  const r = run([], 'leaks.mjs', { LOST_RESULTS_QUIET_MS: '800' });
  assert.equal(r.code, 0, 'the line does not change the exit code');
  assert.match(r.err, /^Still running, nothing reported for 0\.8 s: test\/fixtures\/lost-results\/leaks\.mjs$/m);
  assert.ok((r.err.match(/Still running/g)?.length ?? 0) >= 2, 'it is said again');
  // The runner waited for the file to end by itself: no process was left behind.
  assert.ok(Date.now() - started >= 4000);
});

test('a healthy file busy for longer than the quiet time passes', () => {
  const r = run([], 'busy.mjs', { LOST_RESULTS_QUIET_MS: '500' });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /pass 4/);
  assert.doesNotMatch(r.err, /LOST/);
});

test('a run filtered by name or to `only` does not fail a file with nothing to run', () => {
  for (const flag of ['--test-name-pattern=no-such-test', '--test-only', '--test-skip-pattern=.']) {
    const r = run([flag], 'named.mjs');
    assert.equal(r.code, 0, `${flag}: ${r.err}`);
    assert.equal(r.err, '', flag);
  }
});

test('a file with only an empty describe fails as a file with no tests; a skipped suite does not', () => {
  const empty = run([], 'empty-suite.mjs');
  assert.equal(empty.code, 1);
  assert.match(empty.err, /empty-suite\.mjs: no test was registered or reported/);
  const skipped = run([], 'skipped-suite.mjs');
  assert.equal(skipped.code, 0, skipped.err);
});

test("a failing suite before() fails the run with the runner's own message and no false count", () => {
  const r = run([], 'before-fails.mjs');
  assert.equal(r.code, 1);
  assert.match(r.out, /the hook failed/);
  assert.equal(r.err, '');
});

test('the test scripts do not force the process to exit, and both carry the check', () => {
  const scripts = (JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  }).scripts;
  for (const name of ['test:unit', 'test:e2e']) {
    const script = scripts[name] ?? '';
    assert.doesNotMatch(script, /force-exit/, name);
    assert.match(script, /--test-reporter=\.\/test\/lost-results-reporter\.ts/, name);
  }
});
