// What the class list and its Settings page have to tell (docs/design/class-list.md, "What a screen
// reader is told"). Pure: the screen's own visible words, and the event behind each plate, so that a
// plate drawn again says nothing and one that happened again is said again.
import type { Screen } from "../list/screen.ts";
import type { UpdateView } from "../update/view.ts";
import { noticeWords as updateNoticeWords, settingsWords } from "../update/words.ts";
import type { NoticeWords, SettingsWords } from "../update/words.ts";
import { notice, noticeWords } from "./board.ts";
import type { Notice } from "./board.ts";

export interface ListEvents {
  /** How often a class file has failed to open (ListView.fileErrorNo). */
  readonly file: number;
  /** How often the Swedebeat form has said anew why it stayed open. */
  readonly form: number;
  /** How many presses of "Pair this computer" or "Pair again" have been answered. */
  readonly pairing: number;
}

/** `line`: the status line's words (core/list/announce.ts). */
export function listNotices(s: Screen, line: string, events: ListEvents): Notice[] {
  const plate = (p: { headline: string; detail: string | null } | null, event = 0): Notice[] => notice("plate", p && noticeWords(p.headline, p.detail ?? ""), event);
  return [...plate(s.mixPlate, events.form), ...plate(s.filesPlate), ...plate(s.filePlate, events.file), ...notice("note", line, s.plate === null ? 0 : events.pairing), ...notice("note", s.filesText)];
}

/** The class list's update notice, in the words of docs/design/updates.md, "Accessibility". */
export const updateNotices = (n: NoticeWords | null): Notice[] => notice("note", n && `Newer version available, ${n.version}`);

export const settingsNotices = (w: SettingsWords): Notice[] => notice("note", noticeWords(w.status.words, w.status.detail));

/** Whether `words`, written to the region, name the newer version: the list's notice, or Settings' status of it. */
export const namesVersion = (words: string, v: UpdateView): boolean =>
  v.notice !== null && (words === updateNotices(updateNoticeWords(v))[0]?.words || (v.kind === "newer" && words === settingsNotices(settingsWords(v))[0]?.words));
