// Builds class sync from Electron and the pairing. Call once the pairing service is set up.
// The cache lives in the app's own folder; the token is read from the pairing, never kept here.
import { join } from "node:path";
import { app } from "electron";
import { createBackendCall } from "../pairing/http.ts";
import type { PairingService } from "../pairing/service.ts";
import { classCache } from "./cache.ts";
import { credentialOf, linkAndStart } from "./link.ts";
import { removeOldState } from "./old-state.ts";
import { createSyncService } from "./service.ts";
import type { SyncService } from "./service.ts";

/** Not the name an older version used (main/sync/old-state.ts). */
export const CACHE_DIR = "class-cache-2";

/** `onWipe`: what is wiped with the cache, on every wipe of it (main/sync/service.ts). */
export function setupSync(pairing: PairingService, onWipe: () => void): SyncService {
  removeOldState(app.getPath("userData"));
  const sync = createSyncService({
    now: () => Date.now(),
    call: createBackendCall(),
    cache: classCache(join(app.getPath("userData"), CACHE_DIR)),
    credential: () => credentialOf(pairing),
    identify: () => pairing.identify(),
    report: (kind) => pairing.tokenRefused(kind),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
    onWipe,
  });
  linkAndStart(pairing, sync);
  return sync;
}
