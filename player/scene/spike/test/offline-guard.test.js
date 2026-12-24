'use strict';
// The spike's app can fail a test (issue #1345; tools/launch.js): a name its main process asks outside the
// machine is refused before anything is sent, and closing fails with it. Needs a display, as e2e.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('refuses a name asked by the main process, and fails the close and the test process with it', { timeout: 90000 }, () => {
  // A process of its own: the refusal fails the process that started the app, which must not be this one.
  const run = spawnSync(process.execPath, ['-e', `
    const { launch } = require('./tools/launch');
    (async () => {
      const { app, roomPage } = await launch({ size: '1280x720', autostart: false });
      await roomPage();
      console.log(await app.evaluate(() => fetch('http://outside.test/').then(() => 'sent', (e) => String(e.cause?.message ?? e))));
      await app.close().catch((e) => console.log(e.message));
    })();
  `], { cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 80000 });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /netguard: .*outside\.test/);
  assert.match(run.stdout, /spike: the app asked outside the machine: .*outside\.test/);
});
