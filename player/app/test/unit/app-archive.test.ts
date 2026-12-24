// The app's files in one archive with its hash beside it (packaging/app-archive.ts, issue #1308), on
// small stand-ins. The real packages are read back and started by packaging/check-package.ts in CI.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FuseV1Options } from "@electron/fuses";
import { NtExecutable, NtExecutableResource } from "resedit";
import { archiveOf, executableWithHash, headerHash, packageAt, plistWithHash, putApp, takeApp } from "../../packaging/app-archive.ts";
import { FUSES, writeFuses, wrongFuses } from "../../packaging/fuses.ts";

const inFolder = async (fn: (dir: string) => void | Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), "player-archive-"));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true });
  }
};

test("the property list holds the hash once, whatever was there, and an odd file is refused", () => {
  const plist = "<plist version=\"1.0\">\n<dict>\n\t<key>CFBundleName</key>\n\t<string>x</string>\n\t<key>More</key>\n\t<dict>\n\t\t<key>a</key>\n\t\t<dict/>\n\t</dict>\n</dict>\n</plist>\n";
  const once = plistWithHash(plist, "aa11");
  assert.match(once, /<key>ElectronAsarIntegrity<\/key>\s*<dict>\s*<key>Resources\/app\.asar<\/key>\s*<dict>\s*<key>algorithm<\/key>\s*<string>SHA256<\/string>\s*<key>hash<\/key>\s*<string>aa11<\/string>/);
  const twice = plistWithHash(once, "bb22");
  assert.equal(twice, once.replace("aa11", "bb22"));
  assert.throws(() => plistWithHash("bplist00", "x"));
  assert.throws(() => plistWithHash(plist.replace("More", "ElectronAsarIntegrity").replace("<dict/>", "<true/>"), "x"));
});

test("the Windows executable holds the hash once, as the framework reads it", () => {
  const empty = Buffer.from(NtExecutable.createEmpty(false, false).generate());
  const twice = executableWithHash(executableWithHash(empty, "aa11"), "bb22");
  const held = NtExecutableResource.from(NtExecutable.from(twice)).entries.filter((e) => e.type === "INTEGRITY");
  assert.deepEqual(held.map((e) => [e.id, JSON.parse(Buffer.from(e.bin).toString())]), [["ELECTRONASAR", [{ file: "resources\\app.asar", alg: "SHA256", value: "bb22" }]]]);
});

test("the app goes into the archive and comes out the same, and a changed file changes the hash", () =>
  inFolder(async (dir) => {
    mkdirSync(join(dir, "resources"));
    writeFileSync(join(dir, "classbeat-player"), "x");
    mkdirSync(join(dir, "in", "dist"), { recursive: true });
    writeFileSync(join(dir, "in", "dist", "main.cjs"), "one");
    const p = packageAt(dir);
    assert.equal(p.system, "linux");
    await putApp(p, join(dir, "in"));
    takeApp(p, join(dir, "out"));
    assert.equal(readFileSync(join(dir, "out", "dist", "main.cjs"), "utf8"), "one");
    const before = headerHash(archiveOf(p));
    assert.match(before, /^[0-9a-f]{64}$/);
    writeFileSync(join(dir, "in", "dist", "main.cjs"), "two, and longer");
    await putApp(p, join(dir, "in"));
    takeApp(p, join(dir, "again"));
    assert.equal(readFileSync(join(dir, "again", "dist", "main.cjs"), "utf8"), "two, and longer");
    assert.notEqual(headerHash(archiveOf(p)), before);
    assert.throws(() => packageAt(join(dir, "in")), /no classbeat-player/);
  }));

test("the settings are written and read back; one that differs, and one that is not known, is named", () =>
  inFolder(async (dir) => {
    const file = join(dir, "runtime");
    const wire = (values: string): void => writeFileSync(file, `before dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX\x01${String.fromCharCode(values.length)}${values} after`, "latin1");
    wire("101100011");
    await writeFuses(file);
    assert.deepEqual(await wrongFuses(file), []);
    for (const [key, on] of Object.entries(FUSES)) {
      await writeFuses(file, { ...FUSES, [key]: !on });
      assert.deepEqual(await wrongFuses(file), [FuseV1Options[Number(key)]]);
    }
    wire("010011011" + "1");
    assert.deepEqual(await wrongFuses(file), ["setting 9"]);
    await assert.rejects(writeFuses(file), /strictlyRequireAllFuses/);
    wire("01001101");
    assert.deepEqual(await wrongFuses(file), ["WasmTrapHandlers"]);
  }));

test("the framework version that is installed has the settings that are decided here, no more", () =>
  inFolder(async (dir) => {
    // Read from the type list of the pinned tool, and from the runtime itself where it was fetched.
    assert.equal(Object.keys(FUSES).length, Object.keys(FuseV1Options).length / 2);
    const runtime = createRequire(import.meta.url)("electron") as unknown as string;
    if (process.platform !== "linux") return;
    const copy = join(dir, "electron");
    copyFileSync(runtime, copy);
    await writeFuses(copy);
    assert.deepEqual(await wrongFuses(copy), []);
  }));
