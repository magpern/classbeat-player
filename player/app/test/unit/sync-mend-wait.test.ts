// A damaged class whose answer always fails (core/sync/mend-policy.ts): it alone is asked for less and
// less often, 30 seconds doubling to 30 minutes, while the changes are asked for every 5 minutes. The
// real sync over a fake player API; the timers are fired by hand and the clock is the test's.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { aboutTheClass } from "../../src/core/sync/answers.ts";
import { FIRST_BACKOFF_MS, MAX_BACKOFF_MS, MAX_RETRY_AFTER_MS, SYNC_EVERY_MS } from "../../src/core/sync/backoff-policy.ts";
import { mendFailed, mendsNow, mendsOf, mendWaits, mendWakeAt } from "../../src/core/sync/mend-policy.ts";
import type { HttpAnswer } from "../../src/core/pairing/protocol.ts";
import type { SyncService } from "../../src/main/sync/service.ts";
import { ANN, BOB, damage, diskRig, DOCS, pairedAs } from "./sync-disk-rig.ts";
import type { DiskRig } from "./sync-disk-rig.ts";
import { changeOf, classBody, document, err, ID_A, ID_B, ID_C, OFFLINE, ok, page } from "./sync-fixtures.ts";

const MIN = 60_000;
const NO_WAITS = new Map();
let r: DiskRig;
beforeEach(() => {
  r = diskRig();
});
afterEach(() => r.end());

/** Runs the one timer that is set until `ms` have gone by; when each page and each class was asked for, in ms from now. */
async function pass(ms: number): Promise<{ pages: number[]; classes: number[] }> {
  const from = r.now;
  const out = { pages: [] as number[], classes: [] as number[] };
  for (;;) {
    assert.equal(r.timers.size, 1, "one timer");
    const [t] = r.timers;
    if (r.now + t.ms > from + ms) return out;
    const [pages, classes] = [r.pages, r.fetched.length];
    await r.fire(t.ms);
    for (let i = pages; i < r.pages; i++) out.pages.push(r.now - from);
    for (let i = classes; i < r.fetched.length; i++) out.classes.push(r.now - from);
  }
}
const resync = async (s: SyncService): Promise<void> => {
  s.syncNow();
  await new Promise((x) => setTimeout(x, 15));
};

const FAILS: Readonly<Record<string, HttpAnswer>> = { "a server fault": err(500, {}), "a refusal": err(410, { error: "gone" }), "an answer that is not JSON": ok(undefined) };
for (const [how, answer] of Object.entries(FAILS)) {
  test(`${how} for ever: the class is asked for at 30 s doubling to 30 minutes, the changes every 5 minutes`, async () => {
    r.filled();
    damage(r.file(ID_A));
    r.classes.set(ID_A, answer);
    const s = await r.start();
    assert.deepEqual([r.pages, r.fetched, s.view().status, s.view().incomplete], [1, [ID_A], "waiting", true]);
    const { pages, classes } = await pass(3 * 60 * MIN);
    assert.deepEqual(pages, Array.from({ length: 36 }, (_, i) => (i + 1) * SYNC_EVERY_MS));
    assert.deepEqual(classes.map((ms) => ms / MIN), [0.5, 1.5, 3.5, 7.5, 15.5, 31.5, 61.5, 91.5, 121.5, 151.5]);
    assert.ok(existsSync(r.file(ID_A)), "nothing is deleted for it");
    assert.deepEqual([s.view().status, s.view().unsaved, s.view().incomplete, s.view().classes], ["waiting", false, true, 2]);
    // It is answered at last.
    r.classes.delete(ID_A);
    await pass(MAX_BACKOFF_MS);
    assert.deepEqual([s.view().status, s.view().incomplete, s.view().classes], ["synced", false, 3]);
    assert.deepEqual((await pass(60 * MIN)).classes, []);
    // The next fault of it begins at the first wait.
    damage(r.file(ID_A));
    s.list();
    r.classes.set(ID_A, answer);
    await pass(SYNC_EVERY_MS);
    assert.deepEqual([...r.timers].map((t) => t.ms), [FIRST_BACKOFF_MS]);
  });
}

