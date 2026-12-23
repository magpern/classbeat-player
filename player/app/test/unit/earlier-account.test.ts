// A computer paired to another account (#1139): everything stored for the earlier one goes at once, a
// class in progress goes on to its end, and a stop part-way is finished at the next start. Through the
// shell's own setup modules (pairing, sync, music files, Swedebeat, live), with a stand-in for Electron,
// a temporary data folder, a fake server behind `fetch` and `WebSocket`, and mocked timers. No network,
// no real account.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, mock, test } from "node:test";
import { MIX_DISABLED } from "../../src/core/mix/view.ts";
import type { Snapshot } from "../../src/core/snapshot.ts";
import { accountForClass, watchClassAccount } from "../../src/main/class-account.ts";
import { createController } from "../../src/main/controller.ts";
import type { Controller } from "../../src/main/controller.ts";
import type { LiveService } from "../../src/main/live/live-service.ts";
import { createLocalPlayer } from "../../src/main/local/local-player.ts";
import { createLocalPlays } from "../../src/main/local/local-plays.ts";
import type { LocalPlays } from "../../src/main/local/local-plays.ts";
import { createMixPlayer } from "../../src/main/mix/mix-player.ts";
import { createPlays } from "../../src/main/mix/plays.ts";
import type { Plays } from "../../src/main/mix/plays.ts";
import { keychainVault } from "../../src/main/mix/vault.ts";
import { INDEX_DIR, indexStore } from "../../src/main/music-files/index-store.ts";
import { keychainStore } from "../../src/main/pairing/keychain.ts";
import type { PairingService } from "../../src/main/pairing/service.ts";
import { parseRecord, recordText } from "../../src/core/pairing/record.ts";
import { WIPE_FILE } from "../../src/main/sync/cache.ts";
import { accountKey, credentialOf } from "../../src/main/sync/link.ts";
import type { SyncService } from "../../src/main/sync/service.ts";
import { loadExample } from "./fixtures.ts";
import { fakeSafe } from "./mix-fakes.ts";
import { ANN_ID, BOB_ID, newToken, ORIGIN, PAGE, USER_CODE } from "./pairing-tokens.ts";
import { changeOf, classBody, document, ID_A, page } from "./sync-fixtures.ts";

const EMAIL = "studio@example.test";
const ANN = accountKey(ORIGIN, ANN_ID);
const BOB = accountKey(ORIGIN, BOB_ID);
const HOST = ["cbp", "hst", "h".repeat(43)].join("_");
const LOCAL = loadExample(join("valid", "class-local-files.json"));
const MIX = loadExample(join("valid", "class-swedebeat-mix-no-offset-exact-fit.json"));

let data: string;
const safe = fakeSafe();
/** While true, the keychain encrypts nothing. */
let refuse: boolean;
const electron = {
  app: { getPath: (n: string) => (n === "userData" ? data : assert.fail(n)), getVersion: () => "0", isPackaged: true, commandLine: { hasSwitch: () => false } },
  safeStorage: { ...safe, encryptString: (t: string) => (refuse ? assert.fail("locked") : safe.encryptString(t)) },
  shell: { openExternal: async () => undefined },
  dialog: { showOpenDialog: () => assert.fail("no folder is asked for") },
  screen: { getAllDisplays: () => [1, 2], on: () => undefined },
};
(globalThis as unknown as { __electron: typeof electron }).__electron = electron;
registerHooks({
  resolve: (name, context, next) =>
    name === "electron" ? { url: "data:text/javascript,export const { app, safeStorage, shell, dialog, screen } = globalThis.__electron;", format: "module", shortCircuit: true } : next(name, context),
});
const { ORIGIN_SETTING, setupPairing } = await import("../../src/main/pairing/setup.ts");
const { CACHE_DIR, setupSync } = await import("../../src/main/sync/setup.ts");
const { setupMusicFiles } = await import("../../src/main/music-files/setup.ts");
const { setupMix } = await import("../../src/main/mix/setup.ts");
const { setupLive } = await import("../../src/main/live/setup.ts");

