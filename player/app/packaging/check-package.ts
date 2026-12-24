// Starts an archive that scripts/package-desktop.sh made, on the system it is for, and fails unless
// the app in it has its own name and knows that it is packaged (issue #1300). Its starts, of one
// unpacked copy in a temporary folder:
//  1. as shipped: it runs under its own process names, and a second start leaves the first alone;
//  2. with packaging/probe.cjs as its entry point, given everything that is meant for development and
//     tests: it must say what packaging/report.ts asks;
//  3. the same with another version, and then under the framework's executable name, which must both
//     fail: the check can tell them apart.
// The version must be the one in PLAYER_VERSION, or that of a development build without it (version.ts).
// The app itself has nothing that serves this check. No network: names resolve to
// nothing, the update check is off, and the only server is this script's own on loopback.
// Usage: node packaging/check-package.ts <archive.tar.gz>   (Linux: under xvfb-run, with user namespaces on)
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { APP_NAME, BUNDLE_ID, DISPLAY_NAME, FRAMEWORK_NAME, manifest, plistWith } from "./names.ts";
import { DEVELOPMENT_ONLY, executableName, mustFind, problems } from "./report.ts";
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

/** The command line of every running process, the system's own listing. */
function commandLines(): string[] {
  const listed =
    platform === "win32"
      ? execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }"], { encoding: "utf8", maxBuffer: 1 << 26 })
      : execFileSync("ps", ["-axww", "-o", "args="], { encoding: "utf8", maxBuffer: 1 << 26 });
  return listed.split(/\r?\n/);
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
  const child = spawn(exe, [`--user-data-dir=${userData}`, "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", ...args], { stdio: ["ignore", "inherit", "pipe"], env: { ...process.env, ...env } });
  let said = "";
  child.stderr!.on("data", (c: Buffer) => {
    said += c.toString();
    process.stderr.write(c);
  });
  return { child, userData, said: () => said };
}

async function shipped(work: string, exe: string): Promise<void> {
  const first = start(work, exe, [], {});
  try {
    // macOS runs the pages in a helper app; elsewhere every process is the executable itself.
    const page = platform === "darwin" ? `/${APP_NAME} Helper (Renderer)` : exe;
    await until("the class list's process, under the app's name", () => {
      if (!alive(first.child)) throw new Error(`the app ended at its start: ${first.child.exitCode ?? first.child.signalCode}`);
      return commandLines().some((c) => c.includes(page) && c.includes("--type=renderer"));
    });
    const second = start(work, exe, [], {}, first.userData);
    await until("the second start ending by itself", () => !alive(second.child));
    if (second.child.exitCode !== 0) throw new Error(`the second start ended with ${second.child.exitCode ?? second.child.signalCode}`);
    await sleep(1000);
    if (!alive(first.child)) throw new Error("the first start ended with the second");
    if (first.said().includes("Failed to load URL")) throw new Error("the class list did not load");
  } finally {
    first.child.kill();
    await until("the app ending", () => !alive(first.child));
  }
}

async function probed(work: string, exe: string, origin: string, args: readonly string[] = DEVELOPMENT_ONLY): Promise<Report & VersionReport> {
  const file = join(work, `report-${runs + 1}.json`);
  const https = origin.replace("http:", "https:");
  const { child, userData } = start(work, exe, args, { PLAYER_BACKEND_ORIGIN: origin, PACKAGE_CHECK_HTTPS: https, PACKAGE_CHECK_REPORT: file });
  try {
    // The report can come from a process that the first one started in its place.
    await until("the app's report", () => {
      if (!alive(child) && child.exitCode !== 0) throw new Error(`the app ended with no report: ${child.exitCode ?? child.signalCode}`);
      return existsSync(file);
    });
    await until("the app ending", () => !commandLines().some((c) => c.includes(userData)));
  } finally {
    if (alive(child)) child.kill("SIGKILL");
  }
  return JSON.parse(readFileSync(file, "utf8")) as Report & VersionReport;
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
const archive = process.argv[2];
if (archive === undefined) throw new Error("usage: check-package.ts <archive.tar.gz>");
// The folder's long name: Windows may give the temporary folder's short one.
const work = realpathSync.native(mkdtempSync(join(tmpdir(), "package-check-")));
const server = createServer((_q, s) => void s.writeHead(500).end());
try {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // An install folder may have any name (#1310); any-folder.e2e.test.ts has the letters outside ASCII.
  const unpacked = join(work, "a~1 [x]^ 100% p%41 #1 it's");
  mkdirSync(unpacked);
  const root = await unpack(archive, unpacked);
  const contents = join(root, `${APP_NAME}.app`, "Contents");
  const exe = platform === "darwin" ? join(contents, "MacOS", APP_NAME) : join(root, executableName(platform));
  const app = platform === "darwin" ? join(contents, "Resources", "app") : join(root, "resources", "app");
  if (readFileSync(join(app, "package.json"), "utf8") !== manifest(version)) throw new Error(`the package's manifest is not the app's own, or not of version ${version.text}`);

  process.env.PACKAGE_CHECK_EXE = exe;
  systemNames(exe);
  checkSystemVersion(exe, version);
  await shipped(work, exe);
  console.log("as shipped: runs under its own name, and a second start leaves the first alone");

  copyFileSync(join(import.meta.dirname, "probe.cjs"), join(app, "probe.cjs"));
  writeFileSync(join(app, "package.json"), manifest(version, "probe.cjs"));
  // With none of the switches, then with each alone, so that a failure names its cause.
  for (const args of [[], ...DEVELOPMENT_ONLY.map((s) => [s])]) {
    const report = await probed(work, exe, origin, args);
    console.log("the app says, started with", args.join(" ") || "no switch", JSON.stringify(report));
    const found = [...problems(report, platform), ...versionProblems(report, version)];
    if (found.length > 0) throw new Error(`not as a package must be: ${found.join(", ")}`);
  }

  writeFileSync(join(app, "package.json"), manifest(otherThan(version), "probe.cjs"));
  const changed = await probed(work, exe, origin, []);
  console.log("must fail, with another version:", JSON.stringify(changed.versions));
  if (versionProblems(changed, version).length !== 2) throw new Error("the check cannot tell one version from another");

  const other = await probed(work, underFrameworkName(exe), origin);
  console.log("must fail, under the framework's name:", JSON.stringify(other));
  if (problems(other, platform).join() !== mustFind(other).join()) throw new Error(`the check cannot tell: found ${problems(other, platform).join(", ") || "nothing"}, not ${mustFind(other).join(", ")}`);
  console.log("package check passed");
} finally {
  server.close();
  rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
