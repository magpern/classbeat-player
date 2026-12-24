// What the presenter window has to tell (docs/design/presenter.md, "What a screen reader is told").
// Pure: its own visible words. No time, count, code or reading is among them.
import { describeReason } from "../link/macos-reason.ts";
import type { LivePanelView } from "../live/panel-view.ts";
import type { RidersView } from "../live/riders-view.ts";
import type { Snapshot } from "../snapshot.ts";
import { statusText } from "../status-text.ts";
import { notice } from "./board.ts";
import type { Notice } from "./board.ts";

export const PLAYLIST_NOT_LOADED = "Playlist not loaded. Start played what Spotify had loaded";

/** The error, the class's state, the music link and the plate of music that stopped. `plateShown`: not closed. */
export function classNotices(s: Snapshot, plateShown: boolean): Notice[] {
  const k = s.link;
  const link = k === null ? [] : [
    ...notice("note", k.playlistNotLoaded ? PLAYLIST_NOT_LOADED : k.state),
    ...notice("note", k.noReading === null ? null : describeReason(k.noReading)),
    ...notice("note", k.announcement, k.announcementUntil ?? 0),
  ];
  const plate = plateShown ? (s.music?.plate ?? null) : null;
  return [
    ...notice("plate", s.error?.message ?? null, s.error?.nth ?? 0),
    ...notice("plate", plate && `${plate.headline}. ${plate.body}`),
    ...notice("note", s.view === null ? null : statusText(s.view, k)),
    ...link,
  ];
}

/** The pairing's state and, while unpaired, why it is not. `presses`: of "Pair this computer", answered. */
export const pairingNotices = (status: string, message: string | null, presses = 0): Notice[] => [...notice("plate", message, presses), ...notice("note", status)];

export function liveNotices(v: LivePanelView): Notice[] {
  if (!v.shown) return [];
  return [
    // A lost server connection is the riders panel's to tell, in its fuller line (riders-view.ts).
    ...notice("note", v.status === "Reconnecting" ? null : v.status),
    ...notice("note", v.codeNote),
    // The same command again is another event: the line's own end tells them apart.
    ...notice("note", v.line, v.lineUntil ?? 0),
    ...v.slots.flatMap((s) => notice("note", s.text)),
  ];
}

export const ridersNotices = (v: RidersView): Notice[] => (v.shown ? notice("note", v.line) : []);
