// The end of a start that check-package.ts made (issue #1356). The process that it started is one of
// several: the pages, the network and the graphics have their own, which run the same program file and end
// a little later. While one runs, Windows and Linux let nobody write to that file. So a start is over only
// when no process of it is left and its files can be written to, however it ended.
import { closeSync, openSync } from "node:fs";
import { basename } from "node:path";
import { holders, processes } from "./holders.ts";

export const LIMIT_MS = 60_000;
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

interface Held {
  readonly file: string;
  readonly code: string;
}

function heldFile(file: string, open: Ways["open"]): Held[] {
  try {
    open(file);
    return [];
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (!IN_USE.includes(code)) throw e;
    return [{ file, code }];
  }
}

const inUse = (held: readonly Held[]): string => `in use: ${held.map((h) => `${basename(h.file)} (${h.code})`).join(", ") || "no file"}`;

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
    const by = (): string => held.map((h) => `; ${basename(h.file)} is held by ${heldBy(h.file, ask)}`).join("");
    let lines: readonly string[];
    try {
      lines = all();
    } catch (e) {
      throw new Error(`the running processes could not be listed: ${String(e)}; ${inUse(held)}${by()}`, { cause: e });
    }
    const left = lines.filter((line) => line.includes(mark));
    if (held.length === 0 && left.length === 0) {
      if (!first) console.log(`the start was over after ${Date.now() - began} ms`);
      return;
    }
    // Windows no longer says which program an ending process runs, only its name.
    const ending = lines.filter((line) => !left.includes(line) && files.some((f) => `${line} `.includes(` ${basename(f)} `)));
    const what = `${inUse(held)}; still running: ${[...left, ...ending].join(" | ") || "none"}`;
    if (first) console.log(`the start is not over yet; ${what}`);
    if (Date.now() - began >= limitMs) throw new Error(`the start was not over after ${limitMs} ms; ${what}${by()}`);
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

/** For removing the check's own folder. With the wait and its questions to the system it stays under three minutes, far from the step's ten. */
export const REMOVAL = { maxRetries: 8, retryDelay: 500 };

/**
 * Runs `work`, then `clean` whichever way it went. A clean-up that fails is one more line after an earlier
 * error, which stays the failure; with no earlier error it is the failure itself.
 */
export async function thenClean<T>(work: () => Promise<T>, clean: () => void): Promise<T> {
  let result: T;
  try {
    result = await work();
  } catch (e) {
    // Said before the clean-up, which may take long.
    console.error("before the clean-up:", String(e));
    try {
      clean();
    } catch (also) {
      console.error("the clean-up failed too:", String(also));
    }
    throw e;
  }
  clean();
  return result;
}
