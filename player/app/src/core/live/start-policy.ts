// Whether a live session may start for the open class (ADR 0002 section 3, ADR 0005 section 2). Pure.
// The token starts sessions for its own account only, so the class must be that account's or from a file
// (class-owner.ts); while the account is not known, only one from a file will do.
import { mayUse } from "../class-owner.ts";
import type { OpenClass } from "../class-owner.ts";
import type { Credential, Refusal } from "./session-types.ts";

/** What a start is judged on: the open class (null: none), and the token with the account it is of. */
export interface StartFacts {
  readonly openClass: OpenClass | null;
  readonly credential: Credential;
  /** Whose the token is, or null while that is not known. */
  readonly account: string | null;
}
type Token = { readonly expired: boolean; readonly account: string | null };

export const startFacts = (openClass: OpenClass | null, c: Token | null): StartFacts => ({ openClass, credential: c === null ? "none" : c.expired ? "expired" : "ok", account: c?.account ?? null });

export function startRefusal(f: StartFacts): Refusal | null {
  if (f.openClass === null) return "no_class";
  if (f.credential === "none") return "not_paired";
  if (f.credential === "expired") return "pair_again";
  return mayUse(f.openClass, f.account) ? null : "no_class";
}

/** Whether the screens offer it: another account's class is as no class. Without a pairing the press says to pair. */
export const offered = (f: StartFacts): boolean => f.openClass !== null && (f.credential === "none" || mayUse(f.openClass, f.account));
