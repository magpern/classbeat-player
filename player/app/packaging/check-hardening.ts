// The part of check-package.ts that holds a package's hardening (issue #1308): the framework's build
// settings as they are in the finished archive, and what they and core/clean-start.ts do when the
// package is started with everything that it does not take.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FuseV1Options } from "@electron/fuses";
import { archiveOf, headerHash, putApp, signAdHoc, takeApp } from "./app-archive.ts";
import type { Package } from "./app-archive.ts";
import { FUSES, writeFuses, wrongFuses } from "./fuses.ts";
import { manifest } from "./names.ts";
import { MARKER, NOT_TAKEN_SWITCHES, NOT_TAKEN_VARIABLES, OTHER_PAGE, problems, UNKNOWN_VARIABLE } from "./report.ts";
import type { Report } from "./report.ts";
import { APP_FILES } from "../src/core/app-address.ts";
import { helperEnvironment } from "../src/core/clean-start.ts";
import { BUSCTL } from "../src/core/link/linux-calls.ts";
import { OSASCRIPT } from "../src/core/link/macos-scripts.ts";
import { askedFor } from "./version.ts";
import type { PackageVersion } from "./version.ts";
import { powershellPath } from "../src/main/readers/windows-script.ts";

export type Start = (args: readonly string[], env: Readonly<Record<string, string>>) => Promise<Report>;

/** What check-package.ts says when the framework ended the app because of its files. */
export const CHANGED_FILES = "its files were changed";

/** The settings, and the archive's hash where the framework looks for it, read from the files as they are. */
export async function checkSettings(p: Package): Promise<void> {
  const wrong = await wrongFuses(p.target);
  if (wrong.length > 0) throw new Error(`the framework's settings are not a package's: ${wrong.join(", ")}`);
  if (existsSync(join(p.resources, "app"))) throw new Error("the package has an app folder beside its archive");
  const holder = p.system === "darwin" ? join(p.target, "Contents", "Info.plist") : p.system === "win32" ? p.executable : null;
  if (holder !== null && !readFileSync(holder).includes(headerHash(archiveOf(p)))) throw new Error("the archive's hash is not in the package");
  console.log(`the framework's ${Object.keys(FUSES).length} settings are a package's`);
}

/** Makes the check's own copy start with packaging/probe.cjs and carry `version` and `address`. `shipped`: the manifest it must have had. */
export async function probedCopy(p: Package, work: string, version: PackageVersion, address: string | null, shipped?: string): Promise<void> {
  const folder = join(work, "app");
  rmSync(folder, { recursive: true, force: true });
  takeApp(p, folder);
  if (shipped !== undefined && readFileSync(join(folder, "package.json"), "utf8") !== shipped) throw new Error("the package's manifest is not the app's own, or not of the version and the server's address asked for");
  for (const file of ["probe.cjs", "children.cjs"]) copyFileSync(join(import.meta.dirname, file), join(folder, file));
  writeFileSync(join(folder, "package.json"), manifest(version, address, "probe.cjs"));
  const missing = APP_FILES.filter((f) => !existsSync(join(folder, "dist", f)));
  if (missing.length > 0) throw new Error(`the package has not every file of the app's pages: ${missing.join(", ")}`);
  // A page beside the app's own: it must not open.
  copyFileSync(join(folder, "dist", "presenter.html"), join(folder, "dist", OTHER_PAGE));
  await putApp(p, folder);
  signAdHoc(p);
  await checkSettings(p);
}

/** A script that says that it ran, by a file. */
function script(file: string): { readonly ran: () => boolean; readonly text: string } {
  const mark = `${file}.ran`;
  return { ran: () => existsSync(mark), text: `require("node:fs").writeFileSync(${JSON.stringify(mark)}, "");\n` };
}

/**
 * The program that reads the music state runs with the only variables it is given, and has what the
 * reader's script uses. No music app is asked: none is here.
 */
