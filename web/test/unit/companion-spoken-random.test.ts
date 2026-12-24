// The screen reader's rule (src/companion/core/spoken.ts) over many orders of events, from fixed
// seeds: no words leave the region before their time, what stays past it is so, the end is said, the last thing heard about the class is its state, no event is
// said twice and every refusal is said. The events keep to what the connection can do; the states
// are free, since anyone may change the class.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isLive, press, startLive, step } from "../../src/companion/core/session.ts";
import type { Event, Live } from "../../src/companion/core/session.ts";
import { COMPLETE, HOLDING, LIVE_AGAIN, NOTHING_TOLD, NOT_LIVE, PAUSED, RESUMED, leastMs, tell } from "../../src/companion/core/spoken.ts";
import type { Told } from "../../src/companion/core/spoken.ts";
import { liveView } from "../../src/companion/core/view.ts";
import type { LiveView } from "../../src/companion/core/view.ts";
import { CONNECTING, REFUSAL_WORDS, joined, lostWords } from "../../src/companion/core/words.ts";
import { msg, recorded, stateMsg, variant } from "../lib/companion-states.ts";

const SEEDS = 600;
const EVENTS = 80;
const base = recorded("following-locked");
const STATUSES = ["running", "running", "paused", "holding", "ended"] as const;
const PHONE = joined(lostWords(true));
const HOST = joined(lostWords(false));
const REFUSALS = new Set<string>(Object.values(REFUSAL_WORDS));

/** A small fixed-seed generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Whether the words may stand on the page as it is. */
function isSo(words: string, l: Live, view: LiveView, at: number): boolean {
  const status = l.state?.status;
  if (words === PAUSED) return status === "paused";
  if (words === RESUMED) return status === "running";
  if (words === HOLDING) return status === "holding";
  if (words === COMPLETE) return status === "ended";
  if (words === NOT_LIVE) return !isLive(l, at);
  if (words === LIVE_AGAIN) return isLive(l, at);
  if (words === PHONE) return view.kind === "lost" && view.phone;
  if (words === HOST) return view.kind === "lost" && !view.phone;
  if (words === CONNECTING) return view.kind === "connecting";
  return true;
}

