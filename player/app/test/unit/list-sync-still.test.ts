// A sync moves nothing (docs/design/class-list.md): what the class list says before, during and after
// a sync, what a screen reader hears, the words about classes that still play, and what the shell
// remembers of the last result. The places on the page are measured in test/shots/sync-still.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SILENT, spoken } from "../../src/core/list/announce.ts";
import { lastSync } from "../../src/core/list/last-result.ts";
import { screenOf } from "../../src/core/list/screen.ts";
import type { Screen } from "../../src/core/list/screen.ts";
import type { ListUi, ListView } from "../../src/core/list/view.ts";
import { MIX_DISABLED } from "../../src/core/mix/view.ts";
import type { PairingView } from "../../src/core/pairing/view.ts";
import type { SyncView } from "../../src/core/sync/view.ts";
import { createListController } from "../../src/main/list/list-controller.ts";
import { NOW, PAIRED, row, rows, SYNCED, view } from "./list-fixtures.ts";

const UI: ListUi = { filter: "", selectedId: null, lastStartedId: null };
const SOME = rows(["Alpha", "Beta", "Gamma"]);
const PAIRED_AS = "Paired as ana@example.com, “Studio PC”";
const SENTENCE = "List incomplete. Not every class could be loaded.";
type Result = "synced" | "offline" | "waiting";

interface Case {
  readonly rows?: ListView["rows"];
  readonly incomplete?: boolean;
  readonly unsaved?: boolean;
}
const at = (status: SyncView["status"], c: Case = {}, last: Result | null = null): ListView => {
  const r = c.rows ?? [];
  return view({ rows: r, lastSync: last === null ? null : { status: last, unsaved: c.unsaved === true }, sync: { status, classes: r.length, incomplete: c.incomplete === true, unsaved: c.unsaved === true && status === "waiting" } });
};
const shown = (v: ListView): Screen => screenOf(v, UI, NOW);
const panel = (s: Screen) => (s.body.kind === "panel" ? s.body.panel : null);
const RESULTS: readonly Result[] = ["synced", "offline", "waiting"];

test("no rows, complete: the last result's panel stays while a sync runs, with its key and the count", () => {
  for (const last of RESULTS) {
    const before = shown(at(last));
    const during = shown(at("syncing", {}, last));
    assert.deepEqual(panel(during), panel(before), last);
    assert.equal(panel(during)?.heading, "No classes yet");
    assert.equal(during.count, before.count, last);
    assert.equal(during.status?.text, "Syncing");
  }
  assert.match(panel(shown(at("syncing", {}, "synced")))?.text ?? "", /checks again every 5 minutes/);
  assert.doesNotMatch(panel(shown(at("syncing", {}, "offline")))?.text ?? "", /checks again/);
});

test("Getting your classes is only for a sync with no result before it", () => {
  const first = shown(at("syncing"));
  assert.equal(panel(first)?.heading, "Getting your classes");
  assert.equal(first.count, null);
  assert.deepEqual(first.status, { marker: "work", text: "Syncing", detail: PAIRED_AS });
});

test("no rows, incomplete: the panel stays through a sync, at the app's start too", () => {
  for (const last of [null, ...RESULTS]) {
    const during = shown(at("syncing", { incomplete: true }, last));
    assert.equal(panel(during)?.heading, "The class list is incomplete", String(last));
    assert.equal(during.count, "0 classes");
    assert.equal(during.second, null);
  }
  for (const last of RESULTS) assert.deepEqual(panel(shown(at("syncing", { incomplete: true }, last))), panel(shown(at(last, { incomplete: true }))), last);
});

test("with rows the second line has its place in every status while the list is incomplete, and in none otherwise", () => {
  for (const status of ["synced", "syncing", "offline", "waiting"] as const) {
    const s = shown(at(status, { rows: SOME, incomplete: true }, "synced"));
    assert.equal(s.second?.text, "List incomplete", status);
    assert.equal(s.second?.blank, status === "synced" ? true : undefined, status);
    assert.equal(shown(at(status, { rows: SOME }, "synced")).second, null, status);
  }
});

test("a sync's line keeps the height of the line it takes the place of", () => {
  for (const rowsNow of [SOME, []]) {
    for (const last of RESULTS) {
      const before = shown(at(last, { rows: rowsNow }));
      const during = shown(at("syncing", { rows: rowsNow }, last)).status;
      assert.ok(during?.holds === before.status?.detail || during?.detail === before.status?.detail, `${last}, ${rowsNow.length} rows`);
      // With no row the result's line is as tall as "Paired as …" already, which the sync's line says.
      if (rowsNow.length === 0) assert.ok(before.status?.holds === PAIRED_AS || before.status?.detail === PAIRED_AS, last);
    }
  }
  const unsaved = shown(at("syncing", { rows: SOME, unsaved: true }, "waiting"));
  assert.equal(unsaved.status?.holds, "The classes could not be saved on this computer. Trying again later.");
});

test("a first sync with rows keeps the height of the line it is expected to end in", () => {
  for (const status of ["syncing", "unpaired"] as const) {
    assert.equal(shown(at(status, { rows: SOME })).status?.holds, PAIRED_AS, status);
    const incomplete = shown(at(status, { rows: SOME, incomplete: true }));
    assert.equal(incomplete.status?.holds, shown(at("synced", { rows: SOME, incomplete: true })).status?.detail, status);
  }
});

