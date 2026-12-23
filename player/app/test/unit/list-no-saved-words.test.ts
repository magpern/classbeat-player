// The words about saved classes (docs/design/class-list.md, "A pairing that ran out" and "Saved
// classes in a status line"): written only where a class is listed. Every combination of
// class listed x list incomplete, for the plate that ran out, offline and waiting, and the panel
// "No classes yet" for each status.
import assert from "node:assert/strict";
import { test } from "node:test";
import { screenOf } from "../../src/core/list/screen.ts";
import type { Screen } from "../../src/core/list/screen.ts";
import type { ListUi } from "../../src/core/list/view.ts";
import type { SyncView } from "../../src/core/sync/view.ts";
import { NOW, PAIRED, rows, view } from "./list-fixtures.ts";

const UI: ListUi = { filter: "", selectedId: null, lastStartedId: null };
const SOME = rows(["Alpha", "Beta", "Gamma"]);

const screenFor = (status: SyncView["status"], listed: boolean, incomplete: boolean): Screen => {
  const r = listed ? SOME : [];
  return screenOf(view({ rows: r, sync: { status, classes: r.length, incomplete }, ...(status === "expired" ? { pairing: { ...PAIRED, pairAgain: true } } : {}) }), UI, NOW);
};
const COMBOS: readonly (readonly [listed: boolean, incomplete: boolean])[] = [[true, false], [true, true], [false, false], [false, true]];

const EXPIRED = [
  "Pair again to get new and changed classes. Saved classes still play.",
  "Pair again to get new and changed classes. Saved classes still play.",
  "Pair again to get your classes. No classes are saved on this computer.",
  "Pair again to get your classes.",
];
test("the plate that ran out: the saved-classes sentence only where a class is listed", () => {
  COMBOS.forEach(([listed, incomplete], i) => {
    const s = screenFor("expired", listed, incomplete);
    assert.equal(s.plate?.headline, "The pairing with ana@example.com has run out");
    assert.equal(s.plate?.detail, EXPIRED[i], `listed ${listed}, incomplete ${incomplete}`);
    assert.equal(s.plate?.button?.label, "Pair again");
  });
});

const OFFLINE = [
  "Showing the classes saved on this computer. Trying again later.",
  "Showing the classes saved on this computer. Trying again later.",
  "No classes are saved on this computer. Trying again later.",
  "Trying again later.",
];
const WAITING_BASE = "The server is busy or not answering well. Trying again later.";
const WAITING = [`${WAITING_BASE} Saved classes still play.`, `${WAITING_BASE} Saved classes still play.`, WAITING_BASE, WAITING_BASE];
test("offline and waiting: the saved-classes sentence only where a class is listed", () => {
  COMBOS.forEach(([listed, incomplete], i) => {
    const off = screenFor("offline", listed, incomplete);
    assert.equal(off.status?.text, "Offline");
    assert.equal(off.status?.detail, OFFLINE[i], `offline: listed ${listed}, incomplete ${incomplete}`);
    const wait = screenFor("waiting", listed, incomplete);
    assert.equal(wait.status?.text, "Sync is waiting");
    assert.equal(wait.status?.detail, WAITING[i], `waiting: listed ${listed}, incomplete ${incomplete}`);
  });
});

test("the panel No classes yet: the second sentence only while the status is Up to date", () => {
  const first = "Classes you send to the player appear here.";
  for (const status of ["synced", "offline", "waiting", "expired"] as const) {
    const s = screenFor(status, false, false);
    assert.equal(s.body.kind === "panel" ? s.body.panel.heading : null, "No classes yet", status);
    const text = s.body.kind === "panel" ? s.body.panel.text : null;
    assert.equal(text, status === "synced" ? `${first} The list checks again every 5 minutes.` : first, status);
  }
});

test("the incomplete panel is the same in every status", () => {
  for (const status of ["synced", "offline", "waiting", "expired"] as const) {
    const s = screenFor(status, false, true);
    assert.equal(s.body.kind === "panel" ? s.body.panel.heading : null, "The class list is incomplete", status);
  }
});