function run(seed: number): void {
  const rand = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  let l = startLive();
  let told: Told = NOTHING_TOLD;
  let at = 1000;
  let seq = 0;
  let region = "";
  let runNo = 1;
  let status: (typeof STATUSES)[number] = "running";
  let announcement: { kind: "resynced_back"; seconds: number } | null = null;
  let presses = 0;
  const log: string[] = [];
  /** Changes of status and new warnings and refusals, against the words heard for them. */
  const happened: Record<string, number> = {};
  const heard: Record<string, number> = {};
  const count = (to: Record<string, number>, key: string): void => void (to[key] = (to[key] ?? 0) + 1);
  let lastStatusWords = "";
  /** What was last written, and when. */
  let written = { words: "", at: 0 };
  const where = (): string => `seed ${seed}: ${log.slice(-14).join(" | ")}`;

  const draw = (): void => {
    const view = liveView(l, at);
    const r = tell(told, { page: "live", live: l, view, at });
    told = r.told;
    if (r.words !== null) {
      // No words leave the region before their time.
      if (written.words) assert.ok(at - written.at >= leastMs(written.words), `"${written.words}" left after ${at - written.at} ms; ${where()}`);
      written = { words: r.words.replace(/\u00a0$/, ""), at };
      // The trailing space of words said again is no part of them.
      region = r.words.replace(/\u00a0$/, "");
      if (region) {
        log.push(`${at} "${region}"`);
        count(heard, region);
        if ([PAUSED, RESUMED, HOLDING, COMPLETE].includes(region)) lastStatusWords = region;
      }
    }
    // Words past their time are still so, or gone.
    if (!written.words || at - written.at >= leastMs(written.words)) assert.ok(isSo(region, l, view, at), `"${region}" is not so; ${where()}`);
  };

  const send = (e: Event): void => {
    const before = l;
    l = step(l, e);
    if (l.notice && l.notice !== before.notice && l.notice.kind === "refused") count(happened, REFUSAL_WORDS[l.notice.reason]);
    const was = before.state;
    const now = l.state;
    if (now && was !== now) {
      if (!was || was.run !== now.run) lastStatusWords = "";
      // "Resumed" also after a heard "Paused" by way of a hold that was not said.
      else if (was.status !== now.status) count(happened, now.status === "paused" ? PAUSED : now.status === "holding" ? HOLDING : now.status === "ended" ? COMPLETE : was.status === "paused" || lastStatusWords === PAUSED ? RESUMED : "");
    }
    const a = now?.link.announcement;
    if (a && JSON.stringify([was?.run, was?.link.announcement]) !== JSON.stringify([now?.run, a])) count(happened, "warning");
    if (l.note && l.note !== before.note) count(happened, "note");
    log.push(`${at} ${e.type === "message" ? e.msg.type + (e.msg.type === "companion_state" ? ` ${e.msg.state.status}` : e.msg.type === "ack" ? ` ${e.msg.result}` : "") : e.type}`);
    draw();
  };

  const sendState = (): void => {
    const allowed = status === "paused" ? (["resume", "skip", "nudge"] as const) : status === "ended" ? ([] as const) : (["pause", "skip", "nudge"] as const);
    const link = announcement ? { mode: "following" as const, state: "locked" as const, canUndo: false, announcement } : { mode: "manual" as const, state: "manual" as const, canUndo: false, announcement: null };
    const can = announcement ? allowed.filter((x) => x !== "nudge") : [...allowed];
    send(stateMsg(variant(base, { run: `Q2xhc3NSdW4tMDAwMDAw${["MQ", "Mg", "Mw", "NA"][runNo % 4]}`, seq: ++seq, status, link, allowed: can }), at));
  };
  const connect = (hostConnected: boolean): void => {
    send({ type: "connecting", at });
    send(msg({ type: "welcome", role: "controller", slot: 1, hostConnected } as never, at));
  };

  connect(true);
  sendState();
  for (let k = 0; k < EVENTS; k += 1) {
    at += pick([50, 250, 250, 1000, 1000, 3200, 4500, 11_000]);
    const open = l.conn === "open";
    const what = rand();
    if (what < 0.3 && open && l.hostIn) {
      if (rand() < 0.5) status = status === "ended" ? "ended" : pick(STATUSES);
      if (rand() < 0.1) announcement = announcement ? null : { kind: "resynced_back", seconds: pick([15, 30]) };
      if (rand() < 0.03) {
        runNo += 1;
        status = pick(STATUSES);
      }
      sendState();
    } else if (what < 0.5) send({ type: "tick", at });
    else if (what < 0.65) {
      const action = pick(["pause", "resume", "skip", "nudge"] as const);
      const p = press(l, action, `press-${++presses}`, at, action === "nudge" ? -5000 : undefined);
      if (p) {
        l = p.live;
        log.push(`${at} press ${action}`);
        draw();
      }
    } else if (what < 0.8 && open && l.pending.length + l.late.length > 0) {
      const id = pick([...l.pending, ...l.late]).id;
      const result = rand() < 0.5 ? "applied" : "refused";
      send(msg({ type: "ack", id, result, reason: result === "refused" ? pick(["stale", "not_allowed"] as const) : null }, at));
    } else if (what < 0.86 && open) send(msg({ type: "host_status", connected: !l.hostIn }, at));
    else if (what < 0.92 && open) send({ type: "closed", code: 1006, at });
    else if (!open) connect(rand() < 0.8);
  }

  // Everything comes back and settles: the computer in, and states every second.
  if (l.conn !== "open") connect(true);
  if (!l.hostIn) send(msg({ type: "host_status", connected: true }, at));
  for (let k = 0; k < 400; k += 1) {
    at += 250;
    sendState();
  }

  const agrees: Record<string, readonly string[]> = { [PAUSED]: ["paused"], [RESUMED]: ["running"], [HOLDING]: ["holding", "running"], [COMPLETE]: ["ended"], "": [...STATUSES] };
  assert.ok(agrees[lastStatusWords].includes(status), `last heard "${lastStatusWords}", the class is ${status}; ${where()}`);
  for (const words of [PAUSED, RESUMED, HOLDING]) assert.ok((heard[words] ?? 0) <= (happened[words] ?? 0), `"${words}" said more often than it happened; ${where()}`);
  const total = (like: RegExp): number => Object.entries(heard).reduce((n, [w, times]) => n + (like.test(w) ? times : 0), 0);
  assert.ok(total(/^Resynced/) <= (happened.warning ?? 0), `a warning said more often than it came; ${where()}`);
  assert.ok(total(/^(Back|Forward|Next|Started|Undone)/) <= (happened.note ?? 0), `a note said more often than it came; ${where()}`);
  assert.equal(told.queue.length, 0, `nothing waits when all is quiet; ${where()}`);
  assert.equal(heard[COMPLETE] ?? 0, happened[COMPLETE] ?? 0, `the end is said each time; ${where()}`);
  for (const words of REFUSALS) assert.equal(heard[words] ?? 0, happened[words] ?? 0, `refusals "${words}"; ${where()}`);
}

describe("companion spoken: many orders of events", () => {
  it(`the last words are so, nothing twice, every refusal (${SEEDS} seeds)`, () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) run(seed);
  });
});