test("a new class arrives at the next check, however long the failing one has waited", async () => {
  r.filled([ID_A, ID_B]);
  damage(r.file(ID_A));
  r.classes.set(ID_A, err(503, {}));
  const s = await r.start();
  await pass(62 * MIN);
  r.changes = (after) => ok(after < 6 ? page([changeOf(ID_C, 6, DOCS[ID_C])], 6) : page([], after));
  await pass(SYNC_EVERY_MS);
  assert.deepEqual(s.list().map((x) => x.title), ["Bravo", "Charlie"]);
});

test("the failing class is published again and still fails: the cursor passes it, and it waits its own time", async () => {
  r.filled();
  damage(r.file(ID_A));
  r.classes.set(ID_A, err(500, {}));
  await r.start();
  const v2 = document("Alpha two");
  r.changes = (after) => ok(after < 7 ? page([changeOf(ID_A, 6, v2), changeOf(ID_B, 7, null)], 7) : page([], after));
  await pass(5 * MIN);
  assert.deepEqual(r.onDisk(), { v: 1, account: ANN, cursor: 7 }, "the changes after it are applied");
  assert.ok(existsSync(r.file(ID_A)), "its damaged file is still the mark");
  assert.equal(existsSync(r.file(ID_B)), false);
  assert.equal(r.fetched.length, 4, "at the start, 0.5, 1.5 and 3.5 minutes: not for the page as well");
  r.classes.set(ID_A, ok(classBody(ID_A, v2, 6)));
  const s = await r.start();
  assert.deepEqual(s.list().map((x) => x.title), ["Alpha two", "Charlie"]);
});

for (const [how, answer] of Object.entries({ "no answer": OFFLINE, "a rate limit": err(429, {}, 2), "a token the server does not know how to name": err(401, {}) })) {
  test(`${how} for one class for ever ends that sync only: the changes are not asked for less often`, async () => {
    r.filled();
    damage(r.file(ID_A));
    damage(r.file(ID_B));
    r.classes.set(ID_A, answer);
    const s = await r.start();
    assert.deepEqual([s.view().status, r.fetched], [answer.kind === "http" ? "waiting" : "offline", [ID_A]]);
    const { pages } = await pass(4 * 60 * MIN);
    for (let i = 1; i < pages.length; i++) assert.ok(pages[i] - pages[i - 1] <= SYNC_EVERY_MS, `${pages[i - 1]} to ${pages[i]}`);
    const asked = r.fetched.filter((x) => x === ID_A).length;
    assert.ok(asked <= 14, `asked ${asked} times in 4 hours`);
    assert.deepEqual(r.fetched.filter((x) => x === ID_B), [ID_B]);
    assert.ok(pages.length <= 4 * 12 + asked, "no more than one more page each time");
    assert.equal(s.view().incomplete, true);
  });
}

test("a server that is away altogether is asked less and less often, as before", async () => {
  r.filled();
  damage(r.file(ID_A));
  r.changes = () => OFFLINE;
  await r.start();
  const { pages, classes } = await pass(62 * MIN);
  assert.deepEqual(pages.map((ms) => ms / MIN), [0.5, 1.5, 3.5, 7.5, 15.5, 31.5, 61.5]);
  assert.deepEqual(classes, []);
});

test("failing for ever: one request at a time and one timer, however many hours and changes go by", async () => {
  r.filled();
  damage(r.file(ID_A));
  r.classes.set(ID_A, err(500, {}));
  await r.start();
  let at = 5;
  // It is published again before every check.
  r.changes = (after) => ok(after < ++at ? page([changeOf(ID_A, at, document(`Alpha ${at}`))], at) : page([], after));
  const first = await pass(24 * 60 * MIN);
  const later = await pass(24 * 60 * MIN);
  assert.equal(first.pages.length, 24 * 12);
  assert.equal(later.pages.length, 24 * 12);
  assert.equal(later.classes.length, 48, "every 30 minutes");
});

