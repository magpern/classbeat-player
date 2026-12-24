// Holds the shell's state and sends snapshots to the presenter (and to watchers: the room window). The clock reads the monotonic
// performance.now(), so a change of the system clock never moves class time.
import { performance } from "node:perf_hooks";
import type { WebContents } from "electron";
import classSchema from "../../../../schema/class-format/v1/class.schema.json" with { type: "json" };
import { CH_UPDATE } from "../core/channels.ts";
import { accountPaired } from "../core/class-owner.ts";
import type { OpenClass } from "../core/class-owner.ts";
import type { ClockCommand } from "../core/commands.ts";
import { advance, alignClock, answerLoad, command, INITIAL, isFollowing, openText, playlistAtStart, readerStopped, refuse, snapshotOf, transportFor, withoutReader } from "../core/player-state.ts";
import { createLoadGate } from "../core/link/load-gate.ts";
import { fallsBack, PLAYLIST_CONFIRM_MS } from "../core/link/playlist-load.ts";
import { canLoadPlaylist } from "../core/link/playlist.ts";
import type { PlaylistLoader } from "../core/link/playlist.ts";
import type { PlayerState } from "../core/player-state.ts";
import { manualReader } from "../core/link/reader.ts";
import type { MusicNotice } from "../core/music-files/music-notice.ts";
import type { MusicReader } from "../core/link/reader.ts";
import type { MusicTransport, TransportAction } from "../core/link/transport.ts";
import type { Snapshot } from "../core/snapshot.ts";

const PUSH_EVERY_MS = 100;

export interface Controller {
  snapshot(): Snapshot;
  /** The live session's view of the class (main process only): the state after the music was read, and when. */
  read(): { readonly state: PlayerState; readonly now: number; readonly canSend: boolean };
  /** `owner`: the key of the account the class is of, null for a class file. */
  open(fileName: string, text: string, owner: string | null): Snapshot;
  /** Whose the open class is, or null when none is open. For this process only. */
  openClass(): OpenClass | null;
  /** The account paired now (null: none, or not known). True when it closed the open class (core/class-owner.ts). */
  accountPaired(account: string | null): boolean;
  refuse(message: string): Snapshot;
  command(cmd: ClockCommand): Snapshot;
  /** A named command for the music app; ignored unless the instructor follows the music. */
  music(action: TransportAction): Snapshot;
  /** Mix playback: moves a running clock to this class time (the audio's position minus offset_ms). */
  align(classMs: number): void;
  /** Calls the listener once when the open class's clock reaches its end. */
  onEnded(listener: () => void): void;
  /** Calls the listener each time a class opens for play (a file or a list's class that read). */
  onOpened(listener: () => void): void;
  /** Calls the listener with every snapshot the presenter is pushed, also while no presenter is attached. */
  watch(listener: (s: Snapshot) => void): void;
  attach(target: () => WebContents | null): void;
  stop(): void;
}

/**
 * The reader is the music link's source of readings; with the manual reader the clock is manual
 * only. A reader that asks the system (one with `setActive`) is on only while the instructor
 * follows the music, and with it a class opens on the manual clock until Follow is picked. A
 * reader that says following is unavailable on this computer counts as no reader from then on.
 */
