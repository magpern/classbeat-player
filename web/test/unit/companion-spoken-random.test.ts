// The screen reader's rule (src/companion/core/spoken.ts) over many orders of events, from fixed
// seeds: no words leave the region before their time, what stays past it is so, the end is said,
// the last thing heard about the class is its state and no event is said twice. Every result of
// this phone's press that is still so is said, a refusal or missing answer unless a press made
// later has worked, and none of those after it has. The results come in the order of the presses,
// after the class's changes, equal waiting ones once, and no note from before a lost link. On the
// entry page "Two phones already" is said once for each try that ends in it. The events keep to
// what the connection can do; the states are free, since anyone may change the class.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isLive, press, startLive, step } from "../../src/companion/core/session.ts";
import type { Event, Live, Pending } from "../../src/companion/core/session.ts";
import { COMPLETE, HOLDING, LIVE_AGAIN, NOTHING_TOLD, NOT_LIVE, PAUSED, RESUMED, leastMs, tell } from "../../src/companion/core/spoken.ts";
import type { Told } from "../../src/companion/core/spoken.ts";
import { liveView } from "../../src/companion/core/view.ts";
import type { LiveView } from "../../src/companion/core/view.ts";
import { CONNECTING, FULL_TITLE, NO_ANSWER, REFUSAL_WORDS, joined, lostWords } from "../../src/companion/core/words.ts";
import { msg, recorded, stateMsg, variant } from "../lib/companion-states.ts";

const SEEDS = 600;
const EVENTS = 80;
const base = recorded("following-locked");
const STATUSES = ["running", "running", "paused", "holding", "ended"] as const;
const PHONE = joined(lostWords(true));
const HOST = joined(lostWords(false));
const REFUSALS = new Set<string>([...Object.values(REFUSAL_WORDS), NO_ANSWER]);

/** A press that was answered: what it did, until it is no longer so. */
interface Done {
  readonly press: Pending;
  readonly seq: number;
  readonly run: string;
  readonly at: number;
  words: string | null;
  index: number;
  so: boolean;
  /** How long the page has been live while it was so: time in which it could be said. */
  live: number;
  /** When the words were known. */
  wordsAt: number;
  /** The link was lost or a plate stood for the class: a note not said by then never is. */
  cut: boolean;
}
/** Live for this long while so, whatever waits before it has been said. */
const OWED_AFTER_MS = 20_000;

