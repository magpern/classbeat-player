// The names a package carries and what a started one must say of itself (issue #1300): the pure rules,
// and packaging/name-package.ts on small stand-ins for the runtime of each system. The real packages are
// started by packaging/check-package.ts, in CI, on the system each is for.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { NtExecutable, NtExecutableResource, Resource } from "resedit";
import { APP_NAME, BUNDLE_ID, helperPlist, HELPERS, mainPlist, manifest, plistWith } from "../../packaging/names.ts";
import { executableName, hostsIn, mustFind, NOT_PAGES, PAGES, problems } from "../../packaging/report.ts";
import type { Problem, Report } from "../../packaging/report.ts";
import { UBUNTU_FILE } from "../../packaging/ubuntu.ts";
import { askedFor } from "../../packaging/version.ts";
import { NOTICE_TEXT } from "../../src/core/pairing/view.ts";

const APP = join(import.meta.dirname, "..", "..");
const PAGES_ANSWER: Report["pages"] = [...PAGES.map((p) => [p, "opened"] as const), ...NOT_PAGES.map((p) => [p, "ERR_BLOCKED_BY_CLIENT"] as const)];
const good: Report = { isPackaged: true, name: "classbeat-player", executable: "classbeat-player", sandboxed: true, loopbackHttp: NOTICE_TEXT.no_server, https: NOTICE_TEXT.no_keychain, keychain: false, mix: "disabled", args: ["--user-data-dir=/x", "--started-again"], variablesAtStart: ["HOME"], variables: ["HOME"], inspector: false, fonts: [4, 4], pages: PAGES_ANSWER, processes: [{ type: "zygote", has: false }, { type: "renderer", has: false }], hosts: ["localhost"] };


test("a package that says all it must passes, with and without a keychain", () => {
  for (const platform of ["linux", "darwin"]) assert.deepEqual(problems(good, platform), []);
  assert.deepEqual(problems({ ...good, executable: "classbeat-player.exe", keychain: true, https: "starting" }, "win32"), []);
  assert.equal(executableName("win32"), "classbeat-player.exe");
});

test("each thing a package must not say is a problem of its own", () => {
  const cases: [Partial<Report>, Problem][] = [
    [{ isPackaged: false }, "packaged"],
    [{ name: "Electron" }, "name"],
    [{ executable: "electron" }, "executable"],
    [{ sandboxed: false }, "sandbox"],
    [{ loopbackHttp: "starting" }, "loopback"],
    [{ https: "starting" }, "keychain"],
    [{ mix: "signed_in" }, "mix"],
    [{ args: ["--user-data-dir=/x", "--no-sandbox"] }, "arguments"],
    [{ variablesAtStart: ["HOME", "NODE_TLS_REJECT_UNAUTHORIZED"] }, "variables"],
    [{ variables: ["HOME", "NOT_A_VARIABLE_OF_ANYONE"] }, "variables"],
    [{ inspector: true }, "inspector"],
    [{ fonts: [3, 4] }, "fonts"],
    [{ fonts: [0, 0] }, "fonts"],
    [{ variablesAtStart: ["HOME", "NOT_A_VARIABLE_OF_ANYONE"] }, "variables"],
    [{ pages: PAGES_ANSWER.map(([n]) => [n, "opened"] as const) }, "pages"],
    [{ pages: PAGES_ANSWER.map(([n]) => [n, "ERR_BLOCKED_BY_CLIENT"] as const) }, "pages"],
    [{ pages: PAGES_ANSWER.slice(1) }, "pages"],
    [{ pages: PAGES_ANSWER.slice(0, -1) }, "pages"],
    [{ processes: [{ type: "zygote", has: true }, { type: "renderer", has: false }] }, "processes"],
    [{ processes: [{ type: "renderer", has: false }] }, "processes"],
    [{ processes: [{ type: "zygote", has: false }, { type: "renderer", has: false }, { type: "unread gpu-process", has: false }] }, "processes"],
    [{ hosts: ["localhost", "example.invalid"] }, "hosts"],
  ];
  for (const [bad, problem] of cases) assert.deepEqual(problems({ ...good, ...bad }, "linux"), [problem]);
  // An answer that is missing is no pass.
  assert.deepEqual(problems({} as Report, "linux"), [...new Set(cases.map(([, p]) => p))]);
});

