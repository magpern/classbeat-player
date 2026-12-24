// What a screen reader is told and when (src/companion/core/spoken.ts; companion.md, "What a screen
// reader is told"): the table, on recorded states and a clock the test sets.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NOTICE_MS, press, step } from "../../src/companion/core/session.ts";
import type { Event, Live } from "../../src/companion/core/session.ts";
import { NOTHING_TOLD, leastMs, tell } from "../../src/companion/core/spoken.ts";
import type { Told } from "../../src/companion/core/spoken.ts";
import { liveView } from "../../src/companion/core/view.ts";
import { NO_ANSWER, REFUSAL_WORDS } from "../../src/companion/core/words.ts";
import { connected, msg, recorded, stateMsg, variant } from "../lib/companion-states.ts";

const ID = "dGFwLTAwMDAwMDAwMDAwMQ";
const ID2 = "dGFwLTAwMDAwMDAwMDAwMg";
const running = recorded("following-locked");
const manual = variant(running, { link: { mode: "manual", state: "manual", canUndo: false, announcement: null }, allowed: ["pause", "skip", "nudge"] });
const paused = variant(manual, { status: "paused", allowed: ["resume", "skip", "nudge"] });
const warning = { mode: "following", state: "locked", canUndo: true, announcement: { kind: "resynced_back", seconds: 30 } } as const;
const WARNED = "Resynced, 30 s back. Undo goes back and stops following.";
const PHONE_LOST = "Not connected. The class goes on on the computer. Trying again…";
const HOST_LOST = "Computer not connected. The class goes on on the computer.";

/**
 * The page: a session, and everything told about it. Unless `timed`, the region is free at every
 * draw: the table of what is said, apart from how long words stay (tested with `timed`).
 */
class Page {
  l: Live;
  private told: Told = NOTHING_TOLD;
  private at = 1000;
  private seq: number;
  /** What is in the live region. */
  region = "";
  readonly opened: string | null;

  private readonly timed: boolean;

  constructor(state = manual, timed = false) {
    this.timed = timed;
    this.l = connected(state, this.at);
    this.seq = state.seq;
    this.opened = this.draw(this.at);
  }

  draw(at: number): string | null {
    this.at = at;
    if (!this.timed) this.told = { ...this.told, there: null };
    const r = tell(this.told, { page: "live", live: this.l, view: liveView(this.l, at), at });
    this.told = r.told;
    if (r.words !== null) this.region = r.words;
    return r.words || null;
  }

  on(e: Event): string | null {
    this.l = step(this.l, e);
    return this.draw(e.at);
  }

  state(change: Parameters<typeof variant>[1], at: number): string | null {
    return this.on(stateMsg(variant(manual, { ...change, seq: ++this.seq }), at));
  }

  tick(at: number): string | null {
    return this.on({ type: "tick", at });
  }

  press(action: "pause" | "resume" | "nudge" | "skip", at: number, id = ID): string | null {
    const p = press(this.l, action, id, at, action === "nudge" ? -5000 : undefined);
    assert.ok(p, action);
    this.l = p.live;
    return this.draw(at);
  }

  ack(at: number, result: "applied" | "refused" = "applied", id = ID): string | null {
    return this.on(msg({ type: "ack", id, result, reason: result === "refused" ? "stale" : null }, at));
  }

  drop(at: number): string | null {
    return this.on({ type: "closed", code: 1006, at });
  }

  back(at: number, hostConnected = true): string | null {
    this.on({ type: "connecting", at });
    return this.on(msg({ type: "welcome", slot: 1, hostConnected }, at));
  }
}

