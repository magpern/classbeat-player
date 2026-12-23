// Class sync keeps one account's state from the next: what an unfinished run left in memory, the view
// while a request of the old pairing is still out, and that request's late answer. The real cache in
// a temporary folder, a fake player API and a fake timer. No network, no real account.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { contentHash } from "classformat/src/index.ts";
import type { HttpAnswer } from "../../src/core/pairing/protocol.ts";
import type { SyncView } from "../../src/core/sync/view.ts";
import { classCache, SYNC_FILE, WIPE_FILE } from "../../src/main/sync/cache.ts";
import { createSyncService } from "../../src/main/sync/service.ts";
import type { SyncCredential, SyncService } from "../../src/main/sync/service.ts";
import { changeOf, classBody, document, err, ID_A, ID_B, ID_C, OFFLINE, ok, page, STAMP } from "./sync-fixtures.ts";

const ANN = "a".repeat(64);
const BOB = "b".repeat(64);
const credentialOf = (account: string, t = account[0]): SyncCredential => ({ origin: "https://classbeat.example", token: `cbp_dev_${t.repeat(43)}`, account, expired: false });
/** The view of a sync that has not begun: what another account's pairing is given. */
const NOT_BEGUN: SyncView = { status: "unpaired", unavailable: null, wiping: false, unsaved: false, classes: 0, notUpdated: [], incomplete: false, pinned: null };

let dir: string;
let credential: SyncCredential | null;
let answer: (path: string, token: string) => HttpAnswer | Promise<HttpAnswer>;
let asked: { path: string; token: string }[];
let reported: string[];
let timer: (() => void) | null;
let services: SyncService[];
let identified: number;
let waits: number[];

beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "cbp-other-account-")), "class-cache");
  credential = credentialOf(ANN);
  asked = [];
  reported = [];
  timer = null;
  services = [];
  identified = 0;
  waits = [];
});
afterEach(() => {
  for (const s of services) s.stop();
  rmSync(join(dir, ".."), { recursive: true, force: true });
});

function service(): SyncService {
  const s = createSyncService({
    now: () => 1_000_000,
    call: async (req) => {
      const token = req.token ?? "";
      asked.push({ path: req.path, token });
      return answer(req.path, token);
    },
    cache: classCache(dir),
    credential: () => credential,
    identify: () => void (identified += 1),
    report: (kind) => void reported.push(kind),
    setTimer: (fn, ms) => (waits.push(ms), (timer = fn)),
    clearTimer: () => undefined,
  });
  services.push(s);
  return s;
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 10));
const fire = async (): Promise<void> => {
  timer?.();
  await settle();
};
const emptyPage = (path: string): HttpAnswer => ok(page([], Number(new URL(path, "http://x").searchParams.get("after"))));
const onDisk = (): string => (existsSync(join(dir, SYNC_FILE)) ? readFileSync(join(dir, SYNC_FILE), "utf8") : "");
const REJECTED = ok({ ...classBody(ID_A, document("Rejected")), content_hash: contentHash(document("Other")) });

/** Ann's first page: A is rejected, then B's fetch gives `then`. No cursor is on disk. */
const firstPage = (then: () => HttpAnswer | Promise<HttpAnswer>) => (path: string): HttpAnswer | Promise<HttpAnswer> =>
  path.includes("/changes") ? ok(page([changeOf(ID_A, 1, document("A")), changeOf(ID_B, 2, document("B"))], 2)) : path.includes(ID_A) ? REJECTED : then();

for (const [how, bobs] of [["online", emptyPage], ["offline", () => OFFLINE]] as const) {
  test(`a first page that stopped part-way leaves nothing for the next account, ${how}`, async () => {
    answer = firstPage(() => err(401, { error: "token_expired" }));
    const s = service();
    s.start();
    await settle();
    assert.equal(s.view().incomplete, true, "Ann's own view says it");
    assert.equal(onDisk(), "", "no cursor is on disk yet");
    credential = credentialOf(BOB);
    assert.deepEqual(s.view(), NOT_BEGUN);
    answer = bobs;
    s.syncNow();
    assert.deepEqual(s.view(), NOT_BEGUN, "nor the status, between the wipe and the first run");
    await fire();
    assert.deepEqual(s.view(), { ...NOT_BEGUN, status: how === "online" ? "synced" : "offline" });
    assert.ok(!onDisk().includes(ID_A));
    s.stop();
    const again = service();
    again.start();
    await settle();
    assert.equal(again.view().incomplete, false, "nor after a restart");
  });
}

test("a first page that stopped after a class was kept: the next account gets neither the class nor the marker", async () => {
  answer = (path) => (path.includes("/changes") ? ok(page([changeOf(ID_A, 1, document("A")), changeOf(ID_B, 2, document("B")), changeOf(ID_C, 3, document("C"))], 3)) : path.includes(ID_A) ? REJECTED : path.includes(ID_B) ? ok(classBody(ID_B, document("B"))) : OFFLINE);
  const s = service();
  s.start();
  await settle();
  assert.deepEqual([s.view().classes, s.view().incomplete], [1, true]);
  credential = credentialOf(BOB);
  answer = emptyPage;
  s.syncNow();
  await fire();
  assert.deepEqual(s.view(), { ...NOT_BEGUN, status: "synced" });
  assert.deepEqual(s.list(), []);
});

test("the same account goes on from a first page that stopped: its marker stays, and nothing is wiped", async () => {
  answer = firstPage(() => OFFLINE);
  const s = service();
  s.start();
  await settle();
  answer = firstPage(() => ok(classBody(ID_B, document("B"))));
  await fire();
  assert.deepEqual([s.view().status, s.view().classes, s.view().incomplete], ["synced", 1, true]);
  assert.deepEqual(JSON.parse(onDisk()), { v: 1, account: ANN, cursor: 2, skipped: [ID_A], held: { [ID_B]: contentHash(document("B")) } });
});