test("a new pairing of the same account, or a restart, asks at once; another account starts with nothing", async () => {
  r.filled();
  damage(r.file(ID_A));
  r.classes.set(ID_A, err(500, {}));
  let s = await r.start();
  await pass(62 * MIN);
  const asked = r.fetched.length;
  await resync(s);
  assert.equal(r.fetched.length, asked + 1);
  s = await r.start();
  assert.equal(r.fetched.length, asked + 2);
  assert.deepEqual([...r.timers].map((t) => t.ms), [FIRST_BACKOFF_MS]);
  // Bob: Ann's class is not asked for with his token, and his own begins at the first wait.
  r.credential = pairedAs(BOB);
  r.fetched = [];
  r.changes = (after) => ok(after < 1 ? page([changeOf(ID_A, 1, DOCS[ID_A])], 1) : page([], after));
  r.classes.delete(ID_A);
  await resync(s);
  await pass(1);
  assert.deepEqual([r.fetched, s.view().incomplete, s.view().classes], [[ID_A], false, 1]);
  assert.deepEqual([...r.timers].map((t) => t.ms), [SYNC_EVERY_MS], "no wait of Ann's is left");
  damage(r.file(ID_A));
  s.list();
  r.classes.set(ID_A, err(500, {}));
  await pass(SYNC_EVERY_MS);
  assert.deepEqual([...r.timers].map((t) => t.ms), [FIRST_BACKOFF_MS]);
  r.credential = pairedAs(ANN);
});

test("the pairing runs out or ends while a class waits: it is not asked for", async () => {
  r.filled();
  damage(r.file(ID_A));
  r.classes.set(ID_A, err(500, {}));
  const s = await r.start();
  r.credential = pairedAs(ANN, true);
  await r.fire(FIRST_BACKOFF_MS);
  assert.deepEqual([r.fetched, r.pages, s.view().status], [[ID_A], 1, "expired"]);
  r.credential = null;
  s.forgotten();
  assert.deepEqual((await pass(30 * MIN)).classes, []);
});

test("which answers are about the class alone", () => {
  for (const a of Object.values(FAILS)) assert.equal(aboutTheClass(a), true);
  for (const a of [OFFLINE, err(429, {}), err(401, {}), err(403, {})]) assert.equal(aboutTheClass(a), false);
});

test("the waits: a Retry-After only lengthens one, a clock put back ends it, and only damaged classes have one", () => {
  const one = mendFailed(NO_WAITS, ID_A, 1000, 0);
  assert.deepEqual(one.get(ID_A), { failures: 1, at: FIRST_BACKOFF_MS });
  assert.equal(mendFailed(one, ID_A, 10 * MIN, 0).get(ID_A)?.at, 10 * MIN);
  assert.equal(mendFailed(one, ID_A, 9e9, 0).get(ID_A)?.at, MAX_RETRY_AFTER_MS);
  assert.deepEqual([mendWaits(one, ID_A, 29_999), mendWaits(one, ID_A, FIRST_BACKOFF_MS), mendWaits(one, ID_B, 0)], [true, false, false]);
  assert.equal(mendWaits(one, ID_A, FIRST_BACKOFF_MS - MAX_RETRY_AFTER_MS - 1), false);
  assert.deepEqual([...mendsOf(one, new Set([ID_B])).keys()], []);
  assert.equal(mendsOf(one, new Set([ID_A])), one);
  assert.deepEqual(mendsNow(one).get(ID_A), { failures: 1, at: 0 });
  assert.equal(mendWakeAt({ mends: one, listAt: 5 * MIN }, 0), FIRST_BACKOFF_MS);
  assert.equal(mendWakeAt({ mends: one, listAt: 5 * MIN }, 40_000), 40_000);
});
