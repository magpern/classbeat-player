// What a screen reader is told and when (src/companion/core/spoken.ts; companion.md, "What a screen
// reader is told"): the table, on recorded states and a clock the test sets.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NOTICE_MS, press, step } from "../../src/companion/core/session.ts";
import type { Event, Live } from "../../src/companion/core/session.ts";
import { NOTHING_TOLD, tell } from "../../src/companion/core/spoken.ts";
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

/** The page: a session, and everything told about it. */
class Page {
  l: Live;
  private told: Told = NOTHING_TOLD;
  private at = 1000;
  private seq: number;
  readonly opened: string | null;

  constructor(state = manual) {
    this.l = connected(state, this.at);
    this.seq = state.seq;
    this.opened = this.draw(this.at);
  }

  draw(at: number): string | null {
    this.at = at;
    const r = tell(this.told, { page: "live", live: this.l, view: liveView(this.l, at), at });
    this.told = r.told;
    return r.words;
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

  press(action: "pause" | "resume" | "nudge", at: number, id = ID): string | null {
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

  it("this phone's own pause is said by its note alone, answer first or state first", () => {
    const answerFirst = new Page();
    answerFirst.press("pause", 1100);
    assert.equal(answerFirst.ack(1200), "Paused");
    assert.equal(answerFirst.state({ status: "paused" }, 1300), null);
    const stateFirst = new Page();
    stateFirst.press("pause", 1100);
    assert.equal(stateFirst.state({ status: "paused" }, 1200), null);
    assert.equal(stateFirst.ack(1300), "Paused");
    assert.equal(stateFirst.tick(1500), null);
  });

  it("this phone's own resume too; a computer's resume after this phone's pause is said", () => {
    const p = new Page(paused);
    p.press("resume", 1100);
    assert.equal(p.state({ status: "running" }, 1200), null);
    assert.equal(p.ack(1300), "Resumed");
    const q = new Page();
    q.press("pause", 1100);
    q.ack(1200);
    q.state({ status: "paused" }, 1300);
    assert.equal(q.state({ status: "running" }, 2000), "Resumed");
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
    assert.deepEqual(liveView(p.l, 12_000), liveView({ ...p.l, conn: "down" }, 12_000));
    assert.equal(p.tick(15_000), null, "3 s after the welcome, not yet over");
    assert.equal(p.state({}, 15_000), null);
    p.drop(16_000);
    assert.equal(p.tick(26_000), PHONE_LOST, "lost again");
  });

  it("once the first state's time is up, or the computer is said to be away: Computer not connected", () => {
    const p = new Page();
    p.drop(2000);
    p.tick(11_001);
    p.back(12_000);
    assert.equal(p.tick(15_001), HOST_LOST);
    const q = new Page();
    q.drop(2000);
    q.tick(11_001);
    assert.equal(q.back(12_000, false), HOST_LOST);
  });

  it("a short drop: welcomed again with no state it stays Reconnecting", () => {
    const p = new Page();
    p.drop(2000);
    p.back(5000);
    const v = liveView(p.l, 5000);
    assert.ok(v.kind === "run" && v.top.link?.text === "Reconnecting");
  });

  it("connecting once across the tries, and its lost plate once", () => {
    let told: Told = NOTHING_TOLD;
    let l: Live = { ...new Page().l, state: null, conn: "connecting", welcomed: false };
    const said: string[] = [];
    for (const e of [{ type: "connecting", at: 1 }, { type: "closed", code: 1006, at: 2 }, { type: "connecting", at: 3 }, { type: "closed", code: 1006, at: 4 }] as const) {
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

  it("two at once: one is said, and Class complete wins", () => {
    const p = new Page(running);
    const warned = { link: warning, allowed: ["pause" as const, "undo_resync" as const] };
    assert.equal(p.state({ ...warned, status: "paused" }, 2000), WARNED, "the warning, not Paused");
    assert.equal(p.tick(6000), "Not live. Times are estimates.");
    assert.equal(p.state({ status: "holding" }, 7000), "Holding until the next song", "not Live again");
    assert.equal(p.tick(8000), null, "and Live again is not owed");
    const q = new Page();
    q.press("pause", 1100);
    q.ack(1200, "refused");
    assert.equal(q.state({ status: "ended", allowed: [] }, 1300), "Class complete");
  });

  it("a code error when it is made, not when the page is drawn again", () => {
    const error = { field: "class", text: "Codes are 8 letters" } as const;
    const a = tell(NOTHING_TOLD, { page: "entry", error });
    assert.equal(a.words, error.text);
    const b = tell(a.told, { page: "entry", error });
    assert.equal(b.words, null);
    assert.equal(tell(b.told, { page: "entry", error: { ...error } }).words, error.text);
  });
});