/** The fake server: whose each token is, its class, and whether it ran out; what the next pairing gives. */
interface Holder {
  id: string | null;
  doc: Record<string, unknown> | null;
  expired?: boolean;
}
let holders: Map<string, Holder>;
let next: string;
let online: boolean;
let asked: { path: string; method: string; token: string }[];
/** Requests to a path that starts with this wait for good, or until `held` is called. */
let hold: string | null;
let held: (() => void)[];
const saved = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket, origin: process.env[ORIGIN_SETTING] };

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });
async function server(url: URL, init: RequestInit): Promise<Response> {
  const token = (init.headers as Record<string, string>).authorization?.replace("Bearer ", "") ?? "";
  const path = url.pathname;
  asked.push({ path, method: init.method ?? "", token });
  if (!online) throw new Error("offline");
  if (hold !== null && path.startsWith(hold)) await new Promise<void>((r) => void held.push(r));
  if (path === "/api/pairing/start") return json(200, { device_code: newToken("dc"), user_code: USER_CODE, verification_uri: PAGE, expires_in: 600, interval: 5 });
  if (path === "/api/pairing/token") return json(200, { device_token: next, email: EMAIL, ...(holders.get(next)?.id == null ? {} : { account_id: holders.get(next)?.id }) });
  const h = holders.get(token);
  if (h === undefined || h.expired === true) return json(401, { error: h === undefined ? "token_unknown" : "token_expired" });
  if (path === "/api/live/sessions") return json(200, { sessionId: "6f1c2a9e-3b4d-4e5f-8a7b-9c0d1e2f3a4b", joinCode: "BCDF-GHJK", hostToken: HOST });
  if (path === "/api/player/device") return json(200, { device: { name: "Studio" }, ...(h.id === null ? {} : { account_id: h.id }) });
  if (path.endsWith("/changes")) {
    const after = Number(url.searchParams.get("after"));
    return json(200, h.doc !== null && after < 1 ? page([changeOf(ID_A, 1, h.doc)], 1) : page([], after));
  }
  return json(200, classBody(ID_A, h.doc ?? document(), 1));
}

/** Every live connection the app opened, and what went out on it. */
let sockets: { sent: { type: string; token?: string }[]; closed: boolean; on: Map<string, (e: unknown) => void> }[];
class FakeWebSocket {
  readonly me: (typeof sockets)[number] = { sent: [], closed: false, on: new Map() };
  constructor() {
    sockets.push(this.me);
  }
  addEventListener(type: string, fn: (e: unknown) => void): void {
    this.me.on.set(type, fn);
  }
  send(text: string): void {
    this.me.sent.push(JSON.parse(text) as { type: string });
  }
  close(): void {
    this.me.closed = true;
  }
}

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_800_000_000_000 });
  data = mkdtempSync(join(tmpdir(), "cbp-earlier-"));
  holders = new Map();
  online = true;
  refuse = false;
  hold = null;
  held = [];
  asked = [];
  sockets = [];
  apps = [];
  globalThis.fetch = ((url: URL, init: RequestInit) => server(url, init)) as typeof fetch;
  globalThis.WebSocket = FakeWebSocket as never;
  process.env[ORIGIN_SETTING] = ORIGIN;
});
afterEach(async () => {
  for (const a of apps) a.quit();
  await flush();
  mock.timers.reset();
  Object.assign(globalThis, { fetch: saved.fetch, WebSocket: saved.WebSocket });
  if (saved.origin === undefined) delete process.env[ORIGIN_SETTING];
  else process.env[ORIGIN_SETTING] = saved.origin;
  rmSync(data, { recursive: true, force: true });
});
/** Lets every answer arrive; no time passes. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
};

interface App {
  readonly pairing: PairingService;
  readonly sync: SyncService;
  readonly controller: Controller;
  readonly plays: Plays;
  readonly localPlays: LocalPlays;
  /** The URL of each cue the room was sent. */
  readonly cues: { readonly local: (string | null)[]; readonly mix: (string | null)[] };
  readonly live: LiveService;
  /** How often the open class closed by itself. */
  closed: number;
  account(): string | null;
  /** The shell's snapshot, `ms` later. */
  tick(ms?: number): Promise<Snapshot>;
  quit(): void;
}
let apps: App[];
const vault = () => keychainVault(safe, data, process.platform);

