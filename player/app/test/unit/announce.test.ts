// What the apps tell a screen reader (issue #1295): the pure rules of the class list, the presenter
// and the room window. Which words are next is the website's rule, tested with it; here: what there
// is to tell, that nothing of the opening is told, and that a number or a code never is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { drawn, dropped, EMPTY_BOARD, look, muted, notice } from "../../src/core/announce/board.ts";
import type { Board } from "../../src/core/announce/board.ts";
import { classNotices, liveNotices, pairingNotices, ridersNotices } from "../../src/core/announce/presenter-notices.ts";
import { listNotices } from "../../src/core/announce/list-notices.ts";
import { screenOf } from "../../src/core/list/screen.ts";
import { SYNCED, row, view } from "./list-fixtures.ts";
import { newCodeNotices } from "../../src/core/announce/room-notices.ts";
import { sensorNotices } from "../../src/core/announce/sensor-notices.ts";
import { createClock, start } from "../../src/core/clock/index.ts";
import { createController } from "../../src/main/controller.ts";
import { classLength, makePlan, play, run as runLink } from "./link-harness.ts";
import { NO_SHEET } from "../../src/core/room/join-sheet.ts";
import type { LivePanelView } from "../../src/core/live/panel-view.ts";

/** Draws one area and looks once, long enough after the last word for the region to be free. */
function run(): (area: string, words: string[], event?: number, quiet?: boolean) => string | null {
  let board: Board = EMPTY_BOARD;
  let at = 0;
  return (area, words, event = 0, quiet = false) => {
    board = drawn(board, area, words.flatMap((w) => notice("note", w, event)), quiet);
    const r = look(board, (at += 20_000));
    board = r.board;
    return r.words;
  };
}

test("an area's first drawing is not told; what comes after is told once, and again when it happens again", () => {
  const say = run();
  assert.equal(say("class", ["Ready"]), null, "what the page opens on");
  assert.equal(say("class", ["Running"]), "Running");
  assert.ok(!say("class", ["Running"]), "drawn again");
  assert.equal(say("class", ["The music stopped"], 1), "The music stopped");
  assert.equal(say("class", ["The music stopped"], 2), "The music stopped", "another event");
});

test("an area drawn quiet tells nothing, then or later; one dropped opens again", () => {
  const say = run();
  say("sensors", []);
  assert.ok(!say("sensors", ["Sensor lost"], 0, true));
  assert.ok(!say("sensors", ["Sensor lost"]));
  let board = drawn(EMPTY_BOARD, "settings", notice("note", "Up to date"));
  board = drawn(dropped(board, "settings"), "settings", notice("note", "Checking"));
  assert.equal(look(board, 20_000).words, null);
});

const PANEL: LivePanelView = { shown: true, status: "Phone remote on", detail: null, canStart: false, canEnd: true, endText: "End", canMakeCode: true, classCode: "KXPD-RMTB", controlCode: "BCDF-GHJK", controlCodeLeft: "4:59", codeNote: null, controlPage: "x", controlLink: "y", slots: [{ slot: 1, text: "Phone 1: free", canDrop: false }], line: "Phone 1: pause", lineUntil: 7000 };

test("the phone remote's notices carry no code and no time left; the same command again is another event", () => {
  const words = liveNotices(PANEL).map((n) => n.words);
  assert.deepEqual(words, ["Phone remote on", "Phone 1: pause", "Phone 1: free"]);
  assert.doesNotMatch(words.join(" "), /KXPD|BCDF|4:59/);
  const line = (until: number) => liveNotices({ ...PANEL, lineUntil: until }).find((n) => n.words === "Phone 1: pause")!.event;
  assert.notEqual(line(7000), line(9000));
  assert.deepEqual(liveNotices({ ...PANEL, shown: false }), []);
});

test("pairing, riders and sensors tell their words and no reading", () => {
  assert.deepEqual(pairingNotices("Not paired", null).map((n) => n.words), ["Not paired"]);
  assert.deepEqual(ridersNotices({ shown: false, line: "Anna left" } as Parameters<typeof ridersNotices>[0]), []);
  const view = { state: "Connected", line: "Sensor lost", failure: null, measures: [{ value: 182 }] } as unknown as Parameters<typeof sensorNotices>[0];
  assert.deepEqual(sensorNotices(view).map((n) => n.words), ["Connected", "Sensor lost"]);
});

test("'New code' is told while its plate shows, each new plate being another event, and never the code", () => {
  const sheet = { ...NO_SHEET, open: true, code: "KXPD-RMTB", plateUntil: 10_000 };
  assert.deepEqual(newCodeNotices(sheet, 0), [{ kind: "note", words: "New code", event: 10_000 }]);
  assert.deepEqual(newCodeNotices(sheet, 10_000), []);
  assert.deepEqual(newCodeNotices(NO_SHEET, 0), []);
});

test("what a muted area holds or is given is never told, then or when it is back", () => {
  let board = drawn(EMPTY_BOARD, "list", []);
  board = drawn(board, "list", notice("note", "Syncing"));
  board = muted(board, ["list"]);
  assert.equal(look(board, 20_000).words, null, "what waited");
  board = drawn(board, "list", notice("note", "Offline"));
  assert.ok(!look(board, 40_000).words);
  board = muted(board, []);
  board = drawn(board, "list", notice("note", "Offline"));
  assert.ok(!look(board, 60_000).words);
  board = drawn(board, "list", notice("note", "Up to date"));
  assert.equal(look(board, 80_000).words, "Up to date");
});

test("a lost server connection is told by the riders' line alone", () => {
  assert.deepEqual(liveNotices({ ...PANEL, status: "Reconnecting", line: null }).map((n) => n.words), ["Phone 1: free"]);
});

test("two resyncs with the same words are two events (the link view gives each its own end)", () => {
  const plan = makePlan(["A", "B", "C", "D"]);
  const event = (at: number): number => {
    const t = runLink({ plan, segments: [play(at, "C", 0)], until: at, clock: start(createClock(classLength(plan), 0), 0) });
    const n = classNotices({ ...createController(() => 1000).snapshot(), link: t.at(at).view }, true).find((x) => x.words.startsWith("resynced"));
    assert.ok(n, `announced at ${at}`);
    return n.event;
  };
  assert.notEqual(event(21_000), event(41_000));
});

test("the count of pairing presses is the event of a plate in the status line's place, never of the status line", () => {
  const event = (v: ReturnType<typeof view>): number => {
    const s = screenOf(v, { filter: "", selectedId: null, lastStartedId: null }, 0);
    return listNotices(s, s.announce, { file: 0, form: 0, pairing: 3 }).find((n) => n.words === s.announce)!.event;
  };
  const rows = [row("Hill repeats", 1)];
  assert.equal(event(view({ rows, sync: SYNCED })), 0, "the status line: a press says nothing of it again");
  assert.equal(event(view({ rows: [], pairing: { state: "unpaired", message: "The server could not be reached." } })), 3);
});
