// When a start of the package check is over (packaging/ended.ts, issue #1356), on given answers. With real
// processes of one program file: test/e2e/package-ended.e2e.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { letGo, mustEnd, noReport, thenEnd } from "../../packaging/ended.ts";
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