describe("companion spoken: words have their time (issue #1291)", () => {
  const warned = { link: warning, allowed: ["pause" as const, "undo_resync" as const] };

  it("1 s plus 50 ms a character, at most 4 s", () => {
    assert.equal(leastMs("Paused"), 1300);
    assert.equal(leastMs("Class complete"), 1700);
    assert.equal(leastMs("x".repeat(60)), 4000);
    assert.equal(leastMs("x".repeat(200)), 4000);
  });

  it("a warning is not overwritten by the pause of the same state", () => {
    const p = new Page(running, true);
    assert.equal(p.state({ ...warned, status: "paused" }, 2000), WARNED, "the first words at once");
    const free = 2000 + leastMs(WARNED);
    for (const at of [2100, 3000, free - 1]) assert.equal(p.state({ ...warned, status: "paused" }, at), null);
    assert.equal(p.state({ ...warned, status: "paused" }, free), "Paused");
  });

  it("Paused is not overwritten by a refusal right after it", () => {
    const p = new Page(manual, true);
    p.press("pause", 1100);
    assert.equal(p.state({ status: "paused" }, 2000), "Paused");
    assert.equal(p.ack(2050, "refused"), null);
    assert.equal(p.region, "Paused");
    assert.equal(p.tick(3300), REFUSAL_WORDS.stale);
  });

  it("No answer is not emptied by the next state", () => {
    const p = new Page(manual, true);
    p.press("pause", 1100);
    p.state({}, 3000);
    assert.equal(p.tick(4100), NO_ANSWER);
    p.state({}, 4150);
    assert.equal(p.region, NO_ANSWER);
    p.state({}, 4100 + leastMs(NO_ANSWER) - 1);
    assert.equal(p.region, NO_ANSWER);
    p.state({}, 4100 + leastMs(NO_ANSWER));
    assert.equal(p.region, "");
  });

  it("Class complete is not overwritten by a refusal, and does not cut in itself", () => {
    const p = new Page(manual, true);
    p.press("pause", 1100);
    assert.equal(p.state({ status: "ended", allowed: [] }, 2000), "Class complete");
    assert.equal(p.ack(2050, "refused"), null);
    assert.equal(p.region, "Class complete");
    assert.equal(p.tick(3700), REFUSAL_WORDS.stale);
    const q = new Page(manual, true);
    q.press("pause", 1100);
    q.ack(1200, "refused");
    assert.equal(q.state({ status: "ended", allowed: [] }, 1300), null);
    assert.equal(q.tick(1200 + leastMs(REFUSAL_WORDS.stale)), "Class complete");
  });

  it("a refusal whose notice has gone is still said; the end before it", () => {
    const p = new Page(running, true);
    p.state(warned, 2000);
    p.press("pause", 2100);
    assert.equal(p.ack(2200, "refused"), null);
    p.state({ status: "ended", allowed: [] }, 3000);
    assert.equal(p.tick(6000), "Class complete");
    assert.equal(p.tick(6000 + leastMs("Class complete")), REFUSAL_WORDS.stale);
    assert.ok(6000 + leastMs("Class complete") > 2200 + NOTICE_MS);
  });

  it("of the changes of status that wait, the latest is said; what is no longer so is dropped", () => {
    const p = new Page(running, true);
    p.state(warned, 2000);
    p.state({ ...warned, status: "paused" }, 2500);
    p.state({ ...warned, status: "running" }, 3000);
    assert.equal(p.state({ ...warned, status: "running" }, 6000), "Resumed");
    const q = new Page(running, true);
    q.state(warned, 2000);
    q.state({ ...warned, status: "holding" }, 2500);
    q.state({ ...warned, status: "running" }, 3000);
    assert.equal(q.state({ ...warned, status: "running" }, 6000), null);
    assert.equal(q.region, WARNED, "still so");
  });

  it("running again is said after a heard Paused, even by way of a hold that was not", () => {
    const p = new Page(manual, true);
    assert.equal(p.state({ status: "paused" }, 2000), "Paused");
    p.state({ status: "holding" }, 2100);
    p.state({ status: "running" }, 2200);
    assert.equal(p.state({ status: "running" }, 3300), "Resumed");
  });
});