/** Written out here, apart from the page's own rule: whether the result is still so in this state. */
function stillDone(d: Done, l: Live): void {
  const s = l.state!;
  if (s.run !== d.run || s.status === "ended") d.so = false;
  if (!d.so) return;
  const later = s.seq > d.seq;
  const { action, skipTo, deltaMs } = d.press;
  if (d.words === null && (skipTo !== "interval" || action !== "skip" || later)) {
    d.index = s.now.index;
    // The next interval's words are known only from the state that names it, however early the answer.
    const answered = !(action === "skip" && skipTo === "interval") && l.note?.kind === "done" && l.note.press.id === d.press.id;
    d.wordsAt = answered ? d.at : l.stateAt;
    d.words = action === "nudge" ? `${deltaMs === -5000 ? "Back" : "Forward"} 5\u00a0s` : action === "undo_resync" ? "Undone: manual clock" : skipTo === "song" ? "Next song" : `Next interval: ${s.now.zone.number} ${s.now.zone.name}`;
  }
  if (!later) return;
  if (action === "nudge" || action === "undo_resync") d.so = s.link.mode === "manual";
  else if (skipTo === "song") d.so = s.link.mode === "following";
  else d.so = s.now.index === d.index;
}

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
  let interval = 0;
  const results: Done[] = [];
  const refused: { words: string; pressAt: number; at: number }[] = [];
  const worked: { pressAt: number; at: number }[] = [];
  const said: { words: string; at: number }[] = [];
  const lateAnswers = new Set<number>();
  const log: string[] = [];
  /** Changes of status and new warnings and refusals, against the words heard for them. */
  const happened: Record<string, number> = {};
  const heard: Record<string, number> = {};
  const count = (to: Record<string, number>, key: string): void => void (to[key] = (to[key] ?? 0) + 1);
  let lastStatusWords = "";
  let endedRun = "";
  /** The words of the latest change of status, until they are heard. */
  let unsaid = "";
  /** What was last written, and when. */
  let written = { words: "", at: 0 };
  const where = (): string => `seed ${seed}: ${log.slice(-14).join(" | ")}`;

  /** When the page was last looked at, if it was live then. */
  let liveAt: number | null = null;
  const draw = (): void => {
    const view = liveView(l, at);
    const now = isLive(l, at) ? at : null;
    if (now !== null && liveAt !== null) for (const d of results) if (d.so) d.live += now - liveAt;
    liveAt = now;
    if (l.conn !== "open" || !l.hostIn || view.kind === "lost") {
      for (const d of results) {
        if (!said.some((h) => h.words === d.words && h.at >= d.wordsAt)) d.cut = true;
        if (d.words === null) d.so = false;
      }
    }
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
        if (region === unsaid) unsaid = "";
        said.push({ words: region, at });
        if (/^(Back|Forward|Next|Undone)/.test(region)) {
          // A note stands for results known since it was last said: equal ones that waited are one.
          const since = said.slice(0, -1).findLast((h) => h.words === region)?.at ?? -1;
          assert.ok(results.some((d) => d.words === region && !d.cut && d.wordsAt > since && d.wordsAt <= at), `"${region}" said twice, or after a lost link; ${where()}`);
          // The class's changes come first.
          assert.ok(at - l.stateAt <= 3000 || said.findLast((h) => h.words === NOT_LIVE || h.words === LIVE_AGAIN)?.words === NOT_LIVE, `"${region}" before "Not live"; ${where()}`);
          assert.equal(unsaid, "", `"${region}" before "${unsaid}"; ${where()}`);
        }
        // The end of a run that a new one has replaced is still said, and says nothing about the new one.
        const oldEnd = region === COMPLETE && l.state?.run !== endedRun;
        if ([PAUSED, RESUMED, HOLDING, COMPLETE].includes(region) && !oldEnd) lastStatusWords = region;
      }
    }
    // Words past their time are still so, or gone.
    if (!written.words || at - written.at >= leastMs(written.words)) assert.ok(isSo(region, l, view, at), `"${region}" is not so; ${where()}`);
  };

  const send = (e: Event): void => {
    const before = l;
    l = step(l, e);
    const flash = l.notice;
    // Answered after its 3 s: its place in the order had passed.
    if (flash && flash !== before.notice && flash.kind === "refused" && before.late.some((x) => x.id === flash.press.id)) lateAnswers.add(flash.press.at);
    if (flash && flash !== before.notice && flash.kind !== "done") refused.push({ words: flash.kind === "refused" ? REFUSAL_WORDS[flash.reason] : NO_ANSWER, pressAt: flash.press.at, at });
    const was = before.state;
    const now = l.state;
    if (now && was && was.run === now.run && was.status !== now.status && now.status === "ended") endedRun = now.run;
    if (now && was !== now) {
      if (!was || was.run !== now.run) lastStatusWords = unsaid = "";
      // "Resumed" also after a heard "Paused" by way of a hold that was not said.
      else if (was.status !== now.status) {
        unsaid = now.status === "paused" ? PAUSED : now.status === "holding" ? HOLDING : now.status === "ended" ? COMPLETE : was.status === "paused" || lastStatusWords === PAUSED ? RESUMED : "";
        count(happened, unsaid);
      }
    }
    const a = now?.link.announcement;
    if (a && JSON.stringify([was?.run, was?.link.announcement]) !== JSON.stringify([now?.run, a])) count(happened, "warning");
    if (l.note && l.note !== before.note && l.note.kind === "done") {
      const { press: p, seq: onScreen } = l.note;
      if (before.late.some((x) => x.id === p.id)) lateAnswers.add(p.at);
      worked.push({ pressAt: p.at, at });
      if (p.action !== "pause" && p.action !== "resume") {
        count(happened, "note");
        // A second skip to the next interval before a state: the first one's interval is never shown.
        if (p.action === "skip" && p.skipTo === "interval") for (const d of results) if (d.words === null && d.press.action === "skip" && d.press.skipTo === "interval") d.so = false;
        results.push({ press: p, seq: onScreen, run: now!.run, at, words: null, index: -1, so: true, live: 0, wordsAt: Infinity, cut: false });
      }
    }
    for (const d of results) stillDone(d, l);
    log.push(`${at} ${e.type === "message" ? e.msg.type + (e.msg.type === "companion_state" ? ` ${e.msg.state.status}` : e.msg.type === "ack" ? ` ${e.msg.result}` : "") : e.type}`);
    draw();
  };

  const sendState = (): void => {
    const allowed = status === "paused" ? (["resume", "skip", "nudge"] as const) : status === "ended" ? ([] as const) : (["pause", "skip", "nudge"] as const);
    const link = announcement ? { mode: "following" as const, state: "locked" as const, canUndo: status !== "ended", announcement } : { mode: "manual" as const, state: "manual" as const, canUndo: false, announcement: null };
    const can = announcement && status !== "ended" ? [...allowed.filter((x) => x !== "nudge"), "undo_resync" as const] : [...allowed];
    const zone = { number: 1 + (interval % 5), name: `Zone ${interval % 5}` };
    send(stateMsg(variant(base, { run: `Q2xhc3NSdW4tMDAwMDAw${["MQ", "Mg", "Mw", "NA"][runNo % 4]}`, seq: ++seq, status, now: { ...base.now, index: interval, zone }, link, allowed: can }), at));
  };
  const connect = (hostConnected: boolean): void => {
    send({ type: "connecting", at });
    send(msg({ type: "welcome", role: "controller", slot: 1, hostConnected } as never, at));
  };

  connect(true);
  sendState();
  for (let k = 0; k < EVENTS; k += 1) {
    // Half the seeds are calm, with the class's states close together, as the computer sends them.
    at += pick(seed % 2 ? [50, 250, 250, 1000, 1000, 1000] : [50, 250, 250, 1000, 1000, 3200, 4500, 11_000]);
    const open = l.conn === "open";
    const what = rand();
    if (what < 0.3 && open && l.hostIn) {
      // A class ends seldom, so that the results of presses often stay so to the end of a run.
      if (rand() < 0.5) status = status === "ended" ? "ended" : rand() < 0.05 ? "ended" : pick(STATUSES.filter((x) => x !== "ended"));
      if (rand() < 0.1) announcement = announcement ? null : { kind: "resynced_back", seconds: pick([15, 30]) };
      if (rand() < 0.03) {
        runNo += 1;
        status = pick(STATUSES);
      }
      if (rand() < 0.15) interval += 1;
      sendState();
    } else if (what < 0.5) send({ type: "tick", at });
    else if (what < 0.65) {
      const action = pick(["pause", "resume", "skip", "nudge", "undo_resync"] as const);
      const p = press(l, action, `press-${++presses}`, at, action === "nudge" ? -5000 : undefined);
      if (p) {
        l = p.live;
        log.push(`${at} press ${action}`);
        draw();
      }
    } else if (what < 0.71 && open) {
      // Two presses in a row, the second answered first: applied, or refused at once as the server
      // does over its rate. The computer answers the first a moment later.
      const [a, b] = [`press-${++presses}`, `press-${++presses}`];
      const make = (action: "pause" | "skip" | "nudge", id: string): boolean => {
        const p = press(l, action, id, at, action === "nudge" ? -5000 : undefined);
        if (p) l = p.live;
        return !!p;
      };
      const first = make(pick(["nudge", "skip"] as const), a);
      at += 50;
      if (make(pick(["pause", "skip", "nudge", "nudge"] as const), b)) {
        log.push(`${at} two presses`);
        draw();
        const result = rand() < 0.5 ? "applied" : "refused";
        at += 10;
        send(msg({ type: "ack", id: b, result, reason: result === "refused" ? "rate" : null }, at));
        at += 250;
        if (first) send(msg({ type: "ack", id: a, result: "applied", reason: null }, at));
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
    // The page ticks four times a second: an unanswered press times out.
    send({ type: "tick", at });
  }

  const agrees: Record<string, readonly string[]> = { [PAUSED]: ["paused"], [RESUMED]: ["running"], [HOLDING]: ["holding", "running"], [COMPLETE]: ["ended"], "": [...STATUSES] };
  assert.ok(agrees[lastStatusWords].includes(status), `last heard "${lastStatusWords}", the class is ${status}; ${where()}`);
  for (const words of [PAUSED, RESUMED, HOLDING]) assert.ok((heard[words] ?? 0) <= (happened[words] ?? 0), `"${words}" said more often than it happened; ${where()}`);
  const total = (like: RegExp): number => Object.entries(heard).reduce((n, [w, times]) => n + (like.test(w) ? times : 0), 0);
  assert.ok(total(/^Resynced/) <= (happened.warning ?? 0), `a warning said more often than it came; ${where()}`);
  assert.ok(total(/^(Back|Forward|Next|Started|Undone)/) <= (happened.note ?? 0), `a note said more often than it came; ${where()}`);
  assert.equal(told.queue.length, 0, `nothing waits when all is quiet; ${where()}`);
  assert.equal(heard[COMPLETE] ?? 0, happened[COMPLETE] ?? 0, `the end is said each time; ${where()}`);
  // Each result that is still so, or stayed so long enough, was said after its answer, unless the
  // link was lost first. Equal ones may share one saying.
  for (const d of results.filter((x) => (x.so || x.live >= OWED_AFTER_MS) && !x.cut && x.words !== null)) {
    assert.ok(said.some((h) => h.words === d.words && h.at >= d.at), `"${d.words}" of the press at ${d.press.at} never said; ${where()}`);
  }
  // The results come in the order of the presses: each saying can be given a press no earlier than
  // the one before it (the earliest that fits), leaving out answers that came after their 3 s.
  let last = 0;
  for (const h of said.filter((x) => REFUSALS.has(x.words) || /^(Back|Forward|Next|Undone)/.test(x.words))) {
    const all = [...results.filter((d) => d.words === h.words && d.wordsAt <= h.at).map((d) => d.press.at), ...refused.filter((r) => r.words === h.words && r.at <= h.at).map((r) => r.pressAt)];
    const fits = all.filter((p) => p >= last && !lateAnswers.has(p));
    if (fits.length) last = Math.min(...fits);
    else assert.ok(all.some((p) => lateAnswers.has(p)), `"${h.words}" at ${h.at} out of the presses' order; ${where()}`);
  }
  const overtaken = (pressAt: number, by: number): boolean => worked.some((w) => w.pressAt >= pressAt && w.at <= by);
  for (const r of refused) assert.ok(overtaken(r.pressAt, Infinity) || said.some((h) => h.words === r.words && h.at >= r.at), `"${r.words}" of the press at ${r.pressAt} never said; ${where()}`);
  for (const h of said.filter((x) => REFUSALS.has(x.words))) {
    assert.ok(refused.some((r) => r.words === h.words && r.at <= h.at && !overtaken(r.pressAt, h.at)), `"${h.words}" at ${h.at} said after a later press that worked; ${where()}`);
  }
  for (const words of REFUSALS) assert.ok((heard[words] ?? 0) <= refused.filter((r) => r.words === words).length, `"${words}" said more often than it happened; ${where()}`);
  for (const k of Object.keys(totals)) totals[k as keyof typeof totals] += { notes: said.filter((h) => /^(Back|Forward|Next|Undone)/.test(h.words)).length, refused: refused.length, dropped: refused.filter((r) => overtaken(r.pressAt, Infinity)).length }[k as keyof typeof totals];
}

/** Over all seeds, so that each rule is seen to be met by something. */
const totals = { notes: 0, refused: 0, dropped: 0 };

/**
 * The entry page's tries: each is answered "Two phones already" or with another error; typing takes
 * an error away. Returns how often the title was owed and heard.
 */
function entryRun(seed: number): number {
  const rand = random(seed);
  let told: Told = NOTHING_TOLD;
  let at = 1000;
  let full = false;
  let asking = false;
  let error: { field: "control"; text: string } | null = null;
  /** The latest try ended in "Two phones already", and its title has not been heard. */
  let owed = false;
  let heard = 0;
  for (let k = 0; k < EVENTS + 40; k += 1) {
    at += rand() < 0.5 ? 100 : 5000;
    const what = k < EVENTS ? rand() : 1;
    if (what < 0.2 && !asking) {
      asking = true;
      error = null;
      owed = false;
    } else if (what < 0.5 && asking) {
      asking = false;
      if (rand() < 0.5) {
        full = true;
        owed = true;
      } else error = { field: "control", text: "Something went wrong. Try again." };
    } else if (what < 0.7) error = null;
    else if (what < 0.75 && !asking) error = { field: "control", text: "Codes are 8 letters" };
    const r = tell(told, { page: "entry", error, full, asking, at });
    told = r.told;
    if (r.words?.replace(/\u00a0$/, "") === FULL_TITLE) {
      assert.ok(owed, `seed ${seed}: the title without a try's answer at ${at}`);
      owed = false;
      heard += 1;
    }
  }
  assert.ok(!owed, `seed ${seed}: a try ended in "Two phones already" and was not heard`);
  return heard;
}

describe("companion spoken: many orders of events", () => {
  it(`the last words are so, nothing twice, every refusal (${SEEDS} seeds)`, () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) run(seed);
    assert.ok(totals.notes > SEEDS / 20 && totals.refused > SEEDS / 4 && totals.dropped > 0, JSON.stringify(totals));
  });

  it(`"Two phones already" once for each try that ends in it (${SEEDS} seeds)`, () => {
    let heard = 0;
    for (let seed = 1; seed <= SEEDS; seed += 1) heard += entryRun(seed);
    assert.ok(heard > SEEDS, String(heard));
  });
});