/** The shell's setup, in main.ts's order, on what the disk holds; nothing has been answered yet. */
function build(): App {
  const pairing = setupPairing();
  const account = (): string | null => credentialOf(pairing)?.account ?? null;
  let documentOf: (id: string) => unknown = () => null;
  const music = setupMusicFiles({ account, classDocument: (id) => documentOf(id), window: () => null });
  const sync = setupSync(pairing, () => music.wipe());
  documentOf = (id) => sync.document(id);
  const controller = createController(() => Date.now());
  const plays = createPlays();
  const localPlays = createLocalPlays();
  const cues = { local: [] as (string | null)[], mix: [] as (string | null)[] };
  const local = createLocalPlayer({
    plays: localPlays,
    check: async () => ({ status: "done", songs: LOCAL.songs.map(() => "found" as const), limit_reached: false }),
    cancelCheck: () => undefined,
    account: accountForClass(controller, account),
    roomId: () => 9,
    cue: (c) => void cues.local.push(c.slots[0].url),
    align: (ms) => controller.align(ms),
    now: () => Date.now(),
  });
  // As main.ts has it (main-wiring.test.ts pins it there).
  watchClassAccount({ pairing, controller, account, localPlays, closed: () => (app.closed++, sync.unpin()) });
  const mixes = setupMix(pairing, plays);
  const mix = createMixPlayer({
    cache: { download: async () => "complete", open: () => null, played: () => undefined, evict: async () => 0 },
    plays,
    view: () => ({ ...MIX_DISABLED, state: account() !== null && vault().loadToken(account()!) !== null ? "signed_in" : "signed_out" }),
    account: accountForClass(controller, mixes.account),
    roomId: () => 9,
    cue: (c) => void cues.mix.push(c.url),
    align: (ms) => controller.align(ms),
    now: () => Date.now(),
    spared: () => [],
    named: () => null,
  });
  const live = setupLive(controller, pairing);
  controller.onEnded(() => sync.unpin());
  const app: App = {
    pairing,
    sync,
    controller,
    plays,
    localPlays,
    cues,
    live,
    closed: 0,
    account,
    async tick(ms = 0) {
      mock.timers.tick(ms);
      const s = controller.snapshot();
      local.snapshot(s);
      mix.snapshot(s);
      await flush();
      return s;
    },
    quit() {
      sync.stop();
      pairing.stop();
      live.stop();
      controller.stop();
    },
  };
  apps.push(app);
  return app;
}
async function start(): Promise<App> {
  const a = build();
  await flush();
  return a;
}

const kept = () => parseRecord(keychainStore(safe, data, process.platform).load() ?? "", false);
/** Every file of the data folder, by path, with what it says (decrypted where the fake keychain can). */
const files = (): [string, string][] =>
  readdirSync(data, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => {
    const bytes = readFileSync(join(e.parentPath, e.name));
    return [join(e.parentPath, e.name).slice(data.length), e.name.endsWith(".bin") && bytes.length > 0 ? safe.decryptString(bytes) : bytes.toString("utf8")];
  });
