// The instructor's class list as native code answers it (issue #631): read strictly, nothing guessed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { facts, INCOMPLETE_LINE, INCOMPLETE_NO_CLASSES, INCOMPLETE_WITH_CLASSES, parseClassList, STATUS_WORDS, statusView, type ClassList } from "../src/modes/classes.ts";

const ID = "00000000-0000-4000-8000-000000000001";
const row = { id: ID, title: "Tempo builder", minutes: 45, songs: 11 };

test("a list answer becomes rows with their length and song count", () => {
  assert.deepEqual(parseClassList({ classes: [row], status: "synced" }), {
    classes: [{ id: ID, title: "Tempo builder", facts: "45 min · 11 songs", songs: 11 }],
    status: "synced",
    incomplete: false,
  });
  assert.deepEqual(parseClassList({ classes: [], status: "offline" }), { classes: [], status: "offline", incomplete: false });
  assert.equal(facts(30, 1), "30 min · 1 song");
});

test("every status native code sends has its words, and the plates are the ones class-list.md names", () => {
  for (const s of ["syncing", "synced", "offline", "waiting", "expired", "unpaired", "unavailable"]) {
    assert.ok(parseClassList({ classes: [], status: s }), s);
  }
  assert.equal(STATUS_WORDS.synced.line, "Up to date");
  assert.equal(STATUS_WORDS.waiting.line, "Sync is waiting");
  const plates = Object.entries(STATUS_WORDS).filter(([, w]) => w.plate !== undefined).map(([s]) => s);
  assert.deepEqual(plates, ["expired", "unavailable"]);
});

test("any other shape is refused whole", () => {
  const bad: unknown[] = [
    undefined,
    null,
    [],
    "synced",
    { classes: [row] },
    { classes: [row], status: "SYNCED" },
    { classes: [row], status: "synced", token: "x" },
    { classes: {}, status: "synced" },
    { classes: [{ ...row, id: "1" }], status: "synced" },
    { classes: [{ ...row, title: "" }], status: "synced" },
    { classes: [{ ...row, minutes: 1.5 }], status: "synced" },
    { classes: [{ ...row, songs: -1 }], status: "synced" },
    { classes: [{ ...row, document: {} }], status: "synced" },
    { classes: [{ id: ID, title: "x", minutes: 1 }], status: "synced" },
  ];
  for (const b of bad) assert.equal(parseClassList(b), null, JSON.stringify(b));
});

test("the two cue keys are optional, and a missing key means false (iOS shares this parser)", () => {
  assert.equal(parseClassList({ classes: [row], status: "synced" })?.incomplete, false);
  assert.equal(parseClassList({ classes: [], status: "synced", incomplete: true })?.incomplete, true);
  assert.equal(parseClassList({ classes: [], status: "synced", incomplete: false })?.incomplete, false);
  const tagged = parseClassList({ classes: [{ ...row, notUpdated: true }, { ...row, id: "00000000-0000-4000-8000-000000000002", notUpdated: false }, { ...row, id: "00000000-0000-4000-8000-000000000003", source: "none" }], status: "synced" });
  assert.deepEqual(tagged?.classes.map((c) => c.notUpdated), [true, undefined, undefined]);
  for (const bad of [{ incomplete: "yes" }, { incomplete: 1 }, { incomplete: null }]) {
    assert.equal(parseClassList({ classes: [], status: "synced", ...bad }), null);
  }
  assert.equal(parseClassList({ classes: [{ ...row, notUpdated: "yes" }], status: "synced" }), null);
  assert.equal(parseClassList({ classes: [{ ...row, notUpdated: true, id2: 1 }], status: "synced" }), null);
});

test("the cue words follow the table: only 'synced' changes the status words", () => {
  const list = (status: ClassList["status"], n: number, incomplete = true): ClassList => ({
    classes: Array.from({ length: n }, (_, i) => ({ id: ID, title: `c${i}`, facts: "1 min · 1 song", songs: 1 })),
    status,
    incomplete,
  });
  assert.deepEqual(statusView(list("synced", 1)), { line: INCOMPLETE_LINE, away: true, detail: INCOMPLETE_WITH_CLASSES });
  assert.deepEqual(statusView(list("synced", 0)), { line: INCOMPLETE_LINE, away: true, detail: INCOMPLETE_NO_CLASSES });
  assert.deepEqual(statusView(list("offline", 1)), { line: "Offline", away: false, detail: INCOMPLETE_WITH_CLASSES });
  assert.deepEqual(statusView(list("waiting", 0)), { line: "Sync is waiting", away: false, detail: INCOMPLETE_NO_CLASSES });
  assert.deepEqual(statusView(list("syncing", 2)), { line: "Syncing", away: false, detail: INCOMPLETE_WITH_CLASSES });
  assert.equal(statusView(list("syncing", 0)).detail, null);
  assert.equal(statusView(list("expired", 0)).detail, INCOMPLETE_NO_CLASSES);
  for (const s of ["unpaired", "unavailable"] as const) assert.equal(statusView(list(s, 1)).detail, null);
  assert.deepEqual(statusView(list("synced", 0, false)), { line: "Up to date", away: false, detail: null });
});