export function readersStart(system: Package["system"]): void {
  const env = helperEnvironment(system, process.env);
  // Windows PowerShell takes half a minute for this on CI's machines, and once took more than a minute: the limit is for one that hangs.
  const run = (file: string, ...args: string[]): string => execFileSync(file, args, { env, encoding: "utf8", timeout: 180_000 });
  const script = "Add-Type -AssemblyName System.Runtime.WindowsRuntime; $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]; @((New-Object System.Text.UTF8Encoding $false).WebName) | Where-Object { $_ } | ForEach-Object { 'ready ' + (@{ a = 1 } | ConvertTo-Json -Compress) }";
  const said = system === "win32" ? run(powershellPath(process.env), "-NoProfile", "-NonInteractive", "-Command", script) : system === "darwin" ? run(OSASCRIPT, "-e", 'return "ready"') : existsSync(BUSCTL) ? run(BUSCTL, "--version") : "ready: no busctl here";
  if (!/^(?:ready|systemd)/.test(said)) throw new Error(`the music reader's program does not start: ${said}`);
  console.log("the music reader's program starts:", said.split(/\r?\n/)[0]);
}

/** Started with everything that a package does not take, it says what it says without. */
export async function givenNothingCounts(p: Package, work: string, start: Start): Promise<void> {
  const plain = script(join(work, "plain.cjs"));
  writeFileSync(join(work, "plain.cjs"), plain.text);
  // A variable of nobody's alone: no process of the app may have it, those included that the framework starts itself.
  const one = await start([], { [UNKNOWN_VARIABLE]: MARKER });
  console.log("the app says, started with a variable that nobody knows", JSON.stringify(one));
  if (problems(one, process.platform).length > 0) throw new Error(`a variable that nobody knows is still there: ${problems(one, process.platform).join(", ")}`);
  // An app folder beside the archive.
  const beside = join(p.resources, "app");
  const other = script(join(work, "beside"));
  mkdirSync(beside);
  writeFileSync(join(beside, "package.json"), manifest(askedFor(undefined), null, "main.cjs"));
  writeFileSync(join(beside, "main.cjs"), other.text);
  try {
    const report = await start([join(work, "plain.cjs"), ...NOT_TAKEN_SWITCHES], { ...NOT_TAKEN_VARIABLES, ELECTRON_RUN_AS_NODE: "1" });
    console.log("the app says, started with what a package does not take", JSON.stringify(report));
    const found = problems(report, process.platform);
    if (plain.ran()) found.push("executable");
    if (other.ran()) throw new Error("the package ran an app that is not its own");
    if (found.length > 0) throw new Error(`a package took what it must not: ${found.join(", ")}`);
  } finally {
    rmSync(beside, { recursive: true });
  }
}

/** Must fail: the same package with a file of the app changed (its script, then a page's), and with settings that are not a package's. */
export async function withFrameworkSettings(p: Package, work: string, start: Start): Promise<void> {
  // The framework compares the archive with its hash on macOS and Windows only.
  if (p.system !== "linux") {
    const archive = archiveOf(p);
    const was = readFileSync(archive);
    // The page is read by the app's own handler (src/main/app-pages.ts), once the scripts run.
    for (const [what, text] of [["script", "Runs the packaged app"], ["page", readFileSync(join(work, "app", "dist", "classlist.html"))]] as const) {
      const changed = Buffer.from(was);
      const at = changed.indexOf(text);
      if (at < 0) throw new Error(`no ${what} to change in the archive`);
      changed.writeUInt8(changed.readUInt8(at) ^ 1, at);
      writeFileSync(archive, changed);
      const said = await start([], {}).then(() => "it started", String);
      console.log(`must fail, with a changed ${what}:`, said);
      if (!said.includes(CHANGED_FILES)) throw new Error(`the framework did not refuse a changed ${what}`);
    }
    writeFileSync(archive, was);
  }
  const file = join(work, "as-node.cjs");
  const plain = script(file);
  writeFileSync(file, `${plain.text}process.exit(3);\n`);
  // With the rights of file pages back, no page of the app's opens otherwise, so only the setting itself can tell.
  await writeFuses(p.target, { ...FUSES, [FuseV1Options.GrantFileProtocolExtraPrivileges]: true });
  const rights = await wrongFuses(p.target);
  if (rights.join() !== "GrantFileProtocolExtraPrivileges") throw new Error("the check cannot tell a package that gives file pages extra rights");
  console.log("must fail, with the rights of file pages:", rights.join());
  await writeFuses(p.target, { ...FUSES, 0: true });
  signAdHoc(p);
  const wrong = await wrongFuses(p.target);
  await start([file], { ELECTRON_RUN_AS_NODE: "1" }).catch(() => undefined);
  if (wrong.join() !== "RunAsNode" || !plain.ran()) throw new Error("the check cannot tell a setting that is not a package's");
  console.log("must fail, with another setting:", wrong.join());
  await writeFuses(p.target);
  signAdHoc(p);
}
