// Everything the desktop keeps is the account id's (#1136), driven through the real pairing service,
// class sync, cache and music files service on temporary folders, with a fake server, a keychain in
// memory and a manual timer. A device paired before the id existed, an older server, two accounts
// with one email, another id for the same token, and a stop part-way. No network, no real account.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { screenOf } from "../../src/core/list/screen.ts";
import { MIX_DISABLED } from "../../src/core/mix/view.ts";
import type { HttpAnswer } from "../../src/core/pairing/protocol.ts";
import { parseRecord, recordText } from "../../src/core/pairing/record.ts";
import { EMPTY_SNAPSHOT } from "../../src/core/snapshot.ts";
import { createListController } from "../../src/main/list/list-controller.ts";
import type { ListController } from "../../src/main/list/list-controller.ts";
import { INDEX_DIR, indexStore } from "../../src/main/music-files/index-store.ts";
import { memoryStore } from "../../src/main/pairing/keychain.ts";
import type { SecretStore } from "../../src/main/pairing/keychain.ts";
import { createPairingService } from "../../src/main/pairing/service.ts";
import type { PairingChange, PairingService } from "../../src/main/pairing/service.ts";
import { classCache, WIPE_FILE } from "../../src/main/sync/cache.ts";
import { accountKey, credentialOf, linkAndStart } from "../../src/main/sync/link.ts";
import { createSyncService } from "../../src/main/sync/service.ts";
import type { SyncService } from "../../src/main/sync/service.ts";
import { NOW } from "./list-fixtures.ts";
import { ANN_ID, BOB_ID, newToken, ORIGIN } from "./pairing-tokens.ts";
import { changeOf, classBody, document, err, ID_A, OFFLINE, ok, page } from "./sync-fixtures.ts";

const EMAIL = "studio@example.test";
const ANN = accountKey(ORIGIN, ANN_ID);
const BOB = accountKey(ORIGIN, BOB_ID);

/** The fake server: each token's account id (as answered) and its one class; `online` false answers nothing. */
interface Holder {
  id: unknown;
  title: string | null;
}
let holders: Map<string, Holder>;
let online: boolean;
/** Holds the answers to the device check until it resolves. */
let gate: Promise<void> | null;
let asked: string[];
let root: string;
let store: SecretStore;
let apps: App[];
const logged: unknown[][] = [];
const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug };

beforeEach(() => {
  holders = new Map();
  online = true;
  gate = null;
  asked = [];
  apps = [];
  root = mkdtempSync(join(tmpdir(), "cbp-account-id-"));
  store = memoryStore();
  logged.length = 0;
  for (const k of Object.keys(saved) as (keyof typeof saved)[]) console[k] = (...a: unknown[]) => void logged.push(a);
});
afterEach(() => {
  Object.assign(console, saved);
  for (const a of apps) a.quit();
  rmSync(root, { recursive: true, force: true });
  assert.deepEqual(logged, [], "nothing is ever logged");
});

const answer = (path: string, token: string): HttpAnswer => {
  asked.push(path);
  if (!online) return OFFLINE;
  const h = holders.get(token);
  if (h === undefined) return err(401, { error: "token_unknown" });
  if (path === "/api/player/device") return ok({ device: { name: "Studio" }, ...(h.id === undefined ? {} : { account_id: h.id }) });
  if (path.includes("/changes")) {
    const after = Number(new URL(path, ORIGIN).searchParams.get("after"));
    return ok(h.title !== null && after < 1 ? page([changeOf(ID_A, 1, document(h.title))], 1) : page([], after));
  }
  return ok(classBody(ID_A, document(h.title ?? ""), 1));
};

interface App {
  readonly pairing: PairingService;
  readonly sync: SyncService;
  readonly list: ListController;
  readonly changes: PairingChange[];
  /** Everything the window is sent and would paint. */
  shown(): string;
  /** The status line, the plate and the panel, in words. */
  words(): readonly (string | null | undefined)[];
  wake(): Promise<void>;
  quit(): void;
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 15));
const cacheDir = (): string => join(root, "cache");
const indexDir = (): string => join(root, INDEX_DIR);