describe("companion spoken: the class", () => {
  it("says nothing for the state the page opens on, whatever it is", () => {
    for (const s of [manual, paused, variant(manual, { status: "holding" }), variant(manual, { status: "ended", allowed: [] }), recorded("not-started")]) {
      const p = new Page(s);
      assert.equal(p.opened, null, s.status);
      assert.equal(p.draw(1250), null, s.status);
    }
  });

  it("holding, paused, resumed and complete, each once", () => {
    const p = new Page();
    assert.equal(p.state({ status: "holding" }, 2000), "Holding until the next song");
    assert.equal(p.state({ status: "holding" }, 3000), null);
    assert.equal(p.state({ status: "running" }, 4000), null, "running after holding has no words");
    assert.equal(p.state({ status: "paused" }, 5000), "Paused");
    assert.equal(p.state({ status: "paused" }, 6000), null);
    assert.equal(p.state({ status: "running" }, 7000), "Resumed");
    assert.equal(p.state({ status: "ended", allowed: [] }, 8000), "Class complete");
    assert.equal(p.state({ status: "ended", allowed: [] }, 9000), null);
    assert.equal(p.tick(13_000), null, "no Not live after the end");
    assert.equal(p.drop(14_000), null);
  });

  it("the same change later is said again", () => {
    const p = new Page();
    for (const at of [2000, 4000]) {
      assert.equal(p.state({ status: "paused" }, at), "Paused");
      assert.equal(p.state({ status: "running" }, at + 1000), "Resumed");
    }
  });

  it("this phone's own pause and resume are heard once, as the state shows them, answer first or state first", () => {
    for (const [from, action, to, words] of [[manual, "pause", "paused", "Paused"], [paused, "resume", "running", "Resumed"]] as const) {
      const answerFirst = new Page(from);
      answerFirst.press(action, 1100);
      assert.equal(answerFirst.ack(1200), null, "no state shows it yet");
      assert.equal(answerFirst.state({ status: to }, 1300), words);
      assert.equal(answerFirst.tick(1500), null);
      const stateFirst = new Page(from);
      stateFirst.press(action, 1100);
      assert.equal(stateFirst.state({ status: to }, 1200), words);
      assert.equal(stateFirst.ack(1300), null);
      assert.equal(stateFirst.state({ status: to }, 1400), null);
    }
  });

  it("a pause made elsewhere while this phone's Pause is on its way is said, and so is the refusal", () => {
    const p = new Page();
    p.press("pause", 1100);
    assert.equal(p.state({ status: "paused" }, 1200), "Paused");
    assert.equal(p.ack(1300, "refused"), REFUSAL_WORDS.stale);
    assert.equal(p.region, REFUSAL_WORDS.stale);
  });

  it("applied, resumed elsewhere and paused again within the note's time: each is said", () => {
    const p = new Page();
    p.press("pause", 1100);
    p.ack(1200);
    assert.equal(p.state({ status: "paused" }, 1300), "Paused");
    assert.equal(p.state({ status: "running" }, 1600), "Resumed");
    assert.equal(p.state({ status: "paused" }, 1900), "Paused");
  });

  it("a skip to the next interval is said from the state that follows its answer, never from the old one", () => {
    const next = { ...manual.now, zone: { number: 2, name: "Endurance" } };
    const answerFirst = new Page();
    answerFirst.press("skip", 1100);
    assert.equal(answerFirst.ack(1200), null);
    assert.equal(answerFirst.draw(1250), null);
    assert.equal(answerFirst.state({ now: next }, 1300), "Next interval: 2 Endurance");
    assert.equal(answerFirst.state({ now: next }, 2000), null);
    const stateFirst = new Page();
    stateFirst.press("skip", 1100);
    assert.equal(stateFirst.state({ now: next }, 1200), null);
    assert.equal(stateFirst.ack(1300), null);
    assert.equal(stateFirst.state({ now: next }, 1500), "Next interval: 2 Endurance");
  });

  it("a new run is opened on, not changed to", () => {
    const p = new Page(manual, true);
    p.state({ status: "paused" }, 2000);
    assert.equal(p.state({ run: "Q2xhc3NSdW4tMDAwMDAwMg", status: "running" }, 3500), null);
    assert.equal(p.region, "", "Paused is no longer so");
    assert.equal(p.state({ run: "Q2xhc3NSdW4tMDAwMDAwMg", status: "paused" }, 5000), "Paused");
  });

  it("a change after No answer is said, and a late answer does not say it again", () => {
    const p = new Page();
    p.press("pause", 1100);
    assert.equal(p.state({}, 3000), null);
    assert.equal(p.tick(4100), NO_ANSWER);
    assert.equal(p.state({ status: "paused" }, 4500), "Paused");
    assert.equal(p.ack(5000), null);
  });
});

