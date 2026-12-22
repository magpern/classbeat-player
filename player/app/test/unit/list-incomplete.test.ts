// The class list when a class could not be loaded (docs/design/class-list.md, "A list that is
// incomplete"): one answer for each combination of status and rows, the words verbatim, nothing of
// the failed class shown, and no cue in the states that have a body of their own.
import assert from "node:assert/strict";
import { test } from "node:test";
import { screenOf } from "../../src/core/list/screen.ts";
import type { Screen } from "../../src/core/list/screen.ts";
import type { ListUi, ListView } from "../../src/core/list/view.ts";
import type { SyncView } from "../../src/core/sync/view.ts";
import { NOW, PAIRED, rows, view } from "./list-fixtures.ts";

const UI: ListUi = { filter: "", selectedId: null, lastStartedId: null };
const DETAIL = "Not every class could be loaded. The classes shown still play.";
const PANEL_TEXT = "Not every class could be loaded, and none is shown yet. A class appears here once it loads correctly.";
const SOME = rows(["Alpha", "Beta", "Gamma"]);

const screenFor = (status: SyncView["status"], withRows: boolean, incomplete = true, over: Partial<ListView> = {}): Screen => {
  const r = withRows ? SOME : [];
  return screenOf(view({ rows: r, sync: { status, classes: r.length, incomplete }, ...over }), UI, NOW);
};
const panelOf = (s: Screen): { kind: string; heading: string; text: string | null; buttons: string[] } | null =>
  s.body.kind === "panel" ? { kind: s.body.panel.kind, heading: s.body.panel.heading, text: s.body.panel.text, buttons: s.body.panel.buttons.map((b) => b.label) } : null;

test("synced with rows: the status line says so, in place of Up to date, with the rows' detail", () => {
  const s = screenFor("synced", true);
  assert.deepEqual(s.status, { marker: "away", text: "List incomplete", detail: DETAIL });
  assert.equal(s.second, null);
  assert.equal(s.plate, null);
  assert.equal(s.announce, "List incomplete. Not every class could be loaded.");
  assert.equal(s.body.kind, "list");
  assert.equal(s.count, "3 classes");
});

test("synced with no rows: the status line names the pairing, and the panel replaces No classes yet", () => {
  const s = screenFor("synced", false);
  assert.deepEqual(s.status, { marker: "away", text: "List incomplete", detail: "Paired as ana@example.com, “Studio PC”" });
  assert.equal(s.second, null);
  assert.deepEqual(panelOf(s), { kind: "incomplete", heading: "The class list is incomplete", text: PANEL_TEXT, buttons: ["Open a class file…"] });
  assert.equal(s.count, "0 classes");
  assert.equal(s.announce, "List incomplete. Not every class could be loaded.");
});

test("syncing: with rows a second line, with none no cue at all", () => {
  const withRows = screenFor("syncing", true);
  assert.equal(withRows.status?.text, "Syncing");
  assert.deepEqual(withRows.second, { marker: "away", text: "List incomplete", detail: DETAIL });
  assert.equal(withRows.announce, "Syncing. List incomplete. Not every class could be loaded.");
  const none = screenFor("syncing", false);
  assert.deepEqual(none.status, screenFor("syncing", false, false).status);
  assert.equal(none.second, null);
  assert.equal(panelOf(none)?.kind, "first-sync");
  assert.equal(none.announce, "Syncing");
});

test("offline and waiting: their own words, a second line with rows, the panel with none", () => {
  for (const [status, text] of [["offline", "Offline"], ["waiting", "Sync is waiting"]] as const) {
    const withRows = screenFor(status, true);
    assert.equal(withRows.status?.text, text);
    assert.deepEqual(withRows.second, { marker: "away", text: "List incomplete", detail: DETAIL });
    const none = screenFor(status, false);
    assert.equal(none.status?.text, text);
    assert.equal(none.second, null);
    assert.equal(panelOf(none)?.kind, "incomplete");
  }
});

test("expired: the plate in its place, the second line under it with rows, the panel with none", () => {
  const over = { pairing: { ...PAIRED, pairAgain: true } };
  const withRows = screenFor("expired", true, true, over);
  assert.equal(withRows.plate?.headline, "The pairing with ana@example.com has run out");
  assert.equal(withRows.status, null);
  assert.deepEqual(withRows.second, { marker: "away", text: "List incomplete", detail: DETAIL });
  const none = screenFor("expired", false, true, over);
  assert.equal(none.plate?.headline, "The pairing with ana@example.com has run out");
  assert.equal(none.second, null);
  assert.equal(panelOf(none)?.kind, "incomplete");
});

test("without the state every cell is as it was", () => {
  assert.deepEqual(screenFor("synced", true, false).status, { marker: "ok", text: "Up to date", detail: "Paired as ana@example.com, “Studio PC”" });
  assert.equal(screenFor("synced", false, false).body.kind === "panel" && panelOf(screenFor("synced", false, false))?.kind, "empty");
  for (const status of ["syncing", "offline", "waiting", "expired"] as const) assert.equal(screenFor(status, true, false).second, null, status);
});

test("a state with a body of its own shows no cue", () => {
  const unpaired = { state: "unpaired", message: null } as const;
  const cases: [string, Screen][] = [
    ["unavailable", screenOf(view({ sync: { status: "unavailable", unavailable: "passing", incomplete: true } }), UI, NOW)],
    ["wiping", screenOf(view({ sync: { status: "unpaired", wiping: true, incomplete: true }, pairing: unpaired }), UI, NOW)],
    ["not paired", screenOf(view({ sync: { status: "unpaired", incomplete: true }, pairing: unpaired }), UI, NOW)],
    ["pairing", screenOf(view({ sync: { status: "unpaired", incomplete: true }, pairing: { state: "starting" } }), UI, NOW)],
  ];
  for (const [name, s] of cases) {
    assert.equal(s.second, null, name);
    assert.notEqual(panelOf(s)?.kind, "incomplete", name);
    assert.ok(!JSON.stringify(s).includes("List incomplete"), name);
  }
});

test("the state is one boolean: the screen never learns which class failed, or how many", () => {
  const s = screenFor("synced", true);
  assert.ok(!/classes? could not|[0-9] classes? (failed|could)/i.test(JSON.stringify(s.status)));
  assert.equal(s.body.kind === "list" && s.body.rows.length, 3);
  assert.ok(s.body.kind === "list" && s.body.rows.every((r) => r.tags.length === 0));
});