/** Ann's state with every field of the view telling something: A held, tagged and playing, B with no copy, a request out. */
async function annsInFlight(): Promise<{ s: SyncService; end: (a: HttpAnswer) => Promise<void> }> {
  const cache = classCache(dir);
  const doc = document("A");
  cache.keep(ANN, ID_A, contentHash(doc), doc, STAMP);
  cache.commit(ANN, 3, [ID_A, ID_B]);
  let end: (a: HttpAnswer) => void = () => undefined;
  answer = (path, token) => (token === credentialOf(ANN).token ? new Promise((r) => (end = r)) : emptyPage(path));
  const s = service();
  s.start();
  assert.ok(s.pin(ID_A) !== null);
  await settle();
  assert.deepEqual(s.view(), { status: "syncing", unavailable: null, wiping: false, unsaved: false, classes: 1, notUpdated: [ID_A], incomplete: true, pinned: { id: ID_A, after: "none" } });
  return { s, end: async (a) => (end(a), settle()) };
}

test("while the old pairing's request is out, no field of the view comes from the old account, and what is stored does not wait for it", async () => {
  const { s } = await annsInFlight();
  credential = credentialOf(BOB);
  assert.deepEqual(s.view(), NOT_BEGUN);
  // The old account back: its own view again.
  credential = credentialOf(ANN);
  assert.equal(s.view().incomplete, true);
  credential = credentialOf(BOB);
  s.syncNow();
  assert.deepEqual(s.view(), NOT_BEGUN);
  assert.deepEqual(s.list(), []);
  assert.equal(s.playing(), true, "the shell still knows that a class plays");
  assert.equal(existsSync(join(dir, WIPE_FILE)), true, "marked for the wipe at once");
});

test("the same before a first cursor is on disk", async () => {
  answer = firstPage(() => new Promise(() => undefined));
  const s = service();
  s.start();
  await settle();
  assert.deepEqual([s.view().status, s.view().incomplete], ["syncing", true]);
  credential = credentialOf(BOB);
  assert.deepEqual(s.view(), NOT_BEGUN);
});

for (const [name, late] of [
  ["unreachable", OFFLINE],
  ["a page", ok(page([changeOf(ID_C, 4, document("C"))], 4))],
  ["token_revoked", err(401, { error: "token_revoked" })],
  ["token_expired", err(401, { error: "token_expired" })],
] as const) {
  test(`the old pairing's late answer (${name}) changes nothing for the new one, which then syncs at once`, async () => {
    const { s, end } = await annsInFlight();
    credential = credentialOf(BOB);
    s.syncNow();
    await end(late);
    assert.deepEqual(s.view(), NOT_BEGUN);
    assert.deepEqual(reported, [], "nothing is said of the new pairing's token");
    assert.ok(!asked.some((r) => r.path.includes(ID_C)));
    // The class ends: the wipe that waited runs, and the new account syncs.
    s.unpin();
    assert.equal(existsSync(dir), false);
    s.syncNow();
    await settle();
    assert.deepEqual(s.view(), { ...NOT_BEGUN, status: "synced" });
    assert.equal((JSON.parse(onDisk()) as { account: string }).account, BOB);
  });
}

test("with no class playing, the old account's classes go and the new account syncs without waiting for the old request", async () => {
  const { s, end } = await annsInFlight();
  s.unpin();
  credential = credentialOf(BOB);
  s.syncNow();
  assert.equal(existsSync(dir), false);
  await fire();
  assert.deepEqual(s.view(), { ...NOT_BEGUN, status: "synced" });
  await end(ok(page([changeOf(ID_C, 4, document("C"))], 4)));
  assert.deepEqual([s.view(), s.list()], [{ ...NOT_BEGUN, status: "synced" }, []], "its late answer is not taken");
});

test("the same account paired again: the old token's late answer is not taken as the new one's", async () => {
  const { s, end } = await annsInFlight();
  credential = credentialOf(ANN, "n");
  await end(err(401, { error: "token_expired" }));
  assert.deepEqual(reported, []);
  assert.deepEqual([s.view().status, s.view().classes, s.view().incomplete], ["synced", 1, true]);
  assert.equal(asked.at(-1)?.token, credentialOf(ANN, "n").token);
});

for (const [who, account] of [["the same account", ANN], ["another account", BOB]] as const) {
  test(`paired again while a class plays, the account not known yet: the class goes on and nothing is wiped; then it is ${who}`, async () => {
    const { s, end } = await annsInFlight();
    credential = { ...credentialOf(ANN, "n"), account: null };
    await end(OFFLINE);
    s.syncNow();
    assert.deepEqual([s.view(), s.list(), s.document(ID_A), s.playing()], [NOT_BEGUN, [], null, true]);
    assert.ok(existsSync(join(dir, SYNC_FILE)));
    assert.ok(identified > 0, "the pairing is asked to learn it");
    credential = { ...credentialOf(ANN, "n"), account };
    answer = emptyPage;
    s.syncNow();
    await settle();
    assert.equal(s.playing(), true);
    s.unpin();
    assert.equal(existsSync(dir), account === ANN, "only another account's classes go, once the class has ended");
  });
}

test("while the account is not known it is asked again as often as a sync, sooner at first", async () => {
  credential = { ...credentialOf(ANN), account: null };
  answer = () => assert.fail("nothing is asked of the player API");
  const s = service();
  s.start();
  for (let i = 0; i < 6; i++) timer?.();
  assert.deepEqual(waits, [30_000, 60_000, 120_000, 240_000, 300_000, 300_000, 300_000]);
  assert.equal(identified, 7);
});
