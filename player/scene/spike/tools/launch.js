'use strict';
// Launches the harness under Playwright's Electron support. The headless-only Chromium flags
// (no sandbox, software GL) are passed HERE, never set in the app's own windows.
// Guarded as the desktop app's e2e starts are (issue #1345): the main process runs under its network guard,
// Chromium knows only the machine itself, and an app that asked outside it fails the close, and this process.
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { _electron } = require('playwright-core');
const { OFFLINE_ARGS } = require('../../../app/test/offline-browser.ts');

const MAIN_GUARD = path.join(__dirname, '..', '..', '..', 'app', 'test', 'e2e', 'main-netguard.ts');
const refusals = [];
const asked = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').join(', ') : '');
// A test may end its app without close() (Quit): every app's file is read once more at the end.
process.on('exit', () => {
  const all = refusals.map(asked).filter(Boolean);
  if (all.length === 0) return;
  process.stderr.write(`spike: the app asked outside the machine: ${all.join(', ')}\n`);
  process.exitCode = 1;
});

// `env` adds or overrides environment variables for the harness (for example SPIKE_GODOT_BIN).
async function launch({ size = '1920x1080', variant = 'web', startAt = 0, env = {}, autostart = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spike2-'));
  const fpsLog = path.join(dir, 'fps.log');
  const captureDir = path.join(dir, 'captures');
  const refused = path.join(dir, 'refused.txt');
  refusals.push(refused);
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['-r', MAIN_GUARD, ...OFFLINE_ARGS, '--no-sandbox', ...(process.env.SPIKE_GLFLAGS ? process.env.SPIKE_GLFLAGS.split(' ') : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
      '--ignore-gpu-blocklist', '--user-data-dir=' + path.join(dir, 'ud'), path.join(__dirname, '..', 'harness', 'main.js')],
    env: {
      ...process.env, SPIKE_TEST: '1', SPIKE_ROOM_SIZE: size, SPIKE_VARIANT: variant, SPIKE_FPS_LOG: fpsLog, SPIKE_CAPTURE_DIR: captureDir, CLASSBEAT_TEST_REFUSED: refused,
      ...(autostart ? { SPIKE_AUTOSTART: '1' } : {}), ...(startAt ? { SPIKE_START_AT_S: String(startAt) } : {}), ...env,
    },
  });
  const close = app.close.bind(app);
  app.close = async () => {
    await close();
    if (asked(refused)) throw new Error(`spike: the app asked outside the machine: ${asked(refused)}`);
  };
  const roomPage = async () => {
    for (let i = 0; i < 100; i++) {
      const p = app.windows().find((w) => w.url().includes('room.html'));
      if (p) return p;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('room window not found');
  };
  return { app, fpsLog, captureDir, roomPage };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Waits (polling in the main process) until `cond` (a string of JS run there) is truthy.
async function until(app, cond, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await app.evaluate((_e, c) => (0, eval)(c), cond)) return true; // eslint-disable-line no-eval
    await sleep(100);
  }
  throw new Error(`timed out waiting for: ${cond}`);
}

module.exports = { launch, sleep, until };
