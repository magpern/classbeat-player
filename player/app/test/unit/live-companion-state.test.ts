// companion_state from the snapshot (issue #172, ADR 0005 section 4): what the teleprompter shows,
// matching the contract, with `allowed` from the presenter's routing. Pure; fakes only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { command, INITIAL, openText, snapshotOf } from "../../src/core/player-state.ts";
import type { PlayerState } from "../../src/core/player-state.ts";
import { announcementOf, companionStateOf, MAX_NEXT_INTERVALS } from "../../src/core/live/companion-state.ts";
import { HANDOVER_TEXT } from "../../src/core/link/while-following.ts";
import { following, loaded, NOW, RUN, text, undoable, validCompanionState } from "./live-rig.ts";
import { classSchema } from "./fixtures.ts";

const doc = JSON.parse(text) as {
  intervals: { start_ms: number; length_ms: number; zone: number; cue: string }[];
  songs: { start_ms: number; title: string; artist: string }[];
  zone_scale: { zone: number; name: string }[];
};

const allowedOf = (st: { readonly allowed: readonly string[] } | null): readonly string[] => st?.allowed ?? [];
const valid = (v: unknown): void => assert.ok(validCompanionState(v), JSON.stringify(validCompanionState.errors));

test("nothing to show while no class is open", () => {
  assert.equal(companionStateOf(INITIAL, NOW, true, RUN, 0), null);
});

test("the teleprompter's content: run, seq, status, times, the interval now and the next three, the next song", () => {
  const s = loaded({ mode: "manual", state: "Manual" }, "running", 60_000);
  const st = companionStateOf(s, NOW, true, RUN, 7);
  assert.ok(st);
  valid(st);
  assert.equal(st.run, RUN);
  assert.equal(st.seq, 7);
  assert.equal(st.status, "running");
  assert.equal(st.classMs, 60_000);
  const i = doc.intervals.findLastIndex((iv) => iv.start_ms <= 60_000);
  const iv = doc.intervals[i];
  assert.equal(st.now.index, i);
  assert.equal(st.now.cue, iv.cue);
  assert.deepEqual(st.now.zone, { number: iv.zone, name: doc.zone_scale.find((z) => z.zone === iv.zone)?.name });
  assert.equal(st.now.remainingMs, iv.start_ms + iv.length_ms - 60_000);
  assert.equal(st.next.length, MAX_NEXT_INTERVALS);
  assert.deepEqual(
    st.next.map((n) => n.startMs),
    doc.intervals.slice(i + 1, i + 4).map((n) => n.start_ms),
  );
  const song = doc.songs.find((x) => x.start_ms > 60_000);
  assert.deepEqual(st.nextSong, song ? { atMs: song.start_ms, title: song.title, artist: song.artist } : null);
  assert.deepEqual(st.link, { mode: "manual", state: "manual", canUndo: false, announcement: null });
});

test("status: not started, paused, ended, and holding at a window's end", () => {
  assert.equal(companionStateOf(loaded({}, "ready"), NOW, true, RUN, 0)?.status, "not_started");
  assert.equal(companionStateOf(loaded({}, "paused"), NOW, true, RUN, 0)?.status, "paused");
  assert.equal(companionStateOf(loaded({}, "ended"), NOW, true, RUN, 0)?.status, "ended");
  const held = companionStateOf(loaded(following("Locked", { held: true, holdUntil: NOW + 4000 }), "paused"), NOW, true, RUN, 0);
  assert.equal(held?.status, "holding");
  assert.equal(held?.now.remainingMs, 4000, "the elastic countdown of the hold");
});

test("the link: its mode and state, the undo and the announcement as a kind with seconds, never its text", () => {
  const st = companionStateOf(loaded(undoable()), NOW, true, RUN, 0);
  valid(st);
  assert.deepEqual(st?.link, { mode: "following", state: "locked", canUndo: true, announcement: { kind: "resynced_back", seconds: 30 } });
  assert.ok(allowedOf(st).includes("undo_resync"));
  assert.deepEqual(announcementOf({ text: "resynced, 12 s forward", deltaMs: 12_400, until: NOW }, NOW), { kind: "resynced_forward", seconds: 12 });
  assert.deepEqual(announcementOf({ text: HANDOVER_TEXT, deltaMs: 0, until: NOW }, NOW), { kind: "following_stopped", seconds: null });
  assert.equal(announcementOf({ text: HANDOVER_TEXT, deltaMs: 0, until: NOW }, NOW + 1), null, "gone when its time is up");
  const after = companionStateOf(loaded(undoable()), NOW + 30_001, true, RUN, 0);
  assert.deepEqual(after?.link.announcement, null);
  assert.equal(after?.link.canUndo, false);
  assert.ok(!allowedOf(after).includes("undo_resync"));
});

