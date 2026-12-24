// When a start of the package check is over (packaging/ended.ts, issue #1356), on given answers. With real
// processes of one program file: test/e2e/package-ended.e2e.test.ts.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { letGo, LIMIT_MS, mustEnd, noReport, REMOVAL, thenClean, thenEnd } from "../../packaging/ended.ts";
import { CALL_MS, run } from "../../packaging/holders.ts";
import type { Ways } from "../../packaging/ended.ts";

const FILE = "/work/app.exe";
const CHILD = "7 app.exe /work/app.exe /work/app.exe --type=gpu-process";
const busy = (code: string): Error => Object.assign(new Error(code), { code });

/** One answer for each look, the last one again after that. An answer of `open` is the error's code, or null. */
function ways(lines: readonly (readonly string[])[], open: readonly (string | null)[], limitMs = 10_000): { given: Partial<Ways>; looks: () => number } {
  let [asked, opened] = [0, 0];
  return {
    looks: () => asked,
    given: {
      processes: () => lines[Math.min(asked++, lines.length - 1)]!,
      open: () => {
        const code = open[Math.min(opened++, open.length - 1)]!;
        if (code !== null) throw busy(code);
      },
      holders: () => ["42 scanner"],
      limitMs,
    },
  };
}

test("a start is over at once when nothing of it runs and its file is free", async () => {
  const w = ways([["1 other"]], [null]);
  await letGo("/work", [FILE], w.given);
  assert.equal(w.looks(), 1);
});

test("a child that outlives the started process is waited for, and so is a file that is held with no process left", async () => {
  const w = ways([[CHILD], ["1 other"], ["1 other"]], [null, "EBUSY", null]);
  await letGo("/work", [FILE], w.given);
  assert.equal(w.looks(), 3);
});

test("must fail: a process that stays, a file that stays held, and either names what it is", async () => {
  await assert.rejects(letGo("/work", [FILE], ways([[CHILD]], [null], 1).given), (e: Error) => /not over after 1 ms; in use: no file; still running: 7 app\.exe/.test(e.message));
  for (const code of ["EBUSY", "ETXTBSY", "EPERM", "EACCES"])
    await assert.rejects(letGo("/work", [FILE], ways([["1 other"]], [code], 1).given), (e: Error) => e.message.includes(`in use: app.exe (${code}); still running: none; app.exe is held by 42 scanner`));
  // Windows gives an ending process with its name alone.
  await assert.rejects(letGo("/work", [FILE], ways([["8 app.exe"]], ["EBUSY"], 1).given), /still running: 8 app\.exe;/);
  const deaf = { ...ways([[]], ["EBUSY"], 1).given, holders: () => { throw new Error("no answer"); } };
  await assert.rejects(letGo("/work", [FILE], deaf), /not over after 1 ms.*could not be asked: Error: no answer/);
});

test("must fail: an error that is not a file in use is not waited for", async () => {
  const w = ways([[]], ["ENOENT"]);
  await assert.rejects(letGo("/work", [FILE], w.given), { code: "ENOENT" });
  assert.equal(w.looks(), 0);
});

test("the end is waited for whichever way the start went, and no error hides another", async () => {
  const seen: boolean[] = [];
  const end = (failed: boolean): Promise<void> => (seen.push(failed), Promise.resolve());
  const fails = (what: string) => (): Promise<void> => Promise.reject(new Error(what));
  await thenEnd(() => Promise.resolve(), end);
  await assert.rejects(thenEnd(fails("start"), end), /^Error: start$/);
  assert.deepEqual(seen, [false, true]);
  await assert.rejects(thenEnd(() => Promise.resolve(), fails("end")), /^Error: end$/);
  await assert.rejects(thenEnd(fails("start"), fails("end")), (e: AggregateError) => e.message === "Error: start; and then: Error: end" && e.errors.length === 2);
});

