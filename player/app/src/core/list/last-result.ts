// The result of the last sync under the pairing the list is of (docs/design/class-list.md, "A sync
// moves nothing"): while a sync runs, the screen keeps what that result showed. Pure. The shell
// holds it, as the window is loaded anew after each class; it starts from nothing when the app
// starts, when the computer is paired anew and when the list becomes another account's.
import type { PairingView } from "../pairing/view.ts";
import type { SyncView } from "../sync/view.ts";

export interface LastSync {
  readonly status: "synced" | "offline" | "waiting";
  readonly unsaved: boolean;
}

export function lastSync(before: LastSync | null, v: { readonly sync: SyncView; readonly pairing: PairingView }): LastSync | null {
  // A pairing under way, or none, or a cache being cleared: whatever comes next is a first sync.
  if (v.pairing.state !== "paired" || v.sync.wiping) return null;
  const { status, unsaved } = v.sync;
  return status === "synced" || status === "offline" || status === "waiting" ? { status, unsaved } : before;
}
