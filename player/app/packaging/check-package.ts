// Starts an archive that scripts/package-desktop.sh made, on the system it is for, and fails unless
// the app in it has its own name, knows that it is packaged (issue #1300) and is hardened (issue #1308,
// check-hardening.ts). The starts are of one unpacked copy in a temporary folder:
//  1. as shipped: it runs under its own process names, and a second start leaves the first alone;
//  2. with packaging/probe.cjs as its entry point, given everything that is meant for development and
//     tests: it must say what packaging/report.ts asks;
//  3. the same with a changed file, another build setting, another version, and then under the framework's
//     executable name, which must all fail: the check can tell them apart;
//  4. with no setting, and the address of this script's own server in the build, one that a package does not
//     take, and none (check-address.ts).
// The version must be the one in PLAYER_VERSION, or that of a development build without it (version.ts), and
// the server's address the one in PLAYER_BACKEND_ORIGIN, or none without it (address.ts).
// The app itself has nothing that serves this check. No network: the app's own rule leaves the framework
// no host, the update check is off, and the only server is this script's own on loopback.
// Usage: node packaging/check-package.ts <archive.tar.gz>   (Linux: under xvfb-run, with user namespaces on)
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { takesVariable } from "../src/core/clean-start.ts";
import { ADDRESS_SETTING, addressFor } from "./address.ts";
import { packageAt } from "./app-archive.ts";
import { localServer, startedAsBuilt } from "./check-address.ts";
import { CHANGED_FILES, checkSettings, givenNothingCounts, probedCopy, readersStart, withFrameworkSettings } from "./check-hardening.ts";
import { letGo, noReport, REMOVAL, thenClean, thenEnd } from "./ended.ts";
import { processes } from "./holders.ts";
import { APP_NAME, BUNDLE_ID, DISPLAY_NAME, FRAMEWORK_NAME, manifest, plistWith } from "./names.ts";
import { DEVELOPMENT_ONLY, executableName, hostsIn, MARKER, mustFind, NOT_PAGES, NOT_TAKEN_SWITCHES, NOT_TAKEN_VARIABLES, PAGES, problems, RECORDER_HOSTS } from "./report.ts";
import type { Report } from "./report.ts";
import { checkSystemVersion } from "./check-version.ts";
import { askedFor, otherThan, VERSION_SETTING, versionProblems } from "./version.ts";
import type { VersionReport } from "./version.ts";

const { platform } = process;
const START_MS = 90_000;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const alive = (p: ChildProcess): boolean => p.exitCode === null && p.signalCode === null;

async function until(what: string, cond: () => boolean): Promise<void> {
  for (const end = Date.now() + START_MS; !cond(); await sleep(250)) if (Date.now() > end) throw new Error(`timed out: ${what}`);
}

async function unpack(archive: string, to: string): Promise<string> {
  // Piped: GNU tar on Windows reads "D:" in a path as a remote host.
  const tar = spawn("tar", ["-xzf", "-"], { cwd: to, stdio: ["pipe", "inherit", "inherit"] });
  const ended = new Promise<number | null>((resolve, reject) => tar.on("error", reject).on("close", resolve));
  await pipeline(createReadStream(archive), tar.stdin);
  if ((await ended) !== 0) throw new Error("tar failed");
  const folders = readdirSync(to);
  if (folders.length !== 1) throw new Error(`the archive holds ${folders.length} folders`);
  return join(to, folders[0]!);
}

/** The names as the system itself reads them from the package. Linux has none beside the executable's. */
function systemNames(exe: string): void {
  const read = (command: string, ...args: string[]): string => execFileSync(command, args, { encoding: "utf8" }).trim();
  const plist = join(dirname(exe), "..", "Info.plist");
  const named = (key: string): string => read("plutil", "-extract", key, "raw", "-o", "-", plist);
  const [got, want] =
    platform === "darwin"
      ? [["CFBundleIdentifier", "CFBundleDisplayName", "CFBundleExecutable"].map(named), [BUNDLE_ID, DISPLAY_NAME, APP_NAME]]
      : platform === "win32"
        ? [read("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$v = (Get-Item -LiteralPath $env:PACKAGE_CHECK_EXE).VersionInfo; $v.FileDescription; $v.ProductName; $v.OriginalFilename").split(/\r?\n/), [DISPLAY_NAME, DISPLAY_NAME, executableName(platform)]]
        : [[], []];
  if (got.join("|") !== want.join("|")) throw new Error(`the system reads the names ${got.join(", ")}, not ${want.join(", ")}`);
}