test("a must-fail case counts only with exactly its own reason", async () => {
  const why = "its files were changed";
  await mustEnd("x", Promise.reject(noReport(why)), why);
  await assert.rejects(mustEnd("x", Promise.resolve({}), why), /cannot tell a package x: it started/);
  await assert.rejects(mustEnd("x", Promise.reject(noReport(1)), why), /cannot tell/);
  // The app was refused, but its end was not seen.
  const both = thenEnd(() => Promise.reject(noReport(why)), () => Promise.reject(new Error("held")));
  await assert.rejects(mustEnd("x", both, why), /cannot tell a package x: .*its files were changed; and then: Error: held/);
});

test("at the limit the system is asked only about the files that are still held", async () => {
  const asked: string[] = [];
  const given: Partial<Ways> = { processes: () => [], limitMs: 0, holders: (f) => (asked.push(f), ["42 scanner"]), open: (f) => { if (f === FILE) throw busy("EBUSY"); } };
  await assert.rejects(letGo("/work", ["/work/app.asar", FILE], given), (e: Error) => /app\.exe is held by 42 scanner/.test(e.message) && !e.message.includes("app.asar"));
  assert.deepEqual(asked, [FILE]);
});

test("must fail: processes that cannot be listed, and the error still names the held file and its holder", async () => {
  const given = { ...ways([[]], ["EBUSY"]).given, processes: () => { throw new Error("no list"); } };
  await assert.rejects(letGo("/work", [FILE], given), /could not be listed: Error: no list; in use: app\.exe \(EBUSY\); app\.exe is held by 42 scanner/);
});

test("a clean-up that fails never replaces an earlier error and is reported; alone it is the failure", async (t) => {
  const lines: string[] = [];
  t.mock.method(console, "error", (...all: unknown[]) => void lines.push(all.map(String).join(" ")));
  const [first, unlink] = [new Error("app.exe is held by 42 scanner"), new Error("EBUSY: unlink app.exe")];
  const fails = (): void => {
    // The first error is in the log before a clean-up that may take long.
    if (lines.length > 0) assert.match(lines[0]!, /held by 42 scanner/);
    throw unlink;
  };
  await assert.rejects(thenClean(() => Promise.reject(first), fails), (e) => e === first);
  assert.equal(lines.length, 2);
  assert.match(lines[1]!, /clean-up.*EBUSY: unlink app\.exe/);
  lines.length = 0;
  await assert.rejects(thenClean(() => Promise.resolve(1), fails), (e) => e === unlink);
  let cleaned = 0;
  assert.equal(await thenClean(() => Promise.resolve(1), () => void cleaned++), 1);
  await assert.rejects(thenClean(() => Promise.reject(first), () => void cleaned++), (e) => e === first);
  assert.equal(cleaned, 2);
});

test("no part of the package check cleans up in a `finally`, where a second error takes the first one's place", () => {
  const folder = join(import.meta.dirname, "..", "..", "packaging");
  const files = readdirSync(folder).filter((f) => /^check-.*\.ts$/.test(f));
  assert.ok(files.includes("check-package.ts") && files.includes("check-hardening.ts"));
  assert.deepEqual(files.filter((f) => /\bfinally\b/.test(readFileSync(join(folder, f), "utf8"))), []);
});

test("a question to the system has a time limit, and with the wait and the removal it stays under three minutes", () => {
  const began = Date.now();
  assert.throws(() => run(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], process.env, 300), { code: "ETIMEDOUT" });
  assert.ok(Date.now() - began < 4000);
  // Every question goes through `run`.
  assert.equal(readFileSync(join(import.meta.dirname, "..", "..", "packaging", "holders.ts"), "utf8").split("execFileSync(").length, 2);
  // The last look, then one question for each of the two files; each removal waits a step longer than the one before.
  const removal = (REMOVAL.retryDelay * REMOVAL.maxRetries * (REMOVAL.maxRetries + 1)) / 2;
  assert.ok(LIMIT_MS + 3 * CALL_MS + removal < 180_000);
});
