// Runs the packaged app and writes what it says of itself (packaging/report.ts). check-package.ts puts
// this file into its own unpacked copy of a package and makes it that copy's entry point; no archive
// carries it, so a released app has no switch and no setting that asks for this report. What it needs
// to know is in package-check.json in the data folder, because a package takes no variable for it.
/* global require, setTimeout, fetch */
/* eslint-disable @typescript-eslint/no-require-imports */
const dns = require("node:dns");
const { readFileSync, renameSync, writeFileSync } = require("node:fs");
const inspector = require("node:inspector");
const { Socket } = require("node:net");
const { basename, join } = require("node:path");
const { pathToFileURL } = require("node:url");
const processesWith = require("./children.cjs");
const { app, BrowserWindow, safeStorage, session, shell } = require("electron");

const ask = JSON.parse(readFileSync(join(app.getPath("userData"), "package-check.json"), "utf8"));
const atStart = Object.keys(process.env);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// No browser starts from a check.
shell.openExternal = async () => undefined;

// Every host that this process asks for or connects to; the framework's own network is in its log.
const hosts = new Set();
const lookup = dns.lookup;
dns.lookup = (host, ...rest) => {
  hosts.add(host);
  return lookup(host, ...rest);
};
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const [to] = Array.isArray(args[0]) ? args[0] : args;
  if (to && typeof to === "object" && to.path == null) hosts.add(to.host ?? "localhost");
  return connect.apply(this, args);
};
app.commandLine.appendSwitch("log-net-log", ask.network);

async function classList() {
  for (;;) {
    const page = BrowserWindow.getAllWindows()[0]?.webContents;
    if (page && !page.isLoading() && page.getURL() === ask.pages[0]) return page;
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

/** The page's styles and fonts are read from the app's archive: [loaded, all]. */
const fonts = (page) => page.executeJavaScript("Promise.allSettled([...document.fonts].map((f) => f.load())).then((all) => [all.filter((f) => f.status === 'fulfilled').length, all.length])");

/** Which of these open: an address, or the path of a file in the app's archive, which is opened as a file. */
async function opened(page, names) {
  const out = [];
  for (const name of names) {
    const address = name.includes("://") ? name : pathToFileURL(join(app.getAppPath(), name)).href;
    const answer = await page.loadURL(address).then(() => "opened", (e) => e.code ?? String(e));
    out.push([name, answer]);
  }
  return out;
}

/**
 * What pairing ends with, as the app was started. A system with no keychain refuses before anything is sent,
 * so it is given one for this one attempt; nothing is kept in it, because the check's server gives no pairing.
 */
async function pairAsStarted(call) {
  const { isEncryptionAvailable, getSelectedStorageBackend } = safeStorage;
  if (!keychain()) {
    safeStorage.isEncryptionAvailable = () => true;
    safeStorage.getSelectedStorageBackend = () => "gnome_libsecret";
  }
  try {
    await call("startPairing");
    while ((await call("pairingState")).state === "starting") await wait(100);
    const { state, message } = await call("pairingState");
    return message ?? state;
  } finally {
    Object.assign(safeStorage, { isEncryptionAvailable, getSelectedStorageBackend });
  }
}

async function report() {
  const page = await classList();
  const call = (name) => page.executeJavaScript(`window.player.${name}()`);
  const pair = async (origin) => {
    process.env.PLAYER_BACKEND_ORIGIN = origin;
    const { state, message } = await call("startPairing");
    // An attempt that did start is over before the next one: the check's server answers at once.
    while ((await call("pairingState")).state === "starting") await wait(100);
    return message ?? state;
  };
  // Before the setting is touched: what the app does with the environment it was started with (check-address.ts).
  const asStarted = ask.asStarted ? await pairAsStarted(call) : undefined;
  const said = {
    asStarted,
    isPackaged: app.isPackaged,
    name: app.getName(),
    executable: basename(process.execPath),
    sandboxed: sandboxed(page),
    loopbackHttp: await pair(ask.http),
    https: await pair(ask.https),
    keychain: keychain(),
    mix: (await call("listView")).mix.state,
    versions: { app: app.getVersion(), updates: (await call("updateStatus")).current },
    args: process.argv.slice(1),
    variablesAtStart: atStart,
    variables: Object.keys(process.env),
    inspector: inspector.url() !== undefined,
    fonts: await fonts(page),
    processes: await processesWith(ask.marker),
  };
  // Last, because the class list is gone from the window then.
  said.pages = await opened(page, ask.pages);
  // The must-fail case: a request by each of the two ways, which the check has to see. The app's own session refuses one.
  if (ask.recorder) {
    await session.fromPartition("recorder").fetch("https://recorder-framework.invalid/").catch(() => undefined);
    await fetch("https://recorder-node.invalid/").catch(() => undefined);
  }
  // The framework's own services ask soon after the start, if they do.
  await wait(2000);
  return { ...said, hosts: [...hosts] };
}

require("./dist/main.cjs");
void app.whenReady().then(report).then(
  (r) => {
    writeFileSync(`${ask.report}.tmp`, JSON.stringify(r));
    // Whole or not there at all: the check waits for it.
    renameSync(`${ask.report}.tmp`, ask.report);
    app.quit();
  },
  (e) => {
    console.error(e);
    app.exit(1);
  },
);