test("allowed follows the routing: while following with a transport the music is asked; without one, nothing that would go manual", () => {
  assert.deepEqual(companionStateOf(loaded(following("Locked"), "running"), NOW, true, RUN, 0)?.allowed, ["pause", "skip"]);
  assert.deepEqual(companionStateOf(loaded(following("Paused"), "paused"), NOW, true, RUN, 0)?.allowed, ["resume", "skip"]);
  assert.deepEqual(companionStateOf(loaded(following("Locked"), "running"), NOW, false, RUN, 0)?.allowed, []);
  assert.deepEqual(companionStateOf(loaded({ mode: "manual", state: "Manual" }, "running"), NOW, true, RUN, 0)?.allowed, ["pause", "skip", "nudge"]);
  assert.deepEqual(companionStateOf(loaded({ mode: "manual", state: "Manual" }, "ready"), NOW, false, RUN, 0)?.allowed, ["start", "skip", "nudge"]);
  assert.deepEqual(companionStateOf(loaded({ mode: "manual", state: "Manual" }, "ended"), NOW, false, RUN, 0)?.allowed, ["nudge"]);
});

test("it holds only the teleprompter's fields: no rider, token, code, account or device field", () => {
  const st = companionStateOf(loaded(undoable()), NOW, true, RUN, 0);
  assert.deepEqual(Object.keys(st ?? {}).sort(), ["allowed", "classMs", "classRemainingMs", "lengthMs", "link", "next", "nextSong", "now", "run", "seq", "status", "type", "v"]);
});

test("long texts are clipped to the contract's lengths", () => {
  const s = loaded({ mode: "manual", state: "Manual" }, "running", 0);
  const l = s.loaded!;
  const long = "x".repeat(300);
  const d = { ...l.doc, intervals: l.doc.intervals.map((iv) => ({ ...iv, cue: long })), songs: l.doc.songs.map((x) => ({ ...x, title: long, artist: long })), zone_scale: l.doc.zone_scale.map((z) => ({ ...z, name: long })) } as typeof l.doc;
  const st = companionStateOf({ ...s, loaded: { ...l, doc: d } }, NOW, true, RUN, 0);
  valid(st);
  assert.equal(st?.now.cue.length, 120);
  assert.equal(st?.now.zone.name.length, 80);
  assert.equal(st?.nextSong?.title.length, 200);
});

test("holding and paused: a hold at a window's end says holding; a paused music or clock says paused; the class end says ended", () => {
  const at = (link: Parameters<typeof loaded>[0], status: Parameters<typeof loaded>[1]) => companionStateOf(loaded(link, status), NOW, true, RUN, 0)?.status;
  assert.equal(at(following("Locked", { held: true, holdUntil: NOW + 4000 }), "paused"), "holding", "the clock stands still at the window's end");
  assert.equal(at(following("Paused", { held: false }), "paused"), "paused", "the music is paused");
  assert.equal(at({ mode: "manual", state: "Manual", held: false }, "paused"), "paused");
  assert.equal(at(following("Locked", { held: true, holdUntil: NOW + 4000 }), "ended"), "ended", "the end wins over a hold");
});

// The song change line (issue #1362): before the start it is the first song, afterwards the next one.
const songAt = (i: number): { atMs: number; title: string; artist: string } => {
  const x = doc.songs.at(i)!;
  return { atMs: x.start_ms, title: x.title, artist: x.artist };
};
const stateOf = (s: PlayerState) => {
  const st = companionStateOf(s, NOW, true, RUN, 0);
  valid(st);
  return st!;
};
const manual = (status: Parameters<typeof loaded>[1], classMs: number): PlayerState => loaded({ mode: "manual", state: "Manual" }, status, classMs);
/** The same open class with other songs. */
const withSongs = (s: PlayerState, change: (songs: NonNullable<PlayerState["loaded"]>["doc"]["songs"]) => unknown): PlayerState => {
  const l = s.loaded!;
  return { ...s, loaded: { ...l, doc: { ...l.doc, songs: change(l.doc.songs) } as typeof l.doc } };
};

test("before the start the song is the first one, at 0 ms, also when it follows the music", () => {
  for (const s of [manual("ready", 0), loaded(following("Manual", { everLocked: false }), "ready")]) {
    const st = stateOf(s);
    assert.equal(st.status, "not_started");
    assert.deepEqual(st.nextSong, songAt(0));
    assert.equal(st.nextSong?.atMs, 0);
  }
});

