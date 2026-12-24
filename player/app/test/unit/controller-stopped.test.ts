// Once the shell has stopped the controller (the application quits or the presenter closes), nothing
// that comes late starts anything again: no reader, no music app, no timer (issue #1308).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { MusicReader, MusicTransport, TransportAction } from "../../src/core/link/index.ts";
import type { LoadOutcome, PlaylistLoader } from "../../src/core/link/playlist.ts";
import { createController } from "../../src/main/controller.ts";
import { CONVERTER_FIXTURES } from "./fixtures.ts";

const CLASS = readFileSync(join(CONVERTER_FIXTURES, "class-30min-spotify-playlist.expected.json"), "utf8");

/** A follower that notes what it is asked for, in order. */
function shell(onDemand = true) {
  const asked: string[] = [];
  const answers: ((o: LoadOutcome) => void)[] = [];
  const f: MusicReader & MusicTransport & PlaylistLoader = {
    kind: "fake",
    latest: () => null,
    send: (a: TransportAction) => void asked.push(a),
    loadPlaylist: (_id, done) => {
      asked.push("load");
      answers.push(done);
    },
    ...(onDemand ? { setActive: (on: boolean) => void asked.push(on ? "on" : "off") } : {}),
  };
  const c = createController(() => 1000, f, f);
  c.open("class.json", CLASS, "someone");
  return { c, asked, answers };
}

test("after stop() no late command, class or account turns the reader on or sends to the music app", () => {
  const { c, asked } = shell();
  c.command({ type: "follow" });
  assert.equal(asked.at(-1), "on", "following turned the reader on");
  c.stop();
  asked.length = 0;
  c.accountPaired("someone");
  for (const type of ["start", "pause", "resume", "next", "manual", "follow"] as const) c.command({ type });
  c.music("play");
  c.open("class.json", CLASS, null);
  c.command({ type: "follow" });
  c.command({ type: "start" });
  c.accountPaired(null);
  assert.deepEqual(asked.filter((a) => a !== "off"), []);
});

test("after stop() a playlist load answered late presses no play and lets no held command go", () => {
  const live = shell(false);
  live.c.command({ type: "start" });
  live.c.music("next");
  assert.deepEqual(live.asked, ["load"], "the command waits for the load");
  live.answers[0]!("failed");
  assert.ok(live.asked.length > 1, "answered in time, they go out");
  const late = shell(false);
  late.c.command({ type: "start" });
  late.c.music("next");
  late.c.stop();
  late.answers[0]!("failed");
  assert.deepEqual(late.asked, ["load"]);
});

test("after stop() a window attached late starts no timer", (t) => {
  const timers = t.mock.method(globalThis, "setInterval");
  const live = shell().c;
  live.attach(() => null);
  live.stop();
  assert.equal(timers.mock.callCount(), 1, "a window attached in time does");
  live.attach(() => null);
  // No timer is left behind should this fail.
  live.stop();
  assert.equal(timers.mock.callCount(), 1);
});
