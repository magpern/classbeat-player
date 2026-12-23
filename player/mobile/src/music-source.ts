// The music sources this version of the app knows (schema/class-format, `music.source`). A class with
// another one, which a later version of the format added, is listed as needing a newer version of the player
// (modes/classes.ts) and is refused with the same words when it is opened (room/class-answer.ts), as on the
// desktop (core/sync/class-list.ts). Pure.
import type { Music } from "../../../schema/generated/ts/class.d.ts";

export type Source = Music["source"];

/** Every source of the format's type: one that is added there does not compile until it is here. */
const KNOWN: Readonly<Record<Source, true>> = { spotify: true, swedebeat: true, local: true, none: true };

export const knownSource = (name: string): name is Source => Object.hasOwn(KNOWN, name);

/** Whether a document's own word for its source is one that this app does not know. What is no word at all is not. */
export const unknownSource = (name: unknown): boolean => typeof name === "string" && name !== "" && !knownSource(name);
