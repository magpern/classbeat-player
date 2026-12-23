// What the shell sends the class list window and what Start does (main/list/list-controller.ts),
// against a fake sync: the rows are read only when sync says the list changed, a refused pin
// starts nothing and refreshes the list, and the class being played stays on the list as a
// snapshot (title and length, in memory) when its cached copy is removed, until it ends.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Snapshot } from "../../src/core/snapshot.ts";
import { EMPTY_SNAPSHOT } from "../../src/core/snapshot.ts";
import type { PairingView } from "../../src/core/pairing/view.ts";
import { classListView } from "../../src/core/sync/class-list.ts";
import type { ClassRow } from "../../src/core/sync/class-list.ts";
import { INITIAL } from "../../src/core/sync/sync-model.ts";
import type { SyncState } from "../../src/core/sync/sync-model.ts";
import type { SyncView } from "../../src/core/sync/view.ts";
import { createListController } from "../../src/main/list/list-controller.ts";
import { MIX_DISABLED } from "../../src/core/mix/view.ts";
import type { MixView } from "../../src/core/mix/view.ts";
import { createMixService } from "../../src/main/mix/service.ts";
import { FakeMixSource } from "./fake-mix-source.ts";
import { PAIRED, row, SYNCED } from "./list-fixtures.ts";
import { ACCT, fakeVault } from "./mix-fakes.ts";

const OPENED = { ...EMPTY_SNAPSHOT, loadId: 1, doc: { class: {} } } as unknown as Snapshot;
const BAD = { ...EMPTY_SNAPSHOT, error: { message: "This class file is not valid.", details: [] } } as Snapshot;

function rig() {
  const r = {
    rows: [row("Alpha", 1), row("Bravo", 2), row("Charlie", 3)] as ClassRow[],
    sync: { ...SYNCED, classes: 3 } as SyncView,
    pairing: PAIRED as PairingView,
    listed: 0,
    pins: [] as [string, string | undefined][],
    unpins: 0,
    pinResult: {} as Record<string, unknown> | null,
    opened: [] as [string, string][],
    owners: [] as string[],
    openResult: OPENED,
    listener: (): void => undefined,
    account: "a".repeat(64) as string | null,
    mix: MIX_DISABLED as MixView,
  };
  const controller = createListController({
    sync: {
      view: () => r.sync,
      list: () => (r.listed++, r.rows),
      pin: (id, hash) => (r.pins.push([id, hash]), r.pinResult),
      unpin: () => void r.unpins++,
      watch: (l) => void (r.listener = l), oneLook: (fn) => fn(),
    },
    pairing: { view: () => r.pairing },
    account: () => r.account,
    open: (name, text, owner) => (r.opened.push([name, text]), r.owners.push(owner), r.openResult),
    mix: () => r.mix,
  });
  return { r, controller };
}

test("the rows are read again only when sync says the list changed, or the pairing did, never on each paint", () => {
  const { r, controller } = rig();
  for (let i = 0; i < 20; i++) controller.view();
  assert.equal(r.listed, 1);
  r.sync = { ...r.sync, status: "syncing" };
  controller.view();
  assert.equal(r.listed, 1, "a status that changed is not a reason to read the classes");
  r.listener();
  controller.view();
  controller.view();
  assert.equal(r.listed, 2);
  r.pairing = { ...PAIRED, email: "bob@example.com" };
  controller.view();
  assert.equal(r.listed, 2, "the email is for display only (#1136)");
  r.account = "b".repeat(64);
  controller.view();
  assert.equal(r.listed, 3, "another account");
  r.pairing = { state: "waiting", userCode: "AAAA-BBBB", page: "https://p.example/pair", secondsLeft: 500 };
  controller.view();
  r.pairing = { state: "waiting", userCode: "AAAA-BBBB", page: "https://p.example/pair", secondsLeft: 499 };
  controller.view();
  assert.equal(r.listed, 4, "a countdown is not a reason either");
});

test("Start pins the id and hash the instructor saw, opens the class, and nothing else changes", () => {
  const { r, controller } = rig();
  controller.view();
  r.pinResult = { class: { title: "Bravo" } };
  assert.equal(controller.start(r.rows[1].id, r.rows[1].hash), true);
  assert.deepEqual(r.pins, [[r.rows[1].id, r.rows[1].hash]]);
  assert.equal(r.opened.length, 1);
  assert.equal(r.opened[0][0], "Bravo");
  assert.deepEqual(JSON.parse(r.opened[0][1]), r.pinResult);
});

