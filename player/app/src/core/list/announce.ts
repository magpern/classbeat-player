// What the class list's live region says (docs/design/class-list.md, "Screen reader"). Pure. The region
// says each line when it changes; "List incomplete" is said once when the state starts and not again
// until it ends, however often the status changes meanwhile (each sync does). The window holds the
// memory: it goes from one paint to the next.
import type { Screen } from "./screen.ts";
import type { ListView } from "./view.ts";

export interface Spoken {
  /** The line the text was made from: while it stays, the text stays. */
  readonly line: string;
  /** What the region holds. */
  readonly text: string;
  /** The account (`ListView.listNo`) "List incomplete" was said for, while that list is incomplete; else null. */
  readonly saidFor: number | null;
}

export const SILENT: Spoken = { line: "", text: "", saidFor: null };

export function spoken(before: Spoken, s: Pick<Screen, "announce" | "announceAgain">, v: Pick<ListView, "sync" | "pairing" | "listNo">): Spoken {
  const who = v.pairing.state === "paired" ? v.listNo : before.saidFor;
  // The state ended, or it is another account's: the next one is said again.
  const saidFor = v.sync.incomplete && before.saidFor === who ? before.saidFor : null;
  if (s.announceAgain === null) return { line: s.announce, text: s.announce, saidFor };
  if (saidFor === null) return { line: s.announce, text: s.announce, saidFor: who };
  return { line: s.announce, text: s.announce === before.line ? before.text : s.announceAgain, saidFor };
}