const FOLDERS = (): string[] => readdirSync(data, { recursive: true, withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
/** What of Ann's is on this computer. */
const anns = (): string[] => [...files().filter(([p, text]) => [p, text].some((s) => s.includes(ANN) || s.includes(ANN_ID) || s.includes("Ann's"))).map(([p]) => basename(p)), ...FOLDERS().filter((n) => n === ANN)].sort();
/** The same but for the class cache, which waits for a class in progress (ADR 0002 section 6). */
const annsMusic = (): string[] => anns().filter((n) => n !== `${ID_A}.json` && n !== "sync.json");

const bobs = (over: Partial<Holder> = {}): string => {
  next = newToken("dev");
  holders.set(next, { id: BOB_ID, doc: null, ...over });
  return next;
};
/** Ann's computer: paired, her class cached, her music index, Swedebeat token, key and a mix. */
async function annsComputer(doc: Record<string, unknown> = document("Ann's class")): Promise<{ token: string; app: App }> {
  const token = newToken("dev");
  holders.set(token, { id: ANN_ID, doc });
  keychainStore(safe, data, process.platform).save(recordText({ origin: ORIGIN, token, email: EMAIL, accountId: ANN_ID }));
  const app = await start();
  assert.equal(app.sync.list().length, 1);
  assert.ok(indexStore(join(data, INDEX_DIR)).save(ANN, { folders: ["/music"], files: new Map() }));
  vault().saveToken(ANN, "Ann's Swedebeat token");
  vault().createKey(ANN);
  mkdirSync(join(data, "mixes", ANN), { recursive: true });
  writeFileSync(join(data, "mixes", ANN, "x.mix"), "sealed");
  assert.equal(annsMusic().length, 6, annsMusic().join());
  return { token, app };
}
/** Ann's token runs out, and the computer is paired again: to whoever `next` belongs. */
async function pairAgain(a: App, token: string): Promise<void> {
  holders.get(token)!.expired = true;
  a.pairing.tokenRefused("expired");
  a.pairing.start();
  await flush();
  mock.timers.tick(6000);
  await flush();
}
const settled = (): string[] => files().map(([p]) => p).filter((p) => /mix|music-index/.test(p));

for (const [name, before] of [
  ["", () => undefined],
  [", with a request of the earlier pairing still out", () => void (hold = "/api/player/changes")],
] as const) {
  test(`paired to another account with the same email, no class running${name}: nothing of the earlier one is left at once`, async () => {
    const { token, app } = await annsComputer();
    before();
    if (hold !== null) app.sync.syncNow();
    await flush();
    bobs();
    await pairAgain(app, token);
    assert.deepEqual(anns(), []);
    assert.deepEqual(settled(), []);
    assert.deepEqual([kept()?.token, kept()?.accountId, kept()?.email, app.account()], [next, BOB_ID, EMAIL, BOB]);
    assert.deepEqual([app.sync.list(), app.sync.pin(ID_A), app.sync.document(ID_A), app.sync.mixes()], [[], null, null, []]);
    // Bob's computer works, and Ann's token is not used again.
    hold = null;
    held.forEach((r) => r());
    const from = asked.length;
    for (let i = 0; i < 3; i++) await app.tick(5 * 60_000);
    assert.equal(app.sync.view().status, "synced");
    assert.ok(asked.slice(from).every((r) => r.token === next));
    assert.deepEqual(anns(), []);
  });
}

test("paired again to the same account: everything stored stays", async () => {
  const { token, app } = await annsComputer();
  const before = annsMusic();
  bobs({ id: ANN_ID, doc: document("Ann's class") });
  await pairAgain(app, token);
  assert.equal(kept()?.token, next);
  assert.deepEqual(annsMusic(), before);
  assert.equal(app.sync.list().length, 1);
});

test("a new pairing whose account the server does not say yet: nothing is served, and once it is another's, nothing is left", async () => {
  const { token, app } = await annsComputer();
  const play = app.plays.begin(9, ANN, "m");
  bobs({ id: null });
  await pairAgain(app, token);
  assert.deepEqual([app.account(), app.sync.list(), app.sync.mixes(), app.plays.live(play.id)], [null, [], [], null]);
  assert.ok(annsMusic().length > 0, "it may be the same account's");
  holders.get(next)!.id = BOB_ID;
  await app.tick(60_000);
  assert.equal(app.account(), BOB);
  assert.deepEqual(anns(), []);
});

test("a keychain that refuses the new pairing: the computer is not paired anew, nothing is served and nothing is deleted", async () => {
  const { token, app } = await annsComputer();
  const before = anns();
  bobs();
  holders.get(token)!.expired = true;
  refuse = true;
  await pairAgain(app, token);
  assert.equal(app.pairing.view().state, "unpaired");
  assert.deepEqual([app.account(), app.sync.list(), app.sync.pin(ID_A)], [null, [], null]);
  assert.deepEqual([anns(), kept()?.accountId], [before, ANN_ID]);
  assert.ok(asked.some((r) => r.method === "DELETE" && r.token === next), "the new token is given back");
});

/**
 * Ann's class, opened and started as the shell does it, on her local files or her mix; and the live
 * session. `checked` false: at a start whose device check is not answered yet.
 */
async function playing(kind: "local" | "mix", checked = true): Promise<{ token: string; app: App; url: string }> {
  const doc = structuredClone(kind === "local" ? LOCAL : MIX) as unknown as Record<string, unknown>;
  (doc.class as Record<string, unknown>).title = "Ann's class";
  const earlier = await annsComputer(doc);
  const { token } = earlier;
  let { app } = earlier;
  if (!checked) {
    app.quit();
    hold = "/api/player/device";
    app = await start();
  }
  assert.equal(app.controller.open("a", JSON.stringify(app.sync.pin(ID_A)), app.account()).error, null);
  for (let i = 0; i < 3; i++) await app.tick(100);
  app.live.start();
  await flush();
  sockets[0]!.on.get("open")!({});
  sockets[0]!.on.get("message")!({ data: JSON.stringify({ v: 1, type: "welcome", role: "host" }) });
  assert.equal(app.live.view().status, "On");
  app.controller.command({ type: "start" });
  for (let i = 0; i < 3; i++) await app.tick(100);
  const url = app.cues[kind].at(-1);
  assert.ok(typeof url === "string" && PLAYS[kind](app, url) !== null, "the music plays");
  return { token, app, url };
}
const PLAYS = { local: (a: App, url: string) => a.localPlays.live(url.slice(-32)), mix: (a: App, url: string) => a.plays.live(url.slice(-32)) };

/** The class goes on by itself to its end, in silence. */
async function toItsEnd(app: App, kind: "local" | "mix", url: string): Promise<void> {
  assert.equal(PLAYS[kind](app, url), null, "the play has ended");
  let s = await app.tick(100);
  assert.deepEqual([s.view?.status, app.sync.playing(), app.cues[kind].at(-1)], ["running", true, null]);
  const cued = app.cues[kind].length;
  const at = s.view!.classMs;
  s = await app.tick(10_000);
  assert.ok(Math.abs(s.view!.classMs - at - 10_000) < 50, "the clock goes on");
  assert.match(anns().join(), new RegExp(`${ID_A}.json`), "her classes wait for the end (ADR 0002 section 6)");
  s = await app.tick(LOCAL.class.length_ms);
  assert.deepEqual([s.view?.status, app.sync.playing(), app.cues[kind].length], ["ended", false, cued]);
  assert.deepEqual(anns(), []);
}

for (const kind of ["local", "mix"] as const) {
  test(`paired to another account while a class plays on ${kind} music: the class goes on to its end, its music stops, and everything of the earlier account goes`, async () => {
    const { token, app, url } = await playing(kind);
    bobs();
    await pairAgain(app, token);
    assert.deepEqual(annsMusic(), [], "what the class does not need goes at once");
    assert.equal(app.account(), BOB);
    await toItsEnd(app, kind, url);
    await app.tick(60_000);
    assert.equal(app.sync.view().status, "synced");
  });

  test(`the server names another account while a class plays on ${kind} music: the class clock goes on and the music stops`, async () => {
    const { token, app, url } = await playing(kind, false);
    holders.set(token, { id: BOB_ID, doc: null });
    hold = null;
    held.forEach((r) => r());
    await flush();
    assert.deepEqual([kept()?.token, kept()?.accountId], [token, BOB_ID]);
    assert.deepEqual(annsMusic(), []);
    await toItsEnd(app, kind, url);
  });
}

test("paired to another account with a live session on: the session ends at once, and nothing of it goes on under the new pairing", async () => {
  const { token, app } = await playing("local");
  bobs();
  await pairAgain(app, token);
  // The one `end` goes out within the send budget, on the session's own connection.
  mock.timers.tick(2000);
  await flush();
  assert.equal(sockets.length, 1);
  assert.deepEqual(sockets[0]!.sent.filter((m) => m.type === "end").length, 1);
  assert.equal(sockets[0]!.sent.at(-1)?.type, "end");
  assert.equal(app.live.view().status, "Ended");
  const sent = sockets[0]!.sent.length;
  await app.tick(1000);
  assert.equal(sockets[0]!.sent.length, sent);
  assert.deepEqual(asked.filter((r) => r.path === "/api/live/sessions").map((r) => r.token), [token], "no session is started for the new account");
});

/** Ann's class from her list, or a class from a file, opened and brought to where the pairing finds it. */
async function opened(app: App, from: "list" | "file", at: "ready" | "running" | "paused" | "ended"): Promise<void> {
  assert.equal(app.controller.open("a", JSON.stringify(from === "list" ? app.sync.pin(ID_A) : LOCAL), from === "list" ? app.account() : null).error, null);
  if (at !== "ready") app.controller.command({ type: "start" });
  await app.tick(100);
  if (at === "paused") app.controller.command({ type: "pause" });
  if (at === "ended") await app.tick(60 * 60_000);
  assert.equal(app.controller.snapshot().view?.status, at);
}
const sessions = (): string[] => asked.filter((r) => r.path === "/api/live/sessions").map((r) => r.token);
/** The instructor's press, in the presenter or on the room screen. */
async function phoneRemote(app: App): Promise<string[]> {
  const before = sessions().length;
  app.live.start();
  await flush();
  return sessions().slice(before);
}

for (const at of ["running", "paused", "ended"] as const) {
  test(`paired to another account, the earlier one's class ${at}: it has no phone remote, and it ends once`, async () => {
    const { token, app } = await annsComputer();
    await opened(app, "list", at);
    bobs({ id: null });
    await pairAgain(app, token);
    // The account is not known yet: it may be the same one, but nothing is started on a guess.
    assert.deepEqual([app.live.view().canStart, app.live.roomView(), await phoneRemote(app)], [false, { slot: "absent" }, []]);
    holders.get(next)!.id = BOB_ID;
    await app.tick(at === "running" ? 10_000 : 60_000);
    app.sync.syncNow();
    await flush();
    assert.equal(app.account(), BOB);
    assert.equal(app.controller.snapshot().view?.status, at, "it goes on as it was");
    assert.deepEqual([app.live.view().canStart, app.live.roomView(), await phoneRemote(app)], [false, { slot: "absent" }, []]);
    if (at === "paused") app.controller.command({ type: "resume" });
    await app.tick(60 * 60_000);
    assert.deepEqual([app.controller.snapshot().view?.status, app.closed], ["ended", 0], "Class Complete stays");
    assert.deepEqual(await phoneRemote(app), []);
    // Unpaired since, it is still the earlier account's.
    app.pairing.unpair();
    await flush();
    for (const type of ["previous", "start", "resume", "next", "follow", "undo", "manual"] as const) assert.equal(app.controller.command({ type }).view?.status, "ended", type);
    assert.equal(app.controller.command({ type: "jump", deltaMs: -5000 }).view?.status, "ended");
    assert.equal((await app.tick(1000)).view?.status, "ended");
  });
}

test("paired to another account, the earlier one's class open and not started: it closes, and everything of that account goes at once", async () => {
  const { token, app } = await annsComputer();
  await opened(app, "list", "ready");
  assert.deepEqual(await phoneRemote(app), [token]);
  bobs();
  await pairAgain(app, token);
  assert.deepEqual([app.closed, app.controller.openClass(), app.controller.snapshot().doc, app.sync.playing()], [1, null, null, false]);
  assert.deepEqual(anns(), []);
  assert.equal(app.controller.command({ type: "start" }).view, null);
  assert.deepEqual(await phoneRemote(app), []);
  assert.equal(app.live.view().detail, "Open a class first");
});

test("paired again to the same account: its class stays as it is, with its phone remote", async () => {
  for (const at of ["ready", "running", "ended"] as const) {
    const { token, app } = await annsComputer();
    await opened(app, "list", at);
    bobs({ id: ANN_ID, doc: document("Ann's class") });
    await pairAgain(app, token);
    assert.deepEqual([app.controller.snapshot().view?.status, app.closed], [at, 0]);
    assert.deepEqual(await phoneRemote(app), [next]);
    if (at === "ended") assert.equal(app.controller.command({ type: "previous" }).view?.status, "paused");
    app.quit();
    await flush();
    rmSync(data, { recursive: true });
    mkdirSync(data);
    asked = [];
  }
});

test("paired to another account with a class from a file open: it stays, started or not, and has a phone remote of the account paired now", async () => {
  const { token, app } = await annsComputer();
  await opened(app, "file", "ready");
  bobs();
  await pairAgain(app, token);
  assert.deepEqual([app.controller.snapshot().view?.status, app.closed], ["ready", 0]);
  assert.deepEqual(await phoneRemote(app), [next]);
});

test("a class started while its files are still being checked: the account paired meanwhile lends it nothing", async () => {
  const { token, app } = await annsComputer(structuredClone(LOCAL) as unknown as Record<string, unknown>);
  await opened(app, "list", "ready");
  await app.tick(100);
  app.controller.command({ type: "start" });
  bobs();
  await pairAgain(app, token);
  for (let i = 0; i < 3; i++) await app.tick(100);
  assert.equal(app.controller.snapshot().view?.status, "running");
  assert.equal(app.cues.local.at(-1) ?? null, null, "no music of the account paired now");
});

/** The steps of the deletion, in order; a stop can come before the first and after each. */
const STEPS: readonly (() => void)[] = [
  () => rmSync(join(data, INDEX_DIR), { recursive: true }),
  () => writeFileSync(join(data, CACHE_DIR, WIPE_FILE), "{}"),
  () => rmSync(join(data, CACHE_DIR, "classes"), { recursive: true }),
  () => rmSync(join(data, CACHE_DIR), { recursive: true }),
  () => vault().markEnding(ANN),
  () => vault().clearKey(ANN),
  () => vault().clearToken(ANN),
  () => vault().removeFolder(ANN),
];
for (let done = 0; done <= STEPS.length; done++) {
  test(`stopped after ${done} steps of the deletion: the next start, offline, serves nothing of the earlier account and finishes it`, async () => {
    const { app } = await annsComputer();
    app.quit();
    keychainStore(safe, data, process.platform).save(recordText({ origin: ORIGIN, token: bobs(), email: EMAIL, accountId: BOB_ID }));
    for (const step of STEPS.slice(0, done)) step();
    online = false;
    // Before anything is answered, and before anyone could ask for anything.
    const b = build();
    assert.deepEqual(anns(), []);
    assert.deepEqual(settled(), []);
    assert.deepEqual([b.sync.list(), b.sync.pin(ID_A), b.sync.document(ID_A)], [[], null, null]);
  });
}

test("stopped while the class still plays: the next start finishes it", async () => {
  const { token, app } = await playing("mix");
  bobs();
  await pairAgain(app, token);
  assert.equal(app.sync.playing(), true);
  // The disk as it is when the power goes: no quit runs.
  const then = mkdtempSync(join(tmpdir(), "cbp-earlier-"));
  cpSync(data, then, { recursive: true });
  app.quit();
  rmSync(data, { recursive: true });
  data = then;
  online = false;
  const b = build();
  assert.deepEqual(anns(), []);
  assert.deepEqual(b.sync.list(), []);
  assert.equal(existsSync(join(data, CACHE_DIR)), false);
});