test("a refused pin starts nothing, refreshes the list and shows the row as it now is", () => {
  const { r, controller } = rig();
  controller.view();
  const old = r.rows[1];
  // The class changed in between: sync refuses the old hash, and the next list has the new version.
  r.pinResult = null;
  r.rows = [r.rows[0], { ...old, hash: `sha256:${"f".repeat(64)}`, title: "Bravo, new" }, r.rows[2]];
  assert.equal(controller.start(old.id, old.hash), false);
  assert.equal(r.opened.length, 0, "nothing opened");
  assert.equal(r.unpins, 0);
  const shown = controller.view().rows.find((x) => x.id === old.id);
  assert.equal(shown?.title, "Bravo, new");
  assert.equal(r.listed, 2);
  // An id and hash the list never showed is not even offered to sync.
  r.pins = [];
  assert.equal(controller.start("99999999-0000-4000-8000-000000000000", "sha256:x"), false);
  assert.deepEqual(r.pins, []);
});

test("a class that does not open after the pin is let go: nothing is pinned, nothing starts", () => {
  const { r, controller } = rig();
  controller.view();
  r.pinResult = { broken: true };
  r.openResult = BAD;
  assert.equal(controller.start(r.rows[0].id, r.rows[0].hash), false);
  assert.equal(r.unpins, 1);
});

test("while the pinned class has no cached copy, its snapshot stands in its place, until the class ends", () => {
  const { r, controller } = rig();
  controller.view();
  const played = r.rows[1];
  r.pinResult = {};
  assert.equal(controller.start(played.id, played.hash), true);
  // Sync now holds no copy: the server removed the class.
  r.rows = [r.rows[0], r.rows[2]];
  r.sync = { ...r.sync, classes: 2, pinned: { id: played.id, after: "removed" } };
  r.listener();
  const shown = controller.view().rows;
  assert.deepEqual(shown.map((x) => [x.title, x.removed, x.playing]), [["Alpha", false, false], ["Bravo", true, true], ["Charlie", false, false]]);
  assert.equal(shown[1].lengthMs, played.lengthMs);
  assert.equal(shown[1].hash, played.hash);
  // The class ends: the snapshot is dropped, and does not come back.
  r.sync = { ...r.sync, pinned: null };
  r.listener();
  assert.deepEqual(controller.view().rows.map((x) => x.title), ["Alpha", "Charlie"]);
  r.sync = { ...r.sync, pinned: { id: played.id, after: "removed" } };
  assert.deepEqual(controller.view().rows.map((x) => x.title), ["Alpha", "Charlie"], "no snapshot is kept after the end");
});

test("the shell refuses a start while a class is pinned, and a failed open then never releases the pin of the class playing", () => {
  const { r, controller } = rig();
  controller.view();
  r.sync = { ...r.sync, pinned: { id: r.rows[0].id, after: "none" } };
  r.pinResult = {};
  r.openResult = BAD;
  assert.equal(controller.start(r.rows[1].id, r.rows[1].hash), false);
  assert.deepEqual(r.pins, [], "sync is not asked to pin another class");
  assert.equal(r.opened.length, 0);
  assert.equal(r.unpins, 0, "the pin of the class still playing is kept");
});

test("release (the class ended, or a file replaced it) unpins and drops the snapshot", () => {
  const { r, controller } = rig();
  controller.view();
  r.pinResult = {};
  controller.start(r.rows[1].id, r.rows[1].hash);
  const played = r.rows[1];
  r.rows = [r.rows[0], r.rows[2]];
  r.sync = { ...r.sync, pinned: { id: played.id, after: "removed" } };
  r.listener();
  assert.equal(controller.view().rows.length, 3);
  controller.release();
  assert.equal(r.unpins, 1);
  // Even if sync still said "pinned and removed", no snapshot is left to show.
  assert.deepEqual(controller.view().rows.map((x) => x.title), ["Alpha", "Charlie"]);
});

test("the snapshot is never shown under another pairing, nor while the cache is being wiped", () => {
  const { r, controller } = rig();
  controller.view();
  r.pinResult = {};
  const played = r.rows[1];
  controller.start(played.id, played.hash);
  r.rows = [r.rows[0], r.rows[2]];
  r.sync = { ...r.sync, pinned: { id: played.id, after: "removed" } };
  r.listener();
  assert.equal(controller.view().rows.length, 3);
  r.pairing = { ...PAIRED, email: "bob@example.com" };
  r.account = "b".repeat(64);
  r.rows = [];
  assert.deepEqual(controller.view().rows, [], "Bob sees nothing of Ann's");
  r.pairing = PAIRED;
  r.account = "a".repeat(64);
  assert.deepEqual(controller.view().rows, [], "and it does not come back");
  const second = rig();
  second.controller.view();
  second.r.pinResult = {};
  second.controller.start(second.r.rows[1].id, second.r.rows[1].hash);
  second.r.sync = { ...second.r.sync, wiping: true, pinned: { id: second.r.rows[1].id, after: "removed" } };
  second.r.rows = [];
  second.r.listener();
  assert.deepEqual(second.controller.view().rows, []);
});

