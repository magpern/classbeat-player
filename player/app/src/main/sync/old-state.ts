// What an older version kept under a key made from the account's email (#1136): the class cache with
// its cursor and markers, and the music files index. It is deleted, never read: the email does not
// say whose it is. Both folders are the player's own, in its data folder, and hold copies and paths
// only: no music file and no folder the instructor chose is touched. Nothing here logs.
//
// It runs at every start, before sync. A start cut short, or a file held open, leaves a rest that
// nothing reads (this version keeps its state in folders of other names) and the next start deletes.
// The Swedebeat token, cache key and mixes under such a key go in the mix service's own sweep.
import { rmSync } from "node:fs";
import type { RmOptions } from "node:fs";
import { join } from "node:path";

export const OLD_DIRS: readonly string[] = ["class-cache", "music-index"];

export function removeOldState(dataDir: string, remove: (path: string, options: RmOptions) => void = rmSync): void {
  for (const name of OLD_DIRS) {
    try {
      // A link in a folder's place, or inside it, is removed itself; its target is never followed.
      remove(join(dataDir, name), { recursive: true, force: true });
    } catch {
      // Tried again at the next start.
    }
  }
}
