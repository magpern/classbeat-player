// The instructor's class list as native code answers it (issue #631): read strictly, nothing guessed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { facts, INCOMPLETE_LINE, INCOMPLETE_NO_CLASSES, INCOMPLETE_SOME, INCOMPLETE_WITH_CLASSES, parseClassList, plateDetail, STATUS_WORDS, statusView, type ClassList, NEEDS_NEWER } from "../src/modes/classes.ts";
import { NEEDS_NEWER_PLAYER } from "../../app/src/core/list/screen.ts";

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

test("a class of a format this app does not know says so in the desktop's words, in place of its length and songs", () => {
  assert.equal(NEEDS_NEWER, NEEDS_NEWER_PLAYER);
  const row = { id: ID, title: "Untitled class", minutes: 0, songs: 0 };
  const list = (needsNewer: unknown) => parseClassList({ classes: [{ ...row, needsNewer }], status: "synced" });
  assert.deepEqual(list(true)?.classes, [{ id: ID, title: "Untitled class", facts: NEEDS_NEWER, songs: 0, needsNewer: true }]);
  assert.deepEqual(list(false)?.classes, [{ id: ID, title: "Untitled class", facts: "0 min · 0 songs", songs: 0 }]);
  assert.equal(list("yes"), null);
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
  // A sync takes nothing away, with no class either (issue #1209).
  assert.deepEqual(statusView(list("syncing", 0)), { line: "Syncing", away: false, detail: INCOMPLETE_NO_CLASSES });
  assert.equal(statusView(list("expired", 0)).detail, INCOMPLETE_NO_CLASSES);
  for (const s of ["unpaired", "unavailable"] as const) assert.equal(statusView(list(s, 1)).detail, null);
  assert.deepEqual(statusView(list("synced", 0, false)), { line: "Up to date", away: false, detail: null });
});

test("the plate that ran out says what is saved only where a class is listed: each combination", () => {
  const rows = [{ id: "00000000-0000-4000-8000-000000000001", title: "A", minutes: 30, songs: 5 }];
  const cases: [boolean, boolean, string][] = [
    [true, false, "Pair again to get new and changed classes. Saved classes still play."],
    [true, true, "Pair again to get new and changed classes. Saved classes still play."],
    [false, false, "Pair again to get your classes. No classes are saved on this phone."],
    [false, true, "Pair again to get your classes."],
  ];
  for (const [listed, incomplete, words] of cases) {
    const list = parseClassList({ classes: listed ? rows : [], status: "expired", ...(incomplete ? { incomplete: true } : {}) })!;
    assert.equal(plateDetail(list), words, `listed ${listed}, incomplete ${incomplete}`);
  }
  // Only the expired status has a saved-classes sentence; unavailable keeps its own words; the rest have no plate.
  assert.equal(plateDetail(parseClassList({ classes: [], status: "unavailable" })!), "Close the app and open it again.");
  for (const s of ["syncing", "synced", "offline", "waiting", "unpaired"]) assert.equal(plateDetail(parseClassList({ classes: [], status: s })!), null, s);
});

test("a class with a music source this app does not know is one for a newer player, whatever else it says", () => {
  const list = (source: unknown, more = {}) => parseClassList({ classes: [{ ...row, source, ...more }], status: "synced" });
  for (const source of ["tomorrow", "Spotify", "toString", " "]) {
    assert.deepEqual(list(source)?.classes, [{ id: ID, title: "Tempo builder", facts: NEEDS_NEWER, songs: 11, needsNewer: true }], source);
  }
  assert.deepEqual(list("tomorrow", { needsNewer: false, notUpdated: true })?.classes.map((c) => [c.needsNewer, c.notUpdated]), [[true, true]]);
  // The format's own names, each of them.
  const format = JSON.parse(readFileSync(new URL("../../../schema/class-format/v1/class.schema.json", import.meta.url), "utf8")) as { $defs: { music: { properties: { source: { enum: string[] } } } } };
  const names = format.$defs.music.properties.source.enum;
  assert.equal(names.length, 4);
  for (const source of names) assert.deepEqual(list(source)?.classes, [{ id: ID, title: "Tempo builder", facts: "45 min · 11 songs", songs: 11, source }], source);
  // What is no name at all is no answer to read.
  for (const source of ["", 1, null, {}]) assert.equal(list(source), null, JSON.stringify(source));
});

test("that the classes still play is said only where every listed one can be started", () => {
  const FEW = "Pair again to get new and changed classes.";
  const other = { ...row, id: "00000000-0000-4000-8000-000000000002" };
  const cases: [string, object, boolean, boolean][] = [
    ["every one plays", {}, false, true],
    ["one of a newer format", { needsNewer: true }, false, false],
    ["one with an unknown music source", { source: "tomorrow" }, false, false],
    ["one from Swedebeat where it is off", { source: "swedebeat" }, true, false],
    ["one from Swedebeat elsewhere", { source: "swedebeat" }, false, true],
    ["another source where Swedebeat is off", { source: "spotify" }, true, true],
    ["an older copy plays", { notUpdated: true }, false, true],
  ];
  for (const [label, more, off, plays] of cases) {
    for (const status of ["synced", "syncing", "offline", "waiting", "expired"]) {
      const list = parseClassList({ classes: [row, { ...other, ...more }], status, incomplete: true })!;
      assert.equal(statusView(list, off).detail, plays ? INCOMPLETE_WITH_CLASSES : INCOMPLETE_SOME, `${label}, ${status}`);
    }
    for (const incomplete of [false, true]) {
      const list = parseClassList({ classes: [{ ...other, ...more }, row], status: "expired", incomplete })!;
      assert.equal(plateDetail(list, off), plays ? `${FEW} Saved classes still play.` : FEW, label);
    }
  }
  assert.equal(INCOMPLETE_WITH_CLASSES, `${INCOMPLETE_SOME} The classes shown still play.`);
});