/** The unstarted class with its starting point moved to `ms` by the 5 s keys (a multiple of 5 s). */
const movedTo = (ms: number, from: PlayerState = manual("ready", 0)): PlayerState => {
  let s = from;
  while (stateOf(s).classMs < ms) s = command(s, { type: "jump", deltaMs: 5000 }, NOW);
  return s;
};

test("before the start, with the clock moved, it is the song whose window holds the class time, with that song's time", () => {
  const second = doc.songs[1].start_ms;
  for (const [ms, i] of [[second - 5000, 0], [second, 1], [second + 180_000, 1], [doc.songs[2].start_ms + 30_000, 2]] as const) {
    const st = stateOf(movedTo(ms));
    assert.deepEqual([st.status, st.classMs], ["not_started", ms]);
    assert.deepEqual(st.nextSong, songAt(i), `at ${ms}`);
  }
});

test("before the start, the clock moved back to 0 names the first song again", () => {
  let s = movedTo(doc.songs[1].start_ms);
  while (stateOf(s).classMs > 0) s = command(s, { type: "jump", deltaMs: -5000 }, NOW);
  assert.equal(stateOf(s).status, "not_started");
  assert.deepEqual(stateOf(s).nextSong, songAt(0));
});

test("before the start, with the clock at the class end, no song is named", () => {
  const s = movedTo(stateOf(manual("ready", 0)).lengthMs);
  assert.equal(stateOf(s).status, "not_started");
  assert.equal(stateOf(s).nextSong, null);
});

test("the song named before a moved start is the one the class starts in: after Start the one after it is next", () => {
  const ms = doc.songs[1].start_ms + 30_000;
  for (const from of [manual("ready", 0), loaded(following("Manual", { everLocked: false }), "ready")]) {
    const before = movedTo(ms, from);
    assert.deepEqual(stateOf(before).nextSong, songAt(1));
    const after = command(before, { type: "start" }, NOW, true);
    assert.deepEqual([stateOf(after).status, stateOf(after).classMs], ["running", ms]);
    assert.equal(snapshotOf(after, NOW).view?.songIndex, 1);
    assert.deepEqual(stateOf(after).nextSong, songAt(2));
  }
});

test("started, at exactly 0 the first song plays: the next one is named", () => {
  const started = command(manual("ready", 0), { type: "start" }, NOW);
  assert.equal(stateOf(started).status, "running");
  assert.equal(stateOf(started).classMs, 0);
  assert.deepEqual(stateOf(started).nextSong, songAt(1));
});

test("back to 0 by Back 5 s or an undo after the start: the next song, not the first", () => {
  for (const status of ["running", "paused"] as const) {
    const back = stateOf(command(manual(status, 3000), { type: "jump", deltaMs: -5000 }, NOW));
    assert.deepEqual([back.status, back.classMs], [status, 0]);
    assert.deepEqual(back.nextSong, songAt(1));
  }
  const undone = stateOf(command(loaded(undoable({ undo: { clockMs: 0, at: NOW, until: NOW + 1000 } })), { type: "undo" }, NOW));
  assert.deepEqual([undone.status, undone.classMs], ["running", 0]);
  assert.deepEqual(undone.nextSong, songAt(1));
});

test("the class opened again is not started: the first song", () => {
  const again = openText(manual("running", 60_000), "a.json", text, classSchema, NOW, true);
  assert.equal(stateOf(again).status, "not_started");
  assert.deepEqual(stateOf(again).nextSong, songAt(0));
});

test("while the class runs, the moment a song starts names the one after it", () => {
  const second = doc.songs[1].start_ms;
  assert.deepEqual(stateOf(manual("running", second - 1)).nextSong, songAt(1));
  assert.deepEqual(stateOf(manual("running", second)).nextSong, songAt(2));
});

test("the last song has none after it", () => {
  assert.equal(stateOf(manual("running", doc.songs.at(-1)!.start_ms)).nextSong, null);
});

test("a first song that starts later than 0 is named with its own time", () => {
  const late = (s: PlayerState) => withSongs(s, (songs) => songs.map((x, i) => (i === 0 ? { ...x, start_ms: 3000 } : x)));
  assert.deepEqual(stateOf(late(manual("ready", 0))).nextSong, { ...songAt(0), atMs: 3000 });
  assert.deepEqual(stateOf(late(manual("running", 0))).nextSong, { ...songAt(0), atMs: 3000 });
});

test("a class without songs names none, before the start and while it runs", () => {
  for (const status of ["ready", "running"] as const) assert.equal(stateOf(withSongs(manual(status, 0), () => [])).nextSong, null);
});