export function createController(now: () => number = () => performance.now(), reader: MusicReader = manualReader, transport: MusicTransport | null = null, musicNotice: () => MusicNotice | null = () => null): Controller {
  let state: PlayerState = INITIAL;
  /** Set by stop(): a late answer or command then draws nothing, takes no display-sleep blocker, asks no music app and starts no reader again. */
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let target: () => WebContents | null = () => null;

  // Every snapshot follows the music first, so a snapshot taken between ticks never shows a clock
  // that ran past a window's end.
  let endedLoad = 0;
  const enders: (() => void)[] = [];
  const openers: (() => void)[] = [];
  const watchers: ((s: Snapshot) => void)[] = [];
  /** True once the reader has given a reading in this stretch of following. */
  let heard = false;
  /** Brings the state up to the music's latest reading at t. */
  const catchUp = (t: number): void => {
    if (reader.unavailable?.() === true) state = withoutReader(state);
    const obs = reader.latest(t);
    // Access taken back while the clock followed the music (macOS Automation): the clock goes on by hand at once,
    // announced. Access never given (the first prompt refused) keeps following, with the reason shown to act on.
    if (!isFollowing(state)) heard = false;
    else if (obs !== null) heard = true;
    if (heard && reader.reason?.() === "not-permitted") {
      state = readerStopped(state, t);
      // Not left to the next catchUp: a follow command in this same call re-follows before one runs.
      heard = false;
      sync();
    }
    state = advance(state, t, obs);
  };
  const snapshot = (): Snapshot => {
    const t = now();
    // Also right after a class is opened: every snapshot asks, so the reason is always shown.
    catchUp(t);
    const base = snapshotOf(state, t, transport !== null, reader.reason?.() ?? null);
    // The local music files notice rides on the presenter's snapshot only when there is one.
    const notice = base.doc === null ? null : musicNotice();
    const snap = notice === null ? base : { ...base, music: notice };
    if (snap.view?.status === "ended" && endedLoad !== snap.loadId) {
      endedLoad = snap.loadId;
      for (const l of enders) l();
    }
    return snap;
  };
  const onDemand = reader.setActive !== undefined;
  const sync = (): void => reader.setActive?.(!stopped && isFollowing(state));
  const send = (action: TransportAction): void => {
    if (!stopped) transport?.send(action);
  };
  const push = (): void => {
    if (stopped) return;
    const wc = target();
    const live = wc && !wc.isDestroyed() && !wc.isCrashed() ? wc : null;
    if (live === null && watchers.length === 0) return;
    const snap = snapshot();
    live?.send(CH_UPDATE, snap);
    for (const w of watchers) w(snap);
  };

  // Only a follower that can load a playlist is ever asked to (macOS, Linux; a test's fake).
  const loader = canLoadPlaylist(transport) ? transport : null;
  /** Counts the instructor's commands, so a late fallback never overrides a newer one. */
  let moves = 0;
  /** Music commands wait here while Start's playlist load is out, so none reaches the music app before it. */
  const gate = createLoadGate(send, PLAYLIST_CONFIRM_MS);
  /**
   * Asks the follower to play the playlist from its first track (that starts the music too). Later
   * music commands wait in the gate until it answers. When the load did not go, Start presses play
   * as before, even when the answer is late (after the 3 s window), unless another class was opened,
   * following stopped or the instructor gave another command meanwhile. The fallback goes out
   * before the commands that were held.
   */
  const load = (to: PlaylistLoader, id: string, fallback: TransportAction | null): void => {
    const loadId = state.loadId;
    const mine = moves;
    const token = gate.hold(now());
    let answered = false;
    to.loadPlaylist(id, (outcome) => {
      if (answered) return; // a follower that answers twice neither presses play twice nor ends another load's hold
      answered = true;
      const back = state.loadId === loadId && state.loaded !== null && fallsBack(state.loaded.playlist, outcome);
      state = answerLoad(state, loadId, outcome, now());
      if (back && fallback !== null && moves === mine && isFollowing(state)) send(fallback);
      gate.release(token);
    });
  };

  return {
    snapshot,
    read() {
      const t = now();
      catchUp(t);
      return { state, now: t, canSend: transport !== null };
    },
    open(fileName, text, owner) {
      state = openText(state, fileName, text, classSchema, now(), reader.kind !== "manual", !onDemand, owner);
      sync();
      push();
      const snap = snapshot();
      if (snap.error === null && snap.doc !== null) for (const l of openers) l();
      return snap;
    },
    openClass: () => (state.loaded === null ? null : { owner: state.loaded.owner }),
    accountPaired(account) {
      const had = state.loaded !== null;
      catchUp(now());
      state = accountPaired(state, account);
      sync();
      push();
      return had && state.loaded === null;
    },
    refuse(message) {
      state = refuse(state, message);
      push();
      return snapshot();
    },
    command(cmd) {
      moves += 1;
      const t = now();
      gate.expire(t);
      // A press is routed on the state as it is now, not as the last snapshot left it (a lock since).
      catchUp(t);
      // Start at class time 0 of a class with a playlist asks the follower to load it (playlist-load.ts).
      const start = playlistAtStart(state, cmd, t, transport !== null, loader !== null);
      state = start.state;
      // While following, Start, Pause, Resume and Next go to the music instead of the clock (before the first lock, Start goes to both).
      const action = transportFor(state, cmd, transport !== null);
      if (start.ask !== null && loader !== null && !stopped) load(loader, start.ask, action);
      else if (action !== null) gate.send(action);
      // The load is fire-and-forget: the clock takes the command now, whatever the follower answers.
      state = command(state, cmd, t, transport !== null);
      sync();
      push();
      return snapshot();
    },
    music(action) {
      moves += 1;
      const t = now();
      gate.expire(t);
      catchUp(t);
      if (transport !== null && isFollowing(state)) gate.send(action);
      return snapshot();
    },
    align(classMs) {
      state = alignClock(state, classMs, now());
      push();
    },
    onEnded(listener) {
      enders.push(listener);
    },
    onOpened(listener) {
      openers.push(listener);
    },
    watch(listener) {
      watchers.push(listener);
    },
    attach(t) {
      target = t;
      if (timer === null && !stopped) timer = setInterval(push, PUSH_EVERY_MS);
    },
    stop() {
      stopped = true;
      if (timer !== null) clearInterval(timer);
      timer = null;
      reader.setActive?.(false);
    },
  };
}
