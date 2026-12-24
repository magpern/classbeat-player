// The end of a start that check-package.ts made (issue #1356). The process that it started is one of
// several: the pages, the network and the graphics have their own, which run the same program file and end
// a little later. While one runs, Windows and Linux let nobody write to that file. So a start is over only
// when no process of it is left and its files can be written to, however it ended.
import { closeSync, openSync } from "node:fs";
import { basename } from "node:path";
import { holders, processes } from "./holders.ts";

const LIMIT_MS = 90_000;
/** What a system says of a file that is in use. Anything else is not waited for. */
const IN_USE = ["EBUSY", "ETXTBSY", "EPERM", "EACCES"];

/** Where the answers come from; the unit tests give their own. */
export interface Ways {
  readonly processes: () => readonly string[];
  /** Opens a file for writing, changes nothing, and closes it. */
  readonly open: (file: string) => void;
  readonly holders: (file: string) => readonly string[];
  readonly limitMs: number;
}
const WAYS: Ways = { processes, open: (file) => closeSync(openSync(file, "r+")), holders, limitMs: LIMIT_MS };

function heldFile(file: string, open: Ways["open"]): string[] {
  try {
    open(file);
    return [];
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (!IN_USE.includes(code)) throw e;
    return [`${basename(file)} (${code})`];
  }
}

function heldBy(file: string, ask: Ways["holders"]): string {
  try {
    return ask(file).join(", ") || "no other process that the system names";
  } catch (e) {
    return `unknown, the system could not be asked: ${String(e)}`;
  }
}

/**
 * Waits until no process has `mark` in its line (the check's own folder, which every process of a start
 * names) and each of `files` can be written to. At the limit it fails and says what is left.
 */
export async function letGo(mark: string, files: readonly string[], ways: Partial<Ways> = {}): Promise<void> {
  const { processes: all, open, holders: ask, limitMs } = { ...WAYS, ...ways };
  const began = Date.now();
  for (let first = true; ; first = false) {
    // The files first: one that was free then stays free once no process is left.
    const held = files.flatMap((f) => heldFile(f, open));
    const lines = all();
    const left = lines.filter((line) => line.includes(mark));
    if (held.length === 0 && left.length === 0) {
      if (!first) console.log(`the start was over after ${Date.now() - began} ms`);
      return;
    }
    // Windows no longer says which program an ending process runs, only its name.
    const ending = lines.filter((line) => !left.includes(line) && files.some((f) => `${line} `.includes(` ${basename(f)} `)));
    const what = `in use: ${held.join(", ") || "no file"}; still running: ${[...left, ...ending].join(" | ") || "none"}`;
    if (first) console.log(`the start is not over yet; ${what}`);
    if (Date.now() - began >= limitMs) {
      const by = held.length === 0 ? "" : `; ${files.map((f) => `${basename(f)} is held by ${heldBy(f, ask)}`).join("; ")}`;
      throw new Error(`the start was not over after ${limitMs} ms; ${what}${by}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Runs `work`, then `end` whichever way it went. When both fail, the error names both. */
export async function thenEnd(work: () => Promise<void>, end: (failed: boolean) => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (e) {
    await end(true).catch((also: unknown) => {
      throw new AggregateError([e, also], `${String(e)}; and then: ${String(also)}`);
    });
    throw e;
  }
  await end(false);
}

/** The error of a start whose app ended before it wrote its report. */
export const noReport = (why: string | number | null): Error => new Error(`the app ended with no report: ${why}`);

/** For a must-fail case: the app must have ended with no report for exactly this reason. Every other end is an error, one of the check's own too. */
export async function mustEnd(what: string, started: Promise<unknown>, why: string | number): Promise<void> {
  const said = await started.then(() => "it started", String);
  console.log(`must fail, ${what}:`, said);
  if (said !== String(noReport(why))) throw new Error(`the check cannot tell a package ${what}: ${said}`);
}
