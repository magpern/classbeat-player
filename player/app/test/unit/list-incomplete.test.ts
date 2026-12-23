// The class list when a class could not be loaded (docs/design/class-list.md, "A list that is
// incomplete"): one answer for each combination of status and rows, the words verbatim, nothing of
// the failed class shown, and no cue in the states that have a body of their own.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SILENT, spoken } from "../../src/core/list/announce.ts";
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
  // The second line keeps its place, shows nothing and is not read ("A sync moves nothing").
  assert.deepEqual(s.second, { marker: "away", text: "List incomplete", detail: DETAIL, blank: true });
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

test("syncing: with rows a second line, with none the incomplete panel stays", () => {
  const withRows = screenFor("syncing", true);
  assert.equal(withRows.status?.text, "Syncing");
  assert.deepEqual(withRows.second, { marker: "away", text: "List incomplete", detail: DETAIL });
  const none = screenFor("syncing", false);
  assert.deepEqual(none.status, screenFor("syncing", false, false).status);
  assert.equal(none.second, null);
  assert.equal(panelOf(none)?.kind, "incomplete");
  assert.equal(none.announce, "List incomplete. Not every class could be loaded. Syncing.");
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

/** What a screen reader says over a run of views: each change of the live region to words. */
function said(...views: ListView[]): string[] {
  let before = SILENT;
  const out: string[] = [];
  // Each view is painted twice, as a poll that finds nothing new does.
  for (const v of views.flatMap((x) => [x, x])) {
    const next = spoken(before, screenOf(v, UI, NOW), v);
    if (next.text !== before.text && next.text !== "") out.push(next.text);
    before = next;
  }
  return out;
}
const at = (status: SyncView["status"], incomplete = true, over: Partial<ListView> = {}, r = SOME): ListView => view({ rows: r, sync: { status, classes: r.length, incomplete }, ...over });
const SENTENCE = "List incomplete. Not every class could be loaded.";
const count = (lines: string[]): number => lines.filter((l) => l.includes("List incomplete")).length;

test("a screen reader hears List incomplete once, however many syncs follow", () => {
  assert.deepEqual(said(at("synced"), at("syncing"), at("synced"), at("syncing"), at("synced")), [SENTENCE, "Syncing", "Syncing"]);
  assert.deepEqual(said(at("synced"), at("offline"), at("syncing"), at("waiting"), at("synced")), [SENTENCE, "Offline", "Syncing", "Sync is waiting"]);
});

test("the state that starts under another status is said with it, once", () => {
  const out = [["syncing", "Syncing"], ["offline", "Offline"], ["waiting", "Sync is waiting"]] as const;
  for (const [status, text] of out) assert.deepEqual(said(at(status, false), at(status), at("synced"), at(status)), [text, `${text}. ${SENTENCE}`, text]);
  const expired = at("expired", true, { pairing: { ...PAIRED, pairAgain: true } });
  assert.deepEqual(said(expired, at("synced"), expired), [`The pairing with ana@example.com has run out. ${SENTENCE}`, "The pairing with ana@example.com has run out"]);
});

test("once the state ends the new status is said, and a later start is said again", () => {
  assert.deepEqual(said(at("synced"), at("syncing"), at("synced", false), at("syncing", false), at("synced")), [SENTENCE, "Syncing", "Up to date", "Syncing", SENTENCE]);
});

test("with no rows it is said once too, with a sync first", () => {
  const none = (status: SyncView["status"]): ListView => at(status, true, {}, []);
  assert.deepEqual(said(none("syncing"), none("synced"), none("syncing"), none("synced")), [`${SENTENCE} Syncing.`, "Syncing"]);
  assert.equal(count(said(none("offline"), none("synced"), none("offline"))), 1, "the first status that shows it says it");
});

test("a pairing of another account hears it for its own list; pairing again as the same one does not repeat it", () => {
  // The same email shown: only the account tells them apart (#1136).
  const other = { listNo: 2 };
  const pairing = at("expired", true, { pairing: { state: "starting" } });
  assert.equal(count(said(at("synced"), at("syncing", true, other))), 2);
  assert.equal(count(said(at("synced"), pairing, at("synced"))), 1);
});
