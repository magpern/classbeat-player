// What the phone's class list has to tell (docs/design/class-list.md, "What a screen reader is
// told"). Pure: the visible words of the plate, the status line and the line under it.
import { notice, noticeWords } from "../../../app/src/core/announce/board.ts";
import type { Notice } from "../../../app/src/core/announce/board.ts";

/** `line`: the status words, empty while a plate stands in their place. */
export const listNotices = (line: string, plate: { readonly head: string; readonly detail: string } | null, detail: string | null): Notice[] => [
  ...notice("plate", plate && noticeWords(plate.head, plate.detail)),
  ...notice("note", line),
  ...notice("note", detail),
];
