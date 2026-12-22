// The open class of another account than the one paired (core/class-owner.ts), while the clock follows the
// music: once it has ended, neither a press nor the music brings it back. For its own account all is as before.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { MusicReader, MusicTransport, Observation, TransportAction } from "../../src/core/link/index.ts";
import { createController } from "../../src/main/controller.ts";
import { converterExamples } from "./fixtures.ts";

const text = readFileSync(converterExamples()[0]!, "utf8");
const doc = JSON.parse(text) as { class: { length_ms: number }; songs: { title: string; artist: string; length_ms: number }[] };

/** Ann's class, followed to its end; the accounts paired one after another before the end. */
function ended(...accounts: (string | null)[]) {
  const sent: TransportAction[] = [];
  const self = { t: 0, obs: null as Observation | null };
  const reader: MusicReader & MusicTransport = { kind: "fake", latest: () => self.obs, send: (a) => void sent.push(a) };
  const c = createController(() => self.t, reader, reader);
  c.open("a.json", text, "ann");
  c.command({ type: "follow" });
  c.command({ type: "start" });
  self.t = 1000;
  for (const a of accounts) assert.equal(c.accountPaired(a), false);
  self.t += doc.class.length_ms + 60_000;
  assert.equal(c.snapshot().view?.status, "ended");
  sent.length = 0;
  /** The music starts over, as when the instructor plays the first song again. */
  const again = (): string | undefined => {
    const s = doc.songs[0]!;
    for (let i = 0; i < 10; i++) {
      self.t += 1000;
      self.obs = { title: s.title, artist: s.artist, lengthMs: s.length_ms, positionMs: 5000 + i * 1000, playing: true, at: self.t, seenAt: self.t };
      c.snapshot();
    }
    return c.snapshot().view?.status;
  };
  return { c, sent, again };
}

test("the music played again brings back its own account's class, never another's", () => {
  assert.equal(ended("ann").again(), "running");
  assert.equal(ended("bob").again(), "ended");
  assert.equal(ended("bob", null).again(), "ended", "unpaired since");
  assert.equal(ended("bob", "ann").again(), "running", "its own account is back");
});

test("no press on another account's ended class reaches the music app", () => {
  for (const type of ["start", "resume", "pause", "next"] as const) {
    const { c, sent } = ended("bob");
    c.command({ type });
    assert.deepEqual([sent, c.snapshot().view?.status], [[], "ended"], type);
  }
});
