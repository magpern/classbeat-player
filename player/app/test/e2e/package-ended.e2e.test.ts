// What made the package check fail once on Windows (issue #1356), with real processes: a program ends and
// leaves a child that runs the same program file. packaging/ended.ts must see the child, and that the file
// is held, on each system; then wait for both. The program is a copy of Node; no app is started.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { letGo, REMOVAL, thenClean } from "../../packaging/ended.ts";

test("a start is not over while a child of it runs the program file, and is once the child has ended", async (t) => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "package-ended-")));
  const exe = join(dir, process.platform === "win32" ? "held-program.exe" : "held-program");
  const go = join(dir, "go");
  await thenClean(async () => {
    copyFileSync(process.execPath, exe);
    // The child ends when it is told to, and by itself after two minutes.
    writeFileSync(join(dir, "child.cjs"), `const end = Date.now() + 120000; setInterval(() => { if (require("node:fs").existsSync(${JSON.stringify(go)}) || Date.now() > end) process.exit(); }, 50);`);
    writeFileSync(join(dir, "parent.cjs"), `const c = require("node:child_process").spawn(process.execPath, [${JSON.stringify(join(dir, "child.cjs"))}], { detached: true, stdio: "ignore", windowsHide: true }); c.unref(); c.once("spawn", () => { process.stdout.write(String(c.pid)); process.exitCode = 3; });`);
    const parent = spawn(exe, [join(dir, "parent.cjs")], { stdio: ["ignore", "pipe", "inherit"] });
    let child = "";
    parent.stdout.on("data", (c: Buffer) => (child += c.toString()));
    assert.deepEqual(await once(parent, "close"), [3, null]);
    assert.match(child, /^\d+$/);

    const name = basename(exe);
    // As at the end of the package check: the clean-up fails too (Windows removes no running program; elsewhere a full folder), and what held the file is still what is reported.
    const errors = t.mock.method(console, "error");
    const clean = (): void => rmSync(process.platform === "win32" ? exe : dir);
    await assert.rejects(thenClean(() => letGo(dir, [exe], { limitMs: 0 }), clean), (e: Error) => {
      console.log(e.message);
      assert.match(e.message, new RegExp(`still running: ${child} `));
      // On macOS only the process is asked for: a running program's file may be free there.
      if (process.platform === "linux") assert.match(e.message, new RegExp(`in use: ${name} \\(ETXTBSY\\)`));
      if (process.platform === "win32") assert.match(e.message, new RegExp(`in use: ${name.replace(".", "\\.")} \\(E[A-Z]+\\);.* is held by ${child} `));
      return true;
    });
    assert.match(String(errors.mock.calls.at(-1)?.arguments.join(" ")), /clean-up/);
    errors.mock.restore();
    writeFileSync(go, "");
    await letGo(dir, [exe]);
    writeFileSync(exe, "written to");
  }, () => {
    writeFileSync(go, "");
    rmSync(dir, { recursive: true, force: true, ...REMOVAL });
  });
});