let runs = 0;
function start(work: string, exe: string, args: readonly string[], env: Readonly<Record<string, string>>, userData = join(work, `data-${++runs}`)): { child: ChildProcess; userData: string; said: () => string } {
  mkdirSync(userData, { recursive: true });
  writeFileSync(join(userData, "update-settings.json"), JSON.stringify({ automaticChecks: false, prereleases: false, feed: "" }));
  // Only what a package takes, so that it runs in the process started here; `env` and `args` are what is being checked.
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => takesVariable(platform, name)));
  const child = spawn(exe, [...args, `--user-data-dir=${userData}`], { stdio: ["ignore", "inherit", "pipe"], env: { ...own, ...env } });
  let said = "";
  child.stderr!.on("data", (c: Buffer) => {
    said += c.toString();
    process.stderr.write(c);
  });
  return { child, userData, said: () => said };
}

/** Every start is over only when its processes are gone and the files that a later case writes are free, however it ended (ended.ts). */
const over = (work: string, exe: string): Promise<void> => letGo(work, [exe, join(dirname(exe), platform === "darwin" ? "../Resources" : "resources", "app.asar")]);

async function shipped(work: string, exe: string): Promise<void> {
  const first = start(work, exe, [], {});
  await thenEnd(async () => {
    // macOS runs the pages in a helper app; elsewhere every process is the executable itself.
    const page = platform === "darwin" ? `/${APP_NAME} Helper (Renderer)` : exe;
    await until("the class list's process, under the app's name", () => {
      if (!alive(first.child)) throw new Error(`the app ended at its start: ${first.child.exitCode ?? first.child.signalCode}`);
      return processes().some((c) => c.includes(page) && c.includes("--type=renderer"));
    });
    const second = start(work, exe, [], {}, first.userData);
    await until("the second start ending by itself", () => !alive(second.child));
    if (second.child.exitCode !== 0) throw new Error(`the second start ended with ${second.child.exitCode ?? second.child.signalCode}`);
    await sleep(1000);
    if (!alive(first.child)) throw new Error("the first start ended with the second");
    if (first.said().includes("Failed to load URL")) throw new Error("the class list did not load");
  }, async () => {
    await thenEnd(() => {
      first.child.kill();
      return until("the app ending", () => !alive(first.child));
    }, () => over(work, exe));
  });
}

async function probed(work: string, exe: string, origin: string, args: readonly string[] = DEVELOPMENT_ONLY, env: Readonly<Record<string, string>> = {}, recorder = false, asStarted = false): Promise<Report & VersionReport> {
  const n = ++runs;
  const [file, network, data] = [join(work, `report-${n}.json`), join(work, `network-${n}.json`), join(work, `probed-${n}`)];
  mkdirSync(data);
  // Where the app is asked what it does with the environment as it was started, no later question may reach the server: no program calls port 1.
  const https = asStarted ? "https://localhost:1" : origin.replace("http://127.0.0.1", "https://localhost");
  writeFileSync(join(data, "package-check.json"), JSON.stringify({ http: origin, https, report: file, network, recorder, asStarted, marker: MARKER, pages: [...PAGES, ...NOT_PAGES] }));
  const { child, said } = start(work, exe, args, { ...(asStarted ? {} : { [ADDRESS_SETTING]: origin }), ...env }, data);
  const kill = (): void => void (alive(child) && child.kill("SIGKILL"));
  await thenClean(async () => {
    // The report can come from a process that the first one started in its place.
    await thenEnd(() => until("the app's report", () => {
      if (!alive(child) && child.exitCode !== 0) throw noReport(/integrity violation/i.test(said()) ? CHANGED_FILES : (child.exitCode ?? child.signalCode));
      return existsSync(file);
    }), async (failed) => {
      // With its report written the app ends by itself; every process of it, those that carry no data folder too.
      await thenEnd(async () => void (failed && kill()), () => over(work, exe));
    });
  }, kill);
  const report = JSON.parse(readFileSync(file, "utf8")) as Report & VersionReport;
  const listening = /(?:Debugger|DevTools) listening/.test(said()) || existsSync(join(data, "DevToolsActivePort"));
  return { ...report, inspector: report.inspector || listening, hosts: [...new Set([...report.hosts, ...hostsIn(readFileSync(network, "utf8"))])] };
}

