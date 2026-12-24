// What the room window has to tell (docs/design/room-join.md, "The new code"). Pure: the "New code"
// plate and nothing else. Never the code itself.
import { plateShown } from "../room/join-sheet.ts";
import type { JoinSheet } from "../room/join-sheet.ts";
import { notice } from "./board.ts";
import type { Notice } from "./board.ts";

export const NEW_CODE = "New code";

/** The event is the plate's own end, which each new code moves: a second code is told again. */
export const newCodeNotices = (s: JoinSheet, now: number): Notice[] => (plateShown(s, now) ? notice("note", NEW_CODE, s.plateUntil ?? 0) : []);