test("the window gets the file error until it is closed, and a start clears it", () => {
  const { r, controller } = rig();
  controller.fileFailed({ message: "This class file is not valid.", fileName: "x.json", details: ["a"] });
  assert.equal(controller.view().fileError?.fileName, "x.json");
  controller.dismissFileError();
  assert.equal(controller.view().fileError, null);
  controller.fileFailed({ message: "m", fileName: "y.json", details: [] });
  controller.view();
  r.pinResult = {};
  assert.equal(controller.start(r.rows[0].id, r.rows[0].hash), true);
  assert.equal(controller.view().fileError, null);
});

test("the view holds only the fields of a view: no token, no document, no account key", () => {
  const { r, controller } = rig();
  r.pinResult = { class: { title: "secret document body" } };
  controller.view();
  controller.start(r.rows[0].id, r.rows[0].hash);
  const text = JSON.stringify(controller.view());
  assert.doesNotMatch(text, /secret document body|cbp_|token|account/);
});

test("the snapshot is tied to the account key: a new account with the same email never sees it", () => {
  const { r, controller } = rig();
  controller.view();
  r.pinResult = {};
  const played = r.rows[1];
  controller.start(played.id, played.hash);
  r.rows = [r.rows[0], r.rows[2]];
  r.sync = { ...r.sync, pinned: { id: played.id, after: "removed" } };
  r.listener();
  assert.equal(controller.view().rows.length, 3, "the account that played it still sees it");
  // The same email, paired again as another account: the pairing view is identical.
  r.account = "b".repeat(64);
  assert.deepEqual(controller.view().rows.map((x) => x.title), ["Alpha", "Charlie"]);
  r.account = "a".repeat(64);
  assert.deepEqual(controller.view().rows.map((x) => x.title), ["Alpha", "Charlie"], "and it does not come back");
});

test("Start is refused while a Swedebeat sign-out is deleting the account's mixes", () => {
  const { r, controller } = rig();
  controller.view();
  const first = r.rows[0]!;
  r.mix = { ...MIX_DISABLED, state: "signed_in", signingOut: true };
  assert.equal(controller.start(first.id, first.hash), false);
  assert.equal(r.pins.length, 0);
  assert.equal(controller.view().mix.signingOut, true);
});

test("with the real sign-in service, Start is refused while its sign-out waits for the downloads to stop, and allowed after (#709)", async () => {
  const { r, controller } = rig();
  let release: () => void = () => undefined;
  const service = createMixService({
    source: new FakeMixSource(new Uint8Array(8)),
    vault: fakeVault(),
    account: () => ACCT,
    cancelDownloads: () => new Promise<void>((done) => (release = done)),
  });
  Object.defineProperty(r, "mix", { get: () => service.view() });
  await service.signIn({ username: "ana.k", password: "pw" });
  controller.view();
  const first = r.rows[0]!;
  const out = service.signOut();
  await new Promise((done) => setImmediate(done));
  assert.equal(controller.start(first.id, first.hash), false, "refused while the sign-out is running");
  assert.equal(r.pins.length, 0);
  release();
  assert.equal((await out)?.state, "signed_out");
  assert.equal(controller.start(first.id, first.hash), true, "allowed once it has finished");
});

test("Start is refused for a document of an unknown format major, as the real class list rows it: nothing is pinned or opened", () => {
  const { r, controller } = rig();
  const hash = `sha256:${"1".repeat(64)}`;
  const docs = new Map([["id-next", { format_version: "2.0", class: { title: "Next gen", length_ms: 1000 } }]]);
  r.rows = [...classListView({ ...INITIAL, held: new Map([["id-next", hash]]) } as SyncState, docs)];
  assert.equal(r.rows[0]?.source, "unknown");
  controller.view();
  r.pinResult = { class: { title: "Next gen" } };
  assert.equal(controller.start("id-next", hash), false);
  assert.deepEqual(r.pins, []);
  assert.deepEqual(r.opened, []);
});

test("Start is refused for a class with an unknown music source: nothing is pinned or opened", () => {
  const { r, controller } = rig();
  r.rows = [row("Alpha", 1, { source: "unknown" })];
  controller.view();
  r.pinResult = { class: { title: "Alpha" } };
  assert.equal(controller.start(r.rows[0].id, r.rows[0].hash), false);
  assert.deepEqual(r.pins, []);
  assert.deepEqual(r.opened, []);
});

test("a class opens as the paired account's own; while the account is not known nothing starts", () => {
  const { r, controller } = rig();
  const { id, hash } = (controller.view(), r.rows[0]!);
  r.account = null;
  assert.equal(controller.start(id, hash), false);
  assert.deepEqual([r.pins, r.opened], [[], []]);
  r.account = "b".repeat(64);
  controller.view();
  assert.equal(controller.start(id, hash), true);
  assert.deepEqual(r.owners, ["b".repeat(64)]);
});