describe("companion spoken: not live and the lost link", () => {
  it("Not live after three seconds without a state, then Live again, each once", () => {
    const p = new Page();
    assert.equal(p.tick(4000), null, "three seconds exactly");
    assert.equal(p.tick(4001), "Not live. Times are estimates.");
    assert.equal(p.tick(5000), null);
    assert.equal(p.state({}, 6000), "Live again");
    assert.equal(p.state({}, 7000), null);
    assert.equal(p.tick(10_001), "Not live. Times are estimates.");
  });

  it("nothing while Reconnecting; Live again only if Not live was said", () => {
    const p = new Page();
    assert.equal(p.drop(2000), null);
    assert.equal(p.tick(6000), null);
    assert.equal(p.back(6500), null);
    assert.equal(p.state({}, 6600), null);
    const q = new Page();
    assert.equal(q.tick(4500), "Not live. Times are estimates.");
    assert.equal(q.drop(5000), null);
    assert.equal(q.back(6000), null);
    assert.equal(q.state({}, 6100), "Live again");
  });

  it("the computer away: Not live at three seconds, its plate at ten, then Live again", () => {
    const p = new Page();
    assert.equal(p.on(msg({ type: "host_status", connected: false }, 2000)), null);
    assert.equal(p.tick(4001), "Not live. Times are estimates.");
    assert.equal(p.tick(11_001), HOST_LOST);
    assert.equal(p.tick(12_000), null);
    p.on(msg({ type: "host_status", connected: true }, 13_000));
    assert.equal(p.state({}, 13_100), "Live again");
  });

  it("a lost link once; welcomed again with no state it is still Not connected (issue #1291)", () => {
    const p = new Page();
    p.drop(2000);
    assert.equal(p.tick(11_001), PHONE_LOST);
    assert.equal(p.back(12_000), null);
    assert.equal(p.tick(15_000), null);
    assert.equal(p.state({}, 15_000), "Live again");
    p.drop(16_000);
    assert.equal(p.tick(26_000), PHONE_LOST, "lost again");
  });

  it("a computer that is in but silent keeps the one plate, however long", () => {
    const p = new Page();
    p.drop(2000);
    p.tick(11_001);
    p.back(12_000);
    for (const at of [15_001, 20_000]) assert.equal(p.tick(at), null);
    const v = liveView(p.l, 20_000);
    assert.ok(v.kind === "lost" && v.phone);
    p.drop(23_000);
    assert.equal(p.back(24_000), null);
  });

  it("said to be away at the welcome, then in again: the computer's plate until a state (issue #1291)", () => {
    const p = new Page();
    p.drop(2000);
    p.tick(11_001);
    assert.equal(p.back(12_000, false), HOST_LOST);
    assert.equal(p.on(msg({ type: "host_status", connected: true }, 13_000)), null);
    const v = liveView(p.l, 13_000);
    assert.ok(v.kind === "lost" && !v.phone);
    assert.equal(p.region, HOST_LOST);
    assert.equal(p.state({}, 13_500), "Live again");
  });

  it("welcomed again over an old state it stays Reconnecting; over a fresh one it never shows it again", () => {
    const old = new Page();
    old.drop(2000);
    old.back(5000);
    const v = liveView(old.l, 5000);
    assert.ok(v.kind === "run" && v.top.link?.text === "Reconnecting");
    const fresh = new Page();
    fresh.drop(2000);
    fresh.back(3000);
    for (const at of [3000, 4500]) {
      const w = liveView(fresh.l, at);
      assert.ok(w.kind === "run" && w.top.link?.text !== "Reconnecting", String(at));
    }
  });

  it("connecting once across the tries, and its lost plate once", () => {
    let told: Told = NOTHING_TOLD;
    let l: Live = { ...new Page().l, state: null, conn: "connecting", welcomed: false };
    const said: string[] = [];
    for (const e of [{ type: "connecting", at: 1000 }, { type: "closed", code: 1006, at: 6000 }, { type: "connecting", at: 11_000 }, { type: "closed", code: 1006, at: 16_000 }] as const) {
      l = step(l, e);
      const r = tell(told, { page: "live", live: l, view: liveView(l, e.at), at: e.at });
      told = r.told;
      if (r.words) said.push(r.words);
    }
    assert.deepEqual(said, ["Getting the class from the computer", PHONE_LOST]);
  });
});

