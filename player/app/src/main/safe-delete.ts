// Deletes a file or a folder tree of the player's own, and only inside the folder it is given. Every
// recursive deletion of the app goes through here (test/unit/safe-delete-rule.ts): what a
// recursive `rmSync` does with a link depends on the runtime and the system it was built for.
//
// Each entry is looked at with `lstat` first. A link of any kind, a Windows directory junction
// included, is removed itself; so is a folder that another disk is mounted on (or it is refused, when
// the system does not let it go). Neither is ever entered. Windows' `lstat` answers for what a junction
// names, as if it were a plain folder, when the junction names it by its volume or its share and not by
// a drive letter; so there a folder is also asked where it really is. Nothing here logs.
import { lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import type { BigIntStats } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

/** Deletes `path`, a strict descendant of `root`. A test stands in one that fails. */
export type DeleteInside = (root: string, path: string) => void;

/** How the system is asked. A test stands in what it cannot make: another disk, or such a junction elsewhere than on Windows. */
export interface Look {
  /** What is at `path` itself. Throws ENOENT when there is nothing. */
  readonly stat: (path: string) => BigIntStats;
  /** Where `path` is once every link of any kind on the way, and the last one, is followed. */
  readonly real: (path: string) => string;
  /** Whether `stat` may answer for what a link names. */
  readonly linksHide: boolean;
}
export const SYSTEM: Look = { stat: (path) => lstatSync(path, { bigint: true }), real: (path) => realpathSync.native(path), linksHide: process.platform === "win32" };

/** What is at `path` itself, not at what it names; null when there is nothing. */
function at(look: Look, path: string): BigIntStats | null {
  try {
    return look.stat(path);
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

/** Where the folder `path` is in really is, and the disk everything here must be on. */
interface Place {
  readonly look: Look;
  readonly parent: string;
  readonly disk: bigint;
}
const into = (p: Place, path: string): Place => ({ ...p, parent: join(p.parent, basename(path)) });

/** A folder itself, on that disk: not a link to one, and not another disk's. One that cannot be asked where it is, is not. */
function ownFolder(path: string, st: BigIntStats, p: Place): boolean {
  if (!st.isDirectory() || diskOf(st) !== p.disk) return false;
  if (!p.look.linksHide) return true;
  try {
    return p.look.real(path).toLowerCase() === into(p, path).parent.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * The folder `root` itself, as the place of what is in it. Windows cannot say where a folder is on a disk
 * its mount manager does not know (some RAM disks): this then throws, so nothing there is deleted and a
 * wipe stays open. There is no fallback: none is known to tell the junctions that `lstat` hides as surely.
 */
function placeIn(look: Look, root: string): Place {
  const parent = look.real(root);
  return { look, parent, disk: diskOf(look.stat(parent)) };
}

/** Whether a link of any kind is at `path`, right inside `root`: what is in it is then not the folder's own. */
export function linkAt(root: string, path: string, look: Look = SYSTEM): boolean {
  const st = at(look, path);
  if (st === null) return false;
  return st.isSymbolicLink() || (st.isDirectory() && !ownFolder(path, st, placeIn(look, root)));
}

function walk(path: string, p: Place): void {
  let st: BigIntStats;
  try {
    st = p.look.stat(path);
  } catch {
    // Nothing there, or such a junction to what is gone: this takes a link or an empty folder, and nothing else.
    return gone(rmdirSync, path);
  }
  // A link to a folder is not a directory to `lstat`.
  if (!st.isDirectory()) return gone(unlinkSync, path);
  if (ownFolder(path, st, p)) for (const name of readdirSync(path)) walk(join(path, name), into(p, path));
  gone(rmdirSync, path);
}

/**
 * Deletes `path` and all in it; nothing there is not an error. Throws at the first entry that cannot
 * be deleted (the rest stays), and, before anything is deleted, when `path` is not inside `root` or a
 * folder between the two is a link or on another disk. `root` itself is the caller's to trust.
 */
export const deleteInside: DeleteInside = (root, path) => deleteLooking(SYSTEM, root, path);

/** `deleteInside`, asking `look` (for the tests of the helper only). */
export function deleteLooking(look: Look, root: string, path: string): void {
  const parts = relative(root, path);
  if (parts === "" || parts === ".." || parts.startsWith(`..${sep}`) || isAbsolute(parts)) throw new Error("not inside the folder");
  if (at(look, root) === null) return;
  let place = placeIn(look, root);
  const between = dirname(parts) === "." ? [] : dirname(parts).split(sep);
  let folder = root;
  for (const name of between) {
    folder = join(folder, name);
    const st = at(look, folder);
    if (st === null) return;
    if (!ownFolder(folder, st, place)) throw new Error("not inside the folder");
    place = into(place, folder);
  }
  walk(join(root, parts), place);
}
