// Deletes a file or a folder tree of the player's own, and only inside the folder it is given. Every
// recursive deletion of the app goes through here (test/unit/safe-delete-guard.test.ts): what a
// recursive `rmSync` does with a link depends on the runtime and the system it was built for.
//
// Each entry is looked at with `lstat` first. A link of any kind, a Windows directory junction
// included, is removed itself; so is a folder that another disk is mounted on (or it is refused, when
// the system does not let it go). Neither is ever entered. Nothing here logs.
import { lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import type { BigIntStats } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

/** Deletes `path`, a strict descendant of `root`. A test stands in one that fails. */
export type DeleteInside = (root: string, path: string) => void;

/** What is at `path` itself, not at what it names; null when there is nothing. */
function at(path: string): BigIntStats | null {
  try {
    return lstatSync(path, { bigint: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
/** The disk an entry is on. Windows gives a serial number of 32 or 64 bits by how it was asked; the low half is the same. */
const diskOf = (st: BigIntStats): bigint => BigInt.asUintN(32, st.dev);

/** `remove`, unless there is nothing left to remove. */
function gone(remove: (path: string) => void, path: string): void {
  try {
    remove(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}

function walk(path: string, disk: bigint): void {
  const st = at(path);
  if (st === null) return;
  // A link to a folder is not a directory to `lstat`.
  if (!st.isDirectory()) return gone(unlinkSync, path);
  if (ownFolder(st, disk)) for (const name of readdirSync(path)) walk(join(path, name), disk);
  gone(rmdirSync, path);
}

/** A folder itself, on that disk: not a link to one, and not another disk's. */
const ownFolder = (st: BigIntStats, disk: bigint): boolean => st.isDirectory() && diskOf(st) === disk;

/**
 * Deletes `path` and all in it; nothing there is not an error. Throws at the first entry that cannot
 * be deleted (the rest stays), and, before anything is deleted, when `path` is not inside `root` or a
 * folder between the two is a link or on another disk. `root` itself is the caller's to trust.
 */
export const deleteInside: DeleteInside = (root, path) => {
  const parts = relative(root, path);
  if (parts === "" || parts === ".." || parts.startsWith(`..${sep}`) || isAbsolute(parts)) throw new Error("not inside the folder");
  if (at(root) === null) return;
  const disk = diskOf(lstatSync(realpathSync(root), { bigint: true }));
  const between = dirname(parts) === "." ? [] : dirname(parts).split(sep);
  let folder = root;
  for (const name of between) {
    folder = join(folder, name);
    const st = at(folder);
    if (st === null) return;
    if (!ownFolder(st, disk)) throw new Error("not inside the folder");
  }
  walk(join(root, parts), disk);
};