test("the must-fail case asks for every rule but the app's name", () => {
  assert.deepEqual(mustFind(good), ["packaged", "executable", "sandbox", "loopback", "keychain", "mix", "arguments", "variables", "inspector", "processes", "hosts"]);
  assert.deepEqual(mustFind({ ...good, keychain: true }), ["packaged", "executable", "sandbox", "loopback", "mix", "arguments", "variables", "inspector", "processes", "hosts"]);
});

test("the framework's network log: every host in it, and a log that is not one is refused", () => {
  const log = '{"constants":{},\n"events": [\n{"params":{"url":"https://a.invalid:8/x?y"}},\n{"params":{"host":"b.invalid"}},{"params":{"host":"https://c.invalid"}},{"params":{"url":"wss://a.invalid/"}}';
  assert.deepEqual(hostsIn(log), ["a.invalid", "b.invalid", "c.invalid"]);
  assert.throws(() => hostsIn(""), /no network log/);
});

const plist = (strings: Record<string, string>): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n${Object.entries(strings).map(([k, v]) => `\t<key>${k}</key>\n\t<string>${v}</string>\n`).join("")}\t<key>LSUIElement</key>\n\t<true/>\n</dict>\n</plist>\n`;

test("a property list: strings are replaced or added, everything else stays, and an odd file is refused", () => {
  const out = plistWith(plist({ CFBundleName: "Electron", CFBundleIconFile: "electron.icns" }), { CFBundleName: "a & <b> $&", CFBundleExecutable: "x" });
  assert.match(out, /<key>CFBundleName<\/key>\s*<string>a &amp; &lt;b&gt; \$&amp;<\/string>/);
  assert.match(out, /<dict>\s*<key>CFBundleExecutable<\/key>\s*<string>x<\/string>/);
  assert.match(out, /electron\.icns<\/string>\s*<key>LSUIElement<\/key>\s*<true\/>/);
  assert.throws(() => plistWith("bplist00", { CFBundleName: "x" }), /not an XML property list/);
  assert.throws(() => plistWith(plist({ CFBundleName: "a" }).replace("LSUIElement", "CFBundleName"), { CFBundleName: "x" }), /cannot set/);
});

function runtime(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), "player-name-"));
  for (const [f, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), data);
  }
  return root;
}
const RC = "1.2.3-rc.1+b5";
const name = (root: string): string => execFileSync(process.execPath, [join(APP, "packaging", "name-package.ts"), root], { encoding: "utf8", stdio: "pipe", env: { ...process.env, PLAYER_VERSION: RC } });
const tree = (root: string): string[] => readdirSync(root, { recursive: true, encoding: "utf8" }).map((f) => f.replaceAll("\\", "/")).sort();

test("Linux: the executable has the app's name, the manifest is written, and the framework's start page is gone", () => {
  const root = runtime({ electron: "x", "resources/default_app.asar": "x", "resources/app/dist/main.cjs": "x" });
  try {
    name(root);
    assert.deepEqual(tree(root), [UBUNTU_FILE, APP_NAME, "resources", "resources/app", "resources/app/dist", "resources/app/dist/main.cjs", "resources/app/package.json"]);
    assert.equal(readFileSync(join(root, "resources/app/package.json"), "utf8"), manifest(askedFor(RC), null));
    // What Ubuntu needs before the first start: one line, with the commands of the release runbook (#1310).
    const line = readFileSync(join(root, UBUNTU_FILE), "utf8");
    assert.match(line, /^Ubuntu 23\.10 or later: [^\n]+\n$/);
    const commands = "sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox";
    assert.ok(line.endsWith(`${commands}\n`));
    assert.ok(readFileSync(join(APP, "..", "..", "docs", "runbooks", "player-release.md"), "utf8").includes(`\`${commands}\``));
    assert.deepEqual(JSON.parse(manifest(askedFor(RC), null)), { name: "classbeat-player", version: RC, main: "dist/main.cjs" });
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("macOS: the bundle, its executable, every helper and their property lists have the app's name and id", () => {
  const files: Record<string, string> = { "Electron.app/Contents/MacOS/Electron": "x", "Electron.app/Contents/Info.plist": plist({ CFBundleName: "Electron", CFBundleExecutable: "Electron" }), "Electron.app/Contents/Resources/default_app.asar": "x", "Electron.app/Contents/Resources/app/dist/main.cjs": "x" };
  for (const h of HELPERS) {
    files[`Electron.app/Contents/Frameworks/Electron Helper${h}.app/Contents/MacOS/Electron Helper${h}`] = "x";
    files[`Electron.app/Contents/Frameworks/Electron Helper${h}.app/Contents/Info.plist`] = plist({ CFBundleName: `Electron Helper${h}` });
  }
  const root = runtime(files);
  try {
    name(root);
    assert.deepEqual(tree(root).filter((f) => /electron/i.test(f)), []);
    const contents = join(root, "classbeat-player.app", "Contents");
    const has = (file: string, strings: Readonly<Record<string, string>>): void => {
      const xml = readFileSync(file, "utf8");
      for (const [k, v] of Object.entries(strings)) assert.ok(xml.includes(`<key>${k}</key>\n\t<string>${v}</string>`), `${file}: ${k}`);
      assert.ok(!xml.includes("Electron"), file);
    };
    const main = mainPlist(askedFor(RC));
    has(join(contents, "Info.plist"), main);
    assert.deepEqual([main.CFBundleIdentifier, main.CFBundleShortVersionString, main.CFBundleVersion], [BUNDLE_ID, RC, "1.2.3"]);
    assert.ok(existsSync(join(contents, "MacOS", APP_NAME)) && existsSync(join(contents, "Resources", "app", "package.json")));
    for (const h of HELPERS) {
      has(join(contents, "Frameworks", `${APP_NAME} Helper${h}.app`, "Contents", "Info.plist"), helperPlist(h));
      assert.ok(existsSync(join(contents, "Frameworks", `${APP_NAME} Helper${h}.app`, "Contents", "MacOS", `${APP_NAME} Helper${h}`)));
    }
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("Windows: the executable and its version resource have the app's name", () => {
  const exe = NtExecutable.createEmpty(false, false);
  const res = NtExecutableResource.from(exe);
  const info = Resource.VersionInfo.createEmpty();
  info.lang = 1033;
  info.setStringValues({ lang: 1033, codepage: 1200 }, { ProductName: "Electron", FileDescription: "Electron", OriginalFilename: "electron.exe", LegalCopyright: "kept" });
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  const root = runtime({ "electron.exe": Buffer.from(exe.generate()), "resources/default_app.asar": "x", "resources/app/dist/main.cjs": "x" });
  try {
    name(root);
    assert.deepEqual(tree(root).filter((f) => /electron/i.test(f)), []);
    const [named] = Resource.VersionInfo.fromEntries(NtExecutableResource.from(NtExecutable.from(readFileSync(join(root, "classbeat-player.exe")))).entries);
    const strings = named!.getStringValues({ lang: 1033, codepage: 1200 });
    assert.deepEqual(strings, { CompanyName: "classbeat", FileDescription: "classbeat player", FileVersion: RC, InternalName: "classbeat-player", OriginalFilename: "classbeat-player.exe", ProductName: "classbeat player", ProductVersion: RC, LegalCopyright: "kept" });
    const { fileVersionMS, fileVersionLS, productVersionMS, productVersionLS } = named!.fixedInfo;
    assert.deepEqual([fileVersionMS, fileVersionLS, productVersionMS, productVersionLS], [0x10002, 0x30000, 0x10002, 0x30000]);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("a runtime of another shape, or a package with no app in it, is refused", () => {
  const shapes: Record<string, string>[] = [{ "resources/app/dist/main.cjs": "x" }, { electron: "x", "resources/default_app.asar": "x" }, { electron: "x", "resources/app/dist/main.cjs": "x" }];
  for (const files of shapes) {
    const root = runtime(files);
    try {
      assert.throws(() => name(root));
    } finally {
      rmSync(root, { recursive: true });
    }
  }
});
