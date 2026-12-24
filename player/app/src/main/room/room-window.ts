// The room screen's window (docs/design/class-list.md, "Where it sits"): opened when a class opens,
// on the display `placeRoom` picks (with one display full screen above the presenter), sent a
// RoomFrame with every snapshot, and closed with the class (`roomCloses`, core/room/lifecycle.ts) or with
// the presenter. "Show the room screen" (menu.ts) opens it again through the same `open`.
// It has the presenter's hardening (web-preferences.ts, hardening.ts), its own page and policy
// (room.html, ROOM_CSP) and its own preload, which reads frames and the phone remote's slot and
// sends only the room's fixed controls. During mix playback it also sends the room's <audio> its
// cue (core/mix/audio-cue.ts) and draws the mix's link line in the frame; during local playback it
// sends the room's two <audio> theirs (core/music-files/local-cue.ts).
import { BrowserWindow, screen } from "electron";
import { CH_ROOM_LOCAL, CH_ROOM_MIX, CH_ROOM_REMOTE_UPDATE, CH_ROOM_UPDATE } from "../../core/channels.ts";
import type { RoomTrusted } from "../../core/ipc-policy.ts";
import { mixCueOf } from "../../core/mix/audio-cue.ts";
import type { MixCue } from "../../core/mix/audio-cue.ts";
import type { MixLine } from "../../core/mix/mix-line.ts";
import { localCueOf } from "../../core/music-files/local-cue.ts";
import type { LocalCue } from "../../core/music-files/local-cue.ts";
import { roomFrameOf } from "../../core/room/frame.ts";
import { placeRoom } from "../../core/room/placement.ts";
import { remoteViewOf } from "../../core/room/remote.ts";
import type { RemoteView } from "../../core/room/remote.ts";
import type { Snapshot } from "../../core/snapshot.ts";
import { secureWebPreferences } from "../web-preferences.ts";

export interface RoomWindow {
  /** Opens the window, or leaves the open one where it is (it then draws the new class). */
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** Sends the window what to draw; nothing when it is not open. */
  send(s: Snapshot): void;
  /** Sends the window the phone remote's slot, as remoteViewOf leaves it; nothing when it is not open. */
  sendRemote(v: RemoteView): void;
  /** Sends the window's <audio> a cue, as mixCueOf leaves it; nothing when it is not open. */
  sendMix(c: MixCue): void;
  /** Sends the window's two local <audio> a cue, as localCueOf leaves it; nothing when it is not open. */
  sendLocal(c: LocalCue): void;
  trusted(): RoomTrusted;
}

export interface RoomWindowDeps {
  /** The room page's address. */
  readonly url: string;
  readonly preload: string;
  /** The presenter's window, beside which the room goes. */
  readonly presenter: () => BrowserWindow | null;
  /** The mix's link line for the open class, drawn in every frame (main/mix/mix-player.ts). */
  readonly mixLine?: () => MixLine | null;
  /** The window with this webContents id closed: its plays end. */
  readonly closed?: (webContentsId: number) => void;
}

// With one display the room window covers the presenter: it takes the keyboard only when the
// application already has it, so a class opened while another application has the focus (a file
// dropped from it) leaves that focus where it is.
function showAlone(w: BrowserWindow): void {
  if (BrowserWindow.getFocusedWindow() !== null) w.show();
  else w.showInactive();
  w.moveTop();
}

export function createRoomWindow(d: RoomWindowDeps): RoomWindow {
  let win: BrowserWindow | null = null;
  // The display the room window was last on: the next class opens there while it is connected.
  let lastDisplay: number | null = null;
  const frame = (s: Snapshot) => roomFrameOf(s, d.mixLine?.() ?? null);
  const live = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null);
  const push = (channel: string, message: unknown): void => {
    const wc = live()?.webContents;
    if (wc && !wc.isDestroyed() && !wc.isCrashed()) wc.send(channel, message);
  };

  const placement = () => {
    const p = d.presenter();
    const presenterDisplay = p && !p.isDestroyed() ? screen.getDisplayMatching(p.getBounds()).id : null;
    const displays = screen.getAllDisplays().map((x) => ({ id: x.id, bounds: x.bounds, workArea: x.workArea }));
    return placeRoom(displays, presenterDisplay, lastDisplay);
  };

  return {
    open() {
      if (live()) return;
      const place = placement();
      const w = new BrowserWindow({
        ...(place ? place.bounds : {}),
        title: "Room screen",
        show: false,
        backgroundColor: "#000000",
        // The room screen keeps time on its own between snapshots (the score's motion): never
        // throttled while the presenter has the focus or covers part of it.
        webPreferences: { ...secureWebPreferences(d.preload), backgroundThrottling: false },
      });
      win = w;
      // Taken now: the webContents is gone by the time "closed" runs.
      const wcId = w.webContents.id;
      w.removeMenu();
      w.on("close", () => {
        if (!w.isDestroyed()) lastDisplay = screen.getDisplayMatching(w.getBounds()).id;
      });
      w.on("closed", () => {
        if (win === w) win = null;
        d.closed?.(wcId);
      });
      w.once("ready-to-show", () => {
        // With a second display the presenter keeps the keyboard and its controls (plan, section 9);
        // with one, the room window and its own controls are the class (room-2d.md).
        if (place?.alone) showAlone(w);
        else w.showInactive();
        if (place?.fullScreen) w.setFullScreen(true);
      });
      void w.loadURL(d.url);
    },
    close() {
      live()?.close();
    },
    isOpen: () => live() !== null,
    send: (s) => push(CH_ROOM_UPDATE, frame(s)),
    sendRemote: (v) => push(CH_ROOM_REMOTE_UPDATE, remoteViewOf(v)),
    sendMix: (c) => push(CH_ROOM_MIX, mixCueOf(c)),
    sendLocal: (c) => push(CH_ROOM_LOCAL, localCueOf(c)),
    trusted: () => ({ roomId: live()?.webContents.id ?? null, roomUrl: d.url }),
  };
}
