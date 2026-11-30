// The room screen's window: the plain 2D room screen (web/, docs/design/room-2d.md) drawn from what
// the shell sends, and the room screen's own controls over the score (room-band.ts). The screen is
// the web lane's; this page mounts it, passes it frames, and sends only the room's fixed commands
// through its preload (room-preload.ts). Where the page has the mix's <audio> (`#mix`, the
// desktop's room window), it plays a Swedebeat mix as the shell cues it (room-mix.ts) and its reports
// go back through the preload; a page without one (the phone's room screen) mounts no mix. Where it
// has the two local <audio> (`#local-a`, `#local-b`), they play the instructor's own files as the
// shell cues them (room-local.ts), with the same kind of reports.
import "../../../../web/src/main.ts";
import "./room-band.css";
import "./room-join.css";
import type { RoomCommand } from "../core/room/commands.ts";
import type { RoomFrame } from "../core/room/frame.ts";
import { REMOTE_ABSENT } from "../core/room/remote.ts";
import type { RemoteView } from "../core/room/remote.ts";
import type { ClockStatus } from "../core/room/band-view.ts";
import { mountBand } from "./room-band.ts";
import { mountLocal } from "./room-local.ts";
import { mountMix } from "./room-mix.ts";
import { createMarks } from "./room-marks.ts";
import { mountSheet } from "./room-join.ts";
import { announceFrame } from "./room-frame-event.ts";

type Answer<T> = Promise<T | null>;

interface RoomApi {
  state(): Answer<RoomFrame>;
  onUpdate(cb: (frame: RoomFrame) => void): void;
  start(): Answer<RoomFrame>;
  pause(): Answer<RoomFrame>;
  resume(): Answer<RoomFrame>;
  previous(): Answer<RoomFrame>;
  next(): Answer<RoomFrame>;
  forward(): Answer<RoomFrame>;
  back(): Answer<RoomFrame>;
  undo(): Answer<RoomFrame>;
  follow(): Answer<RoomFrame>;
  endClass(): Answer<boolean>;
  remoteState(): Answer<RemoteView>;
  startRemote(): Answer<RemoteView>;
  onRemote(cb: (slot: RemoteView) => void): void;
  onMix(cb: (cue: unknown) => void): void;
  mixReport(seq: number, positionMs: number, playing: boolean, failed: boolean, durationMs: number | null, sentAt: number): Answer<true>;
  onLocal(cb: (cue: unknown) => void): void;
  localReport(seq: number, slot: 0 | 1, positionMs: number, playing: boolean, failed: boolean, durationMs: number | null, sentAt: number): Answer<true>;
}

const api = (window as unknown as { room: RoomApi }).room;
const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const screen = window.classbeatRoom.mount(document.body, { reducedMotion });
// The 3D scene (room-scene.ts, its own script) listens for the frames the plain screen draws; this script knows nothing of it, so the phone app that bundles it carries no three.js.

// One display unless the system says the desktop spans more than one (the Window Management
// API's `isExtended`); where it cannot tell, the band behaves as on one display, which keeps Start
// in sight before the class.
const alone = (): boolean => (window.screen as Screen & { isExtended?: boolean }).isExtended !== true;

let pushed = false;
// The join sheet (room-join.ts) reads the clock's state and the slot; the band, whether it is open.
let status: ClockStatus | null = null;
let slot: RemoteView = REMOTE_ABSENT;
// The room screen's one mark ledger decides the frame of every visible change of the band, the sheet and the plate (room-marks.ts).
const marks = createMarks((draw) => screen.requestMark(draw));
const sheet = mountSheet(document.body, () => band.redraw(), marks);
const draw = (frame: RoomFrame | null): void => {
  if (!frame) return;
  screen.update(frame);
  announceFrame(window, frame);
  status = (frame.view?.status as ClockStatus | undefined) ?? null;
  sheet.facts(status, slot);
  band.frame(frame);
};
/** A new slot (a new code too) redraws the sheet and the band in the same frame. */
const remote = (v: RemoteView | null): void => {
  if (!v) return;
  slot = v;
  sheet.facts(status, slot);
  band.remote(v);
};

/** Each command goes to its one fixed call; the answer is the frame as it is now. */
function send(c: RoomCommand): void {
  const calls: Record<Exclude<RoomCommand["type"], "jump">, () => Answer<RoomFrame>> = {
    start: api.start,
    pause: api.pause,
    resume: api.resume,
    previous: api.previous,
    next: api.next,
    undo: api.undo,
    follow: api.follow,
  };
  const call = c.type === "jump" ? (c.deltaMs > 0 ? api.forward : api.back) : calls[c.type];
  void call().then(draw);
}

const band = mountBand(document.body, {
  command: send,
  endClass: () => void api.endClass(),
  startRemote: () => void api.startRemote().then(remote),
}, { alone, marks, sheet });

// A push can arrive before the first answer; the older answer then does not draw over it.
api.onUpdate((frame) => {
  pushed = true;
  draw(frame);
});
void api.state().then((frame) => {
  if (!pushed) draw(frame);
});
api.onRemote(remote);
void api.remoteState().then(remote);
// The mix's <audio>: cued by the shell only, and its reports go back through the one fixed call.
// Only the desktop's page has the element (room.html). The phone's room page has none (rule 3; issue
// #871), so there the screen mounts no player and takes no cue.
const mixElement = document.getElementById("mix");
if (mixElement instanceof HTMLAudioElement) {
  const mix = mountMix(mixElement, (seq, positionMs, playing, failed, durationMs, sentAt) => void api.mixReport(seq, positionMs, playing, failed, durationMs, sentAt));
  api.onMix((cue) => mix.cue(cue));
}
// The two local <audio>: the same, for the instructor's own files (ADR 0017 section 3; desktop only).
const localA = document.getElementById("local-a");
const localB = document.getElementById("local-b");
if (localA instanceof HTMLAudioElement && localB instanceof HTMLAudioElement) {
  const local = mountLocal([localA, localB], (seq, slot, positionMs, playing, failed, durationMs, sentAt) => void api.localReport(seq, slot, positionMs, playing, failed, durationMs, sentAt));
  api.onLocal((cue) => local.cue(cue));
}