/** The app started on what the disk and the keychain hold. */
async function start(): Promise<App> {
  let timer: (() => void) | null = null;
  const call = async (r: { path: string; token?: string }): Promise<HttpAnswer> => {
    if (gate !== null && r.path === "/api/player/device") await gate;
    return answer(r.path, r.token ?? "");
  };
  const pairing = createPairingService({ now: () => 0, call, store, openPage: () => undefined, origin: () => ({ ok: true, origin: ORIGIN }), allowLoopbackHttp: false, platform: "linux", version: "0", setTimer: () => null, clearTimer: () => undefined });
  const changes: PairingChange[] = [];
  pairing.watch((c) => void changes.push(c));
  pairing.load();
  const sync = createSyncService({
    now: () => 1000,
    call,
    cache: classCache(cacheDir()),
    credential: () => credentialOf(pairing),
    identify: () => pairing.identify(),
    report: (kind) => pairing.tokenRefused(kind),
    setTimer: (fn) => (timer = fn),
    clearTimer: () => (timer = null),
    onWipe: () => void indexStore(indexDir()).wipe(),
  });
  linkAndStart(pairing, sync);
  const list = createListController({ sync, pairing, account: () => credentialOf(pairing)?.account ?? null, open: () => ({ ...EMPTY_SNAPSHOT, doc: { class: {} } }) as never, mix: () => MIX_DISABLED });
  const screen = () => screenOf(list.view(), { filter: "", selectedId: null, lastStartedId: null }, NOW);
  const app: App = {
    pairing,
    sync,
    list,
    changes,
    shown: () => JSON.stringify([list.view(), screen()]),
    words: () => {
      const s = screen();
      return [s.status?.text, s.plate?.headline, s.body.kind === "panel" ? s.body.panel.heading : null];
    },
    async wake() {
      const fn = timer;
      timer = null;
      (fn as (() => void) | null)?.();
      await settle();
    },
    quit() {
      sync.stop();
      pairing.stop();
    },
  };
  apps.push(app);
  await settle();
  return app;
}
/** A keychain that already holds a pairing; `accountId` null is one made before the id existed. */
function pairedAs(h: Holder, accountId: string | null): string {
  const token = newToken("dev");
  holders.set(token, h);
  store.save(recordText({ origin: ORIGIN, token, email: EMAIL, accountId }));
  return token;
}
const kept = (): string | null => parseRecord(store.load() ?? "", false)?.accountId ?? null;
const cacheText = (): string => (existsSync(cacheDir()) ? readdirSync(cacheDir(), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".json")).map((f) => readFileSync(join(cacheDir(), f), "utf8")).join() : "");
/** Ann's class in the cache and a music index of hers, from an earlier run. */
async function annsEarlierRun(): Promise<string> {
  const token = pairedAs({ id: ANN_ID, title: "Ann's class" }, ANN_ID);
  const a = await start();
  assert.match(a.shown(), /Ann's class/);
  assert.ok(indexStore(indexDir()).save(ANN, { folders: ["/music"], files: new Map() }));
  a.quit();
  asked = [];
  return token;
}
const FIRST_SYNC = ["Syncing", undefined, "Getting your classes"];

test("paired before the id existed, online: the id is learned first, kept, and only then are the classes synced", async () => {
  pairedAs({ id: ANN_ID, title: "Ann's class" }, null);
  const a = await start();
  assert.equal(asked[0], "/api/player/device");
  assert.equal(asked.filter((p) => p === "/api/player/device").length, 1, "asked once at start, not by the pairing and sync both");
  assert.deepEqual(a.changes, ["identified"]);
  assert.equal(kept(), ANN_ID);
  assert.match(a.shown(), /Ann's class/);
  assert.ok(cacheText().includes(ANN));
  assert.ok(!cacheText().includes(ANN_ID) && !a.shown().includes(ANN_ID) && !a.shown().includes(ANN), "neither the id nor its key is shown");
});

test("paired before the id existed, offline: the ordinary first-sync state, nothing served, asked again until it is known", async () => {
  pairedAs({ id: ANN_ID, title: "Ann's class" }, null);
  online = false;
  const a = await start();
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(a.words(), FIRST_SYNC);
    assert.deepEqual([a.list.view().rows, existsSync(cacheDir())], [[], false]);
    assert.equal(a.pairing.view().state === "paired" && a.shown().includes(EMAIL), true, "still paired, the email shown");
    await a.wake();
  }
  assert.deepEqual([...new Set(asked)], ["/api/player/device"], "nothing else is asked");
  assert.equal(asked.length, 4, "once at start, then at each sync");
  online = true;
  await a.wake();
  assert.equal(kept(), ANN_ID);
  assert.match(a.shown(), /Ann's class/);
});

for (const [name, id] of [["an older server that sends none", undefined], ["a malformed id", "ANN"]] as const) {
  test(`${name}: paired as before, nothing cached is served or stored, and it works once the server sends one`, async () => {
    const h: Holder = { id, title: "Ann's class" };
    pairedAs(h, null);
    const a = await start();
    await a.wake();
    assert.deepEqual(a.words(), FIRST_SYNC);
    assert.equal(a.pairing.view().state, "paired");
    assert.deepEqual([kept(), existsSync(cacheDir()), asked.some((p) => p.includes("/changes"))], [null, false, false]);
    h.id = ANN_ID;
    await a.wake();
    assert.match(a.shown(), /Ann's class/);
  });
}

test("what is cached is not served while the account is not known, though it is on disk", async () => {
  await annsEarlierRun();
  pairedAs({ id: undefined, title: null }, null);
  const a = await start();
  assert.match(cacheText(), /Ann's class/, "still on disk");
  assert.doesNotMatch(a.shown(), /Ann's class/);
  assert.deepEqual([a.words(), a.sync.pin(ID_A), a.sync.document(ID_A), a.sync.mixes(), a.sync.named()], [FIRST_SYNC, null, null, [], null]);
});

test("a known id: the classes are served offline from the start, and a server that sends no id changes nothing", async () => {
  const token = await annsEarlierRun();
  online = false;
  const a = await start();
  assert.match(a.shown(), /Ann's class/);
  a.quit();
  online = true;
  holders.set(token, { id: undefined, title: "Ann's class" });
  const b = await start();
  assert.match(b.shown(), /Ann's class/);
  assert.deepEqual([kept(), b.changes], [ANN_ID, []]);
  assert.ok(existsSync(join(indexDir(), `${ANN}.json`)));
});

test("two accounts with the same email share nothing: the second sees only its own", async () => {
  await annsEarlierRun();
  pairedAs({ id: BOB_ID, title: null }, BOB_ID);
  const b = await start();
  assert.doesNotMatch(b.shown(), /Ann's class/);
  assert.equal(b.list.start(ID_A, "x"), false);
  assert.ok(!cacheText().includes("Ann's class"));
  assert.equal(existsSync(indexDir()), false, "nor the music files index");
  await b.wake();
  assert.ok(cacheText().includes(BOB) && !cacheText().includes(ANN));
});

test("the same account paired again, with a new token and another email: its classes stay, and none is fetched again", async () => {
  await annsEarlierRun();
  const token = newToken("dev");
  holders.set(token, { id: ANN_ID, title: "Ann's class" });
  store.save(recordText({ origin: ORIGIN, token, email: null, accountId: ANN_ID }));
  const a = await start();
  assert.match(a.shown(), /Ann's class/);
  assert.ok(!asked.some((p) => p.includes("/classes/")));
});

test("another id for the same token: everything stored is wiped and the new id is kept", async () => {
  const token = await annsEarlierRun();
  holders.set(token, { id: BOB_ID, title: null });
  const a = await start();
  assert.deepEqual(a.changes, ["replaced", "identified"]);
  assert.equal(kept(), BOB_ID);
  assert.doesNotMatch(a.shown(), /Ann's class/);
  assert.doesNotMatch(cacheText(), /Ann's class/);
  assert.equal(existsSync(indexDir()), false);
  await a.wake();
  assert.ok(cacheText().includes(BOB));
});

test("another id while a class plays: the class goes on, nothing more of it is served, and the wipe follows its end", async () => {
  const token = await annsEarlierRun();
  let release = (): void => undefined;
  gate = new Promise((r) => (release = r));
  const a = await start();
  assert.match(a.shown(), /Ann's class/);
  assert.equal(a.list.view().listNo, 1);
  assert.ok(a.sync.pin(ID_A) !== null);
  holders.set(token, { id: BOB_ID, title: null });
  release();
  await settle();
  await a.wake();
  assert.deepEqual([a.changes, kept()], [["replaced", "identified"], BOB_ID]);
  assert.equal(a.sync.playing(), true);
  assert.deepEqual([a.sync.list(), a.sync.document(ID_A)], [[], null]);
  assert.doesNotMatch(a.shown(), /Ann's class/);
  assert.equal(a.list.view().listNo, 2, "the window can tell it from an account with the same email");
  assert.match(cacheText(), /Ann's class/, "the wipe waits");
  assert.equal(existsSync(indexDir()), false, "the music files index does not");
  a.sync.unpin();
  assert.equal(cacheText(), "");
  await a.wake();
  assert.ok(cacheText().includes(BOB));
});

test("the keychain refuses the new id: still unknown, so nothing is stored under an id a restart would not know", async () => {
  const real = store;
  let refuse = false;
  store = { ...real, save: (t) => (refuse ? assert.fail("locked") : real.save(t)) };
  pairedAs({ id: ANN_ID, title: "Ann's class" }, null);
  refuse = true;
  const a = await start();
  assert.deepEqual([a.words(), a.changes, existsSync(cacheDir())], [FIRST_SYNC, [], false]);
  refuse = false;
  await a.wake();
  assert.match(a.shown(), /Ann's class/);
});

test("another id that the keychain refuses: everything stored is wiped all the same, and the account is unknown", async () => {
  const token = await annsEarlierRun();
  const real = store;
  store = { ...real, save: () => assert.fail("locked") };
  holders.set(token, { id: BOB_ID, title: "Bob's class" });
  const a = await start();
  assert.deepEqual([a.changes, a.words(), existsSync(cacheDir()), existsSync(indexDir())], [["replaced"], FIRST_SYNC, false, false]);
  store = real;
});

/** Another id arrives while Ann's class plays, the keychain refuses it, and the app quits with the class still playing. */
async function refusedWhilePlaying(fault: () => unknown): Promise<void> {
  const token = await annsEarlierRun();
  fault();
  let release = (): void => undefined;
  gate = new Promise((r) => (release = r));
  const real = store;
  store = { ...real, save: () => assert.fail("locked") };
  const a = await start();
  const playing = a.sync.pin(ID_A);
  assert.ok(playing !== null);
  holders.set(token, { id: BOB_ID, title: null });
  release();
  await settle();
  await a.wake();
  assert.deepEqual([a.changes, kept()], [["replaced"], ANN_ID], "the record still names Ann");
  assert.equal(a.sync.playing(), true, "the class goes on");
  assert.match(JSON.stringify(playing), /Ann's class/);
  assert.match(cacheText(), /Ann's class/, "nothing is deleted while it plays");
  a.quit();
  store = real;
  gate = null;
}
for (const [name, fault] of [["", () => undefined], [", and the mark cannot be written", () => mkdirSync(join(cacheDir(), `${WIPE_FILE}.tmp`))]] as const) {
  test(`another id that the keychain refuses while a class plays, then a quit${name}: the next offline start serves nothing of the old one and wipes it`, async () => {
    await refusedWhilePlaying(fault);
    online = false;
    const b = await start();
    assert.doesNotMatch(b.shown(), /Ann's class/);
    assert.deepEqual([b.sync.pin(ID_A), b.sync.document(ID_A), b.sync.list()], [null, null, []]);
    assert.deepEqual([existsSync(cacheDir()), existsSync(indexDir())], [false, false], "and it is wiped at once");
    b.quit();
    online = true;
    const c = await start();
    await c.wake();
    assert.equal(kept(), BOB_ID, "learned and kept at the next check");
    assert.doesNotMatch(c.shown(), /Ann's class/);
    assert.ok(cacheText().includes(BOB) && !cacheText().includes(ANN));
  });
}

test("unpaired while a class plays, and the keychain does not let the pairing go: the next offline start serves nothing either", async () => {
  await annsEarlierRun();
  const real = store;
  store = { ...real, clear: () => assert.fail("locked") };
  const a = await start();
  assert.ok(a.sync.pin(ID_A) !== null);
  a.pairing.unpair();
  assert.equal(a.sync.playing(), true);
  a.quit();
  store = real;
  online = false;
  const b = await start();
  assert.doesNotMatch(b.shown(), /Ann's class/);
  assert.equal(existsSync(cacheDir()), false);
});

test("stopped after the new id was kept and before the wipe: the next start serves nothing of the old one and wipes it", async () => {
  const token = await annsEarlierRun();
  // The record names Bob; the cache and the index are still Ann's.
  store.save(recordText({ origin: ORIGIN, token, email: EMAIL, accountId: BOB_ID }));
  holders.set(token, { id: BOB_ID, title: null });
  online = false;
  const a = await start();
  assert.doesNotMatch(a.shown(), /Ann's class/);
  assert.doesNotMatch(cacheText(), /Ann's class/);
  assert.equal(existsSync(indexDir()), false);
});
