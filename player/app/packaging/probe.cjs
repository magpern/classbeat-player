// Runs the packaged app and writes what it says of itself (packaging/report.ts). check-package.ts puts
// this file into its own unpacked copy of a package and makes it that copy's entry point; no archive
// carries it, so a released app has no switch and no setting that asks for this report.
/* global require, setTimeout */
/* eslint-disable @typescript-eslint/no-require-imports */
const { readFileSync, renameSync, writeFileSync } = require("node:fs");
const { basename } = require("node:path");
const { app, BrowserWindow, safeStorage, shell } = require("electron");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// No browser starts from a check.
shell.openExternal = async () => undefined;

async function classList() {
  for (;;) {
    const page = BrowserWindow.getAllWindows()[0]?.webContents;
    if (page && !page.isLoading() && page.getURL().endsWith("/dist/classlist.html")) return page;
    await wait(100);
  }
}

function sandboxed(page) {
  const pid = page.getOSProcessId();
  // Linux: a renderer in Chromium's sandbox runs under a seccomp filter (mode 2). The others: Electron says it.
  if (process.platform === "linux") return /^Seccomp:\s*2$/m.test(readFileSync(`/proc/${pid}/status`, "utf8"));
  return app.getAppMetrics().find((m) => m.pid === pid)?.sandboxed === true;
}

function keychain() {
  if (!safeStorage.isEncryptionAvailable()) return false;
  return process.platform !== "linux" || !["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend());
}

async function report() {
  const page = await classList();
  const ask = (call) => page.executeJavaScript(`window.player.${call}()`);
  const pair = async (origin) => {
    process.env.PLAYER_BACKEND_ORIGIN = origin;
    const { state, message } = await ask("startPairing");
    // An attempt that did start is over before the next one: the check's server answers at once.
    while ((await ask("pairingState")).state === "starting") await wait(100);
    return message ?? state;
  };
  return {
    isPackaged: app.isPackaged,
    name: app.getName(),
    executable: basename(process.execPath),
    sandboxed: sandboxed(page),
    loopbackHttp: await pair(process.env.PLAYER_BACKEND_ORIGIN),
    https: await pair(process.env.PACKAGE_CHECK_HTTPS),
    keychain: keychain(),
    mix: (await ask("listView")).mix.state,
    versions: { app: app.getVersion(), updates: (await ask("updateStatus")).current },
  };
}

require("./dist/main.cjs");
void app.whenReady().then(report).then(
  (r) => {
    const file = process.env.PACKAGE_CHECK_REPORT;
    writeFileSync(`${file}.tmp`, JSON.stringify(r));
    // Whole or not there at all: the check waits for it.
    renameSync(`${file}.tmp`, file);
    app.exit(0);
  },
  (e) => {
    console.error(e);
    app.exit(1);
  },
);
