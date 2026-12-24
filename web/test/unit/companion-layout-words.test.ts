import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { layoutWords } from "../../src/companion/core/layout-words.ts";
import type { RunView } from "../../src/companion/core/view.ts";

const RUN: RunView = {
  kind: "run",
  top: { link: { text: "Following the music", kind: "" }, note: null, time: "31:20", timeLabel: "left" },
  gel: { blank: false, zone: 4, name: "Threshold", down: false, label: "" },
  clock: { time: "01:10", label: "Interval left", est: false, pill: null, song: { label: "Next song", when: "in 1:22", dim: false, title: "A song", artist: "A band" } },
  cue: "Push",
  coming: [[2, "Endurance", "1:00"]],
  keys: null as unknown as RunView["keys"],
};
const clock = RUN.clock!;
const song = clock.song!;

describe("what can change the room of the class view", () => {
  it("is not the running times", () => {
    const later: RunView = { ...RUN, top: { ...RUN.top, time: "31:19" }, clock: { ...clock, time: "01:09", song: { ...song, when: "in 1:21" } } };
    assert.equal(layoutWords(later), layoutWords(RUN));
  });

  it("is everything else they show, and a time's number of characters", () => {
    const changes: Readonly<Record<string, RunView>> = {
      "the link's kind": { ...RUN, top: { ...RUN.top, link: { text: "Following the music", kind: "alert" } } },
      "a note": { ...RUN, top: { ...RUN.top, note: "Paused" } },
      "the zone name": { ...RUN, gel: { blank: false, zone: 4, name: "Threshold 2", down: false, label: "" } },
      "the lights": { ...RUN, gel: { blank: false, zone: 4, name: "Threshold", down: true, label: "" } },
      "an estimate": { ...RUN, clock: { ...clock, est: true } },
      "a shorter countdown": { ...RUN, clock: { ...clock, time: "9:59" } },
      "a shorter time to the song": { ...RUN, clock: { ...clock, song: { ...song, when: "in 59 s" } } },
      "the song title": { ...RUN, clock: { ...clock, song: { ...song, title: "Another song" } } },
      "the cue": { ...RUN, cue: "Rest" },
      "a next row's length": { ...RUN, coming: [[2, "Endurance", "2:00"]] },
    };
    assert.deepEqual(Object.entries(changes).filter(([, v]) => layoutWords(v) === layoutWords(RUN)).map(([what]) => what), []);
  });
});
