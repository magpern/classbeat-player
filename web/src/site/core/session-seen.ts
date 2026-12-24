// What this page has seen of the session since it was loaded (docs/design/site.md, "Pages and
// their addresses"). Kept in memory only, never stored. Pure: no I/O.

/** "unknown": nothing says anyone is signed in. "in": a signed-in route answered. "ended": it was "in", then a 401. */
export type Session = "unknown" | "in" | "ended";

/** After a 401 `not_signed_in`: a session ended only if this page saw one; a first visitor has none. */
export const afterNotSignedIn = (s: Session): Session => (s === "unknown" ? "unknown" : "ended");