describe("companion spoken: notices, notes and errors", () => {
  it("each note and refusal once, the same words for a new one again", () => {
    const p = new Page();
    for (const [at, id] of [[1100, ID], [2000, ID2]] as const) {
      p.press("nudge", at, id);
      assert.equal(p.ack(at + 100, "applied", id), "Back 5\u00a0s");
      assert.equal(p.draw(at + 200), null);
    }
    for (const at of [2500, 2800]) {
      p.press("pause", at);
      assert.equal(p.ack(at + 100, "refused"), REFUSAL_WORDS.stale);
      assert.equal(p.draw(at + 200), null);
    }
  });

  it("a warning once while it lasts: not again after a refusal or a short Not live (issue #1291)", () => {
    const p = new Page(running);
    const warned = { link: warning, allowed: ["pause" as const, "undo_resync" as const] };
    assert.equal(p.state(warned, 2000), WARNED);
    p.press("pause", 2100);
    assert.equal(p.ack(2200, "refused"), REFUSAL_WORDS.stale);
    assert.equal(p.state(warned, 3000), null);
    assert.equal(p.state(warned, 2200 + NOTICE_MS - 1000), null);
    assert.equal(p.tick(2200 + NOTICE_MS), null, "the refusal gone, the warning back");
    assert.equal(p.tick(9000), "Not live. Times are estimates.");
    assert.equal(p.state(warned, 9500), "Live again");
    assert.equal(p.state({ link: running.link, allowed: ["pause"] }, 10_000), null);
    assert.equal(p.state(warned, 11_000), WARNED, "a new warning with the same words");
  });

  it("two at once: one is said, the other after it, and Class complete wins", () => {
    const p = new Page(running);
    const warned = { link: warning, allowed: ["pause" as const, "undo_resync" as const] };
    assert.equal(p.state({ ...warned, status: "paused" }, 2000), WARNED);
    assert.equal(p.tick(2250), "Paused");
    assert.equal(p.tick(6000), "Not live. Times are estimates.");
    assert.equal(p.state({ status: "holding" }, 7000), "Holding until the next song", "not Live again");
    assert.equal(p.tick(8000), null, "and Live again is not owed");
    const q = new Page();
    q.press("pause", 1100);
    q.ack(1200, "refused");
    assert.equal(q.state({ status: "ended", allowed: [] }, 1300), "Class complete");
  });

  it("the region is emptied after 10 s, or after their time once the words are no longer so", () => {
    const p = new Page(manual, true);
    p.state({ status: "ended", allowed: [] }, 2000);
    assert.equal(p.draw(11_999), null);
    assert.equal(p.region, "Class complete");
    p.draw(12_000);
    assert.equal(p.region, "");
    const q = new Page(manual, true);
    q.tick(4500);
    q.state({}, 7000);
    assert.equal(q.region, "Live again");
    q.drop(7100);
    q.draw(7000 + leastMs("Live again") - 1);
    assert.equal(q.region, "Live again", "not before their time");
    q.draw(7000 + leastMs("Live again"));
    assert.equal(q.region, "", "no longer live");
  });

  it("a code error when it is made, not when the page is drawn again", () => {
    const error = { field: "class", text: "Codes are 8 letters" } as const;
    const a = tell(NOTHING_TOLD, { page: "entry", error, at: 0 });
    assert.equal(a.words, error.text);
    const b = tell(a.told, { page: "entry", error, at: 5000 });
    assert.equal(b.words, null);
    assert.equal(tell(b.told, { page: "entry", error: { ...error }, at: 10_000 }).words, error.text);
  });
});