test("Classes that still play: left out when any listed row cannot be started", () => {
  const some = [...SOME, row("Zeta", 9, { source: "unknown" })];
  const detail = (status: SyncView["status"], c: Case): string | null => {
    const s = screenOf(view({ rows: c.rows ?? [], sync: { status, classes: c.rows?.length ?? 0, incomplete: c.incomplete === true } }), UI, NOW);
    return s.plate?.detail ?? s.status?.detail ?? null;
  };
  assert.equal(detail("synced", { rows: some, incomplete: true }), "Not every class could be loaded.");
  assert.equal(detail("expired", { rows: some }), "Pair again to get new and changed classes.");
  assert.equal(detail("waiting", { rows: some }), "The server is busy or not answering well. Trying again later.");
  for (const status of ["offline", "waiting", "expired", "syncing", "synced"] as const) {
    const s = shown(view({ rows: some, sync: { status, classes: some.length, incomplete: true } }));
    assert.equal(s.second?.detail ?? s.status?.detail, "Not every class could be loaded.", status);
  }
  // A filter that hides the row changes nothing: it is still listed.
  const many = [...rows(["Alpha", "Beta", "C", "D", "E", "F", "G"]), row("Zeta", 9, { source: "unknown" })];
  const filtered = screenOf(view({ rows: many, sync: { status: "waiting", classes: many.length } }), { ...UI, filter: "Alpha" }, NOW);
  assert.equal(filtered.status?.detail, "The server is busy or not answering well. Trying again later.");
});

/** What a screen reader says over a run of views: each change of the live region to words. */
function said(...views: ListView[]): string[] {
  let before = SILENT;
  const out: string[] = [];
  for (const v of views.flatMap((x) => [x, x])) {
    const next = spoken(before, shown(v), v);
    if (next.text !== before.text && next.text !== "") out.push(next.text);
    before = next;
  }
  return out;
}

test("with no rows, offline, waiting and a pairing that ran out also say the list is incomplete, once", () => {
  for (const [status, words] of [["offline", "Offline"], ["waiting", "Sync is waiting"]] as const) {
    const before = at(status, { incomplete: true });
    const during = at("syncing", { incomplete: true }, status);
    assert.deepEqual(said(before, during, before), [`${words}. ${SENTENCE}`, "Syncing", words]);
  }
  const expired = view({ pairing: { ...PAIRED, pairAgain: true }, sync: { status: "expired", classes: 0, incomplete: true } });
  assert.deepEqual(said(expired), [`The pairing with ana@example.com has run out. ${SENTENCE}`]);
});

test("a sync at the app's start over an incomplete list with no rows says both, once", () => {
  const during = at("syncing", { incomplete: true });
  assert.deepEqual(said(during, at("synced", { incomplete: true }), at("syncing", { incomplete: true }, "synced")), [`${SENTENCE} Syncing.`, "Syncing"]);
});

test("the last result: kept while a sync runs, forgotten at a pairing and at a wipe", () => {
  const paired = (status: SyncView["status"], over: Partial<SyncView> = {}) => ({ sync: { ...SYNCED, status, ...over }, pairing: PAIRED });
  const last = lastSync(null, paired("offline"));
  assert.deepEqual(last, { status: "offline", unsaved: false });
  for (const status of ["syncing", "unavailable", "expired", "unpaired"] as const) assert.deepEqual(lastSync(last, paired(status)), last, status);
  assert.equal(lastSync(null, paired("syncing")), null);
  assert.equal(lastSync(last, paired("syncing", { wiping: true })), null);
  for (const pairing of [{ state: "starting" }, { state: "unpaired", message: null }] as PairingView[]) assert.equal(lastSync(last, { sync: SYNCED, pairing }), null, pairing.state);
});

test("the shell keeps the last result across the window's loads, and starts again for another account or pairing", () => {
  let sync: SyncView = { ...SYNCED, status: "syncing" };
  let pairing: PairingView = PAIRED;
  let account = "a".repeat(64);
  let changed = (): void => undefined;
  const controller = createListController({
    sync: { view: () => sync, list: () => [], pin: () => null, unpin: () => undefined, watch: (l) => void (changed = l), oneLook: (fn) => fn() },
    pairing: { view: () => pairing },
    account: () => account,
    open: () => {
      throw new Error("nothing is opened");
    },
    mix: () => MIX_DISABLED,
  });
  const look = (status: SyncView["status"]): unknown => {
    sync = { ...SYNCED, status };
    return controller.view().lastSync;
  };
  assert.equal(look("syncing"), null);
  assert.deepEqual(look("synced"), { status: "synced", unsaved: false });
  assert.deepEqual(look("syncing"), { status: "synced", unsaved: false });
  // A sync that ends while a class is on screen: the window asks nothing, sync tells of the change.
  sync = { ...SYNCED, status: "offline" };
  changed();
  assert.deepEqual(look("syncing"), { status: "offline", unsaved: false });
  account = "b".repeat(64);
  assert.equal(look("syncing"), null, "another account's list");
  assert.ok(look("synced"));
  pairing = { state: "starting" };
  assert.equal(look("unpaired"), null);
  pairing = PAIRED;
  assert.equal(look("syncing"), null, "paired anew: a first sync");
});
