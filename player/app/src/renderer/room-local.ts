// The room window's two <audio> elements for local playback (ADR 0017 section 3): each does what its
// slot of the shell's cue says and tells the shell where it is. It gets only the cue (per slot a
// `cbp-local://play/<id>` URL or none, a position and the song's fade; play or pause) and answers
// through the one callback it is given; it reaches no preload, no network and no file. Each element
// sets its own gain from its position, equal-power over an overlap (core/music-files/local-cue.ts
// `gainAt`), and pauses at its song's stop. The shell steers the class clock from the reports.
import { gainAt, parseLocalCue } from "../core/music-files/local-cue.ts";
import type { Fade } from "../core/music-files/local-cue.ts";

/** What one element says back: the cue answered, its slot, the position in ms, playing, failed, the decoded length in ms (null: not known yet) and when the position was read (`Date.now()`: the shell may take long to get to the report). */
export type LocalReportFn = (seq: number, slot: 0 | 1, positionMs: number, playing: boolean, failed: boolean, durationMs: number | null, sentAt: number) => void;

export interface LocalDriver {
  /** A cue from the shell; one that is malformed or older than the last is ignored. */
  cue(raw: unknown): void;
  /** Stops the reports and the gain updates (the page is going away). */
  stop(): void;
}

/** How often each element reports where it is. */
export const REPORT_MS = 1000;
/** How often each element's gain follows its position: smooth enough for a fade, cheap enough to idle. */
export const GAIN_MS = 50;
/** An element already this close to the cued position is not moved: a resent cue does not stutter. */
export const SEEK_MS = 250;

interface Element {
  readonly audio: HTMLAudioElement;
  readonly slot: 0 | 1;
  hasSource: boolean;
  fade: Fade | null;
  failedFor: number;
  /** The length last reported for this source (null: none yet, or not known). */
  said: number | null;
  /** Counts the cues that touched this element; a play() is the latest only while its number is still this one. */
  turn: number;
}

/** One play() call: the element it was made on and the turn it was made in. */
interface Call {
  readonly audio: HTMLAudioElement;
  readonly of: Element;
  readonly turn: number;
}

export function mountLocal(audios: readonly [HTMLAudioElement, HTMLAudioElement], report: LocalReportFn, every: (fn: () => void, ms: number) => () => void = interval, clock: () => number = Date.now): LocalDriver {
  let seq = -1;
  let playing = false;
  const els: Element[] = audios.map((audio, i) => ({ audio, slot: i === 1 ? 1 : 0, hasSource: false, fade: null, failedFor: -1, said: null, turn: 0 }));
  const posOf = (a: HTMLAudioElement): number => Math.max(0, Math.round(a.currentTime * 1000));
  const lengthOf = (e: Element): number | null => (Number.isFinite(e.audio.duration) && e.audio.duration >= 0 ? Math.round(e.audio.duration * 1000) : null);
  const say = (e: Element, failed: boolean): void => {
    if (seq < 1 || !e.hasSource) return;
    e.said = lengthOf(e);
    report(seq, e.slot, posOf(e.audio), !e.audio.paused, failed, e.said, clock());
  };
  const failNow = (e: Element): void => {
    // Once per cue: the shell stops the audio and sends an empty cue.
    if (!e.hasSource || e.failedFor === seq) return;
    e.failedFor = seq;
    say(e, true);
  };
  /** A play() rejected: the file's fault only if it is still the latest call. A later cue (a pause, an empty slot, a new source or another play()) supersedes it, and the browser rejects the earlier one with an AbortError. */
  const fail = (e: Call): void => {
    if (e.of.turn === e.turn) failNow(e.of);
  };
  /** The gain at the element's position, and a pause once its song's stop is reached. */
  const follow = (e: Element): void => {
    if (!e.hasSource || e.fade === null) return;
    const p = e.audio.currentTime * 1000;
    e.audio.volume = gainAt(p, e.fade);
    if (p >= e.fade.stopMs && !e.audio.paused) {
      // This pause aborts a pending play() like a cue's does: its rejection is not the file's fault.
      e.turn += 1;
      e.audio.pause();
    }
  };
  for (const e of els) {
    // The decoded length is known or changed. One decode raises both events with the same length, and
    // the shell acts on a length only once two reports agree, so an event reports only a length that
    // differs from the last one reported: the agreeing second report is the next periodic one.
    const lengthEvent = (): void => {
      if (lengthOf(e) !== e.said) say(e, false);
    };
    e.audio.addEventListener("loadedmetadata", lengthEvent);
    e.audio.addEventListener("durationchange", lengthEvent);
    e.audio.addEventListener("error", () => failNow(e));
  }
  const stopReports = every(() => els.forEach((e) => say(e, false)), REPORT_MS);
  const stopGain = every(() => els.forEach(follow), GAIN_MS);

  const apply = (el: Element, url: string | null, positionMs: number, fade: Fade): void => {
    el.turn += 1;
    if (url === null) {
      el.hasSource = false;
      el.said = null;
      el.fade = null;
      el.audio.pause();
      el.audio.removeAttribute("src");
      el.audio.load();
      return;
    }
    const fresh = !el.hasSource || el.audio.getAttribute("src") !== url;
    if (fresh) {
      el.audio.src = url;
      el.said = null;
    }
    el.hasSource = true;
    el.fade = fade;
    if (fresh || Math.abs(el.audio.currentTime * 1000 - positionMs) > SEEK_MS) el.audio.currentTime = positionMs / 1000;
    el.audio.volume = gainAt(positionMs, fade);
    if (playing && positionMs < fade.stopMs) {
      // This call's own view of the element: the rejection below is judged by the turn it was made in.
      // The name `e` and the `audio` field are fixed: the rule guard pins the play call below verbatim.
      // Do not rename them.
      const e: Call = { audio: el.audio, of: el, turn: el.turn };
      e.audio.play().catch(() => fail(e));
    } else {
      el.audio.pause();
    }
  };

  return {
    cue(raw) {
      const c = parseLocalCue(raw);
      if (c === null || c.seq <= seq) return;
      seq = c.seq;
      playing = c.playing;
      els.forEach((e, i) => apply(e, c.slots[i]!.url, c.slots[i]!.positionMs, c.slots[i]!.fade));
    },
    stop() {
      stopReports();
      stopGain();
    },
  };
}

function interval(fn: () => void, ms: number): () => void {
  const id = setInterval(fn, ms);
  return () => clearInterval(id);
}