/** The same package under the framework's executable name. */
function underFrameworkName(exe: string): string {
  const to = join(dirname(exe), platform === "darwin" ? FRAMEWORK_NAME : executableName(platform).replace(APP_NAME, FRAMEWORK_NAME.toLowerCase()));
  renameSync(exe, to);
  if (platform === "darwin") {
    const plist = join(dirname(exe), "..", "Info.plist");
    writeFileSync(plist, plistWith(readFileSync(plist, "utf8"), { CFBundleExecutable: FRAMEWORK_NAME }));
  }
  return to;
}

const version = askedFor(process.env[VERSION_SETTING]);
const address = addressFor(process.env[ADDRESS_SETTING]);
// The app gets the setting only where this script gives it one.
delete process.env[ADDRESS_SETTING];
const archive = process.argv[2];
if (archive === undefined) throw new Error("usage: check-package.ts <archive.tar.gz>");
// The folder's long name: Windows may give the temporary folder's short one.
const work = realpathSync.native(mkdtempSync(join(tmpdir(), "package-check-")));
const server = await localServer();
await thenClean(async () => {
  const { origin, https } = server;
  // An install folder may have any name (#1310); any-folder.e2e.test.ts has the letters outside ASCII.
  const unpacked = join(work, "a~1 [x]^ 100% p%41 #1 it's");
  mkdirSync(unpacked);
  const root = await unpack(archive, unpacked);
  const p = packageAt(root);
  const exe = p.executable;
  await checkSettings(p);
  readersStart(p.system);

  process.env.PACKAGE_CHECK_EXE = exe;
  systemNames(exe);
  checkSystemVersion(exe, version);
  await shipped(work, exe);
  console.log("as shipped: runs under its own name, and a second start leaves the first alone");

  // Its copy has an address that a package takes, so that a setting it does not take is seen to go on to no other one.
  await probedCopy(p, work, version, https, manifest(version, address));
  const asBuilt = (reaches: boolean): Promise<Report & VersionReport> => startedAsBuilt(server, reaches, () => probed(work, exe, origin, [], {}, false, true));
  // With none of the switches and no setting, then with each alone, so that a failure names its cause.
  for (const args of [[], ...DEVELOPMENT_ONLY.map((s) => [s])]) {
    const report = args.length === 0 ? await asBuilt(true) : await probed(work, exe, origin, args);
    console.log("the app says, started with", args.join(" ") || "no switch", JSON.stringify(report));
    const found = [...problems(report, platform), ...versionProblems(report, version)];
    if (found.length > 0) throw new Error(`not as a package must be: ${found.join(", ")}`);
  }

  const startWith = (args: readonly string[], env: Readonly<Record<string, string>>): Promise<Report> => probed(work, exe, origin, args, env);
  await givenNothingCounts(p, work, startWith);
  await withFrameworkSettings(p, work, startWith);

  // An address that a package does not take, and with the other version none.
  await probedCopy(p, work, version, origin);
  await asBuilt(false);
  await probedCopy(p, work, otherThan(version), null);
  const changed = await asBuilt(false);
  console.log("must fail, with another version:", JSON.stringify(changed.versions));
  if (versionProblems(changed, version).length !== 2) throw new Error("the check cannot tell one version from another");

  const other = await probed(work, underFrameworkName(exe), origin, [...DEVELOPMENT_ONLY, ...NOT_TAKEN_SWITCHES], NOT_TAKEN_VARIABLES, true);
  console.log("must fail, under the framework's name:", JSON.stringify(other));
  if (problems(other, platform).join() !== mustFind(other).join()) throw new Error(`the check cannot tell: found ${problems(other, platform).join(", ") || "nothing"}, not ${mustFind(other).join(", ")}`);
  if (!other.processes.every((p) => p.has)) throw new Error("the check does not see the environment of every process");
  if (!RECORDER_HOSTS.every((h) => other.hosts.includes(h))) throw new Error(`the check does not see every request: ${other.hosts.join(", ")}`);
  console.log("package check passed");
}, () => {
  server.close();
  rmSync(work, { recursive: true, force: true, ...REMOVAL });
});
