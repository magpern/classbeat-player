// The source checks of macos-shell.test.ts: what may start a process or open anything, the scripts,
// the reader's builders, and the two preload bridges. Each reads two views (rule-sources.ts, issue
// #861): `slashCode`, as before, and the file with only its real comments out, so a "//" or "/*" in a
// string hides nothing from it. The pins that a line must be there stay on `slashCode` alone.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { APP_SRC, type Check, differs, forbids, slashCode, withSource } from "./rule-sources.ts";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
export const sources = files(APP_SRC).map((p) => ({ path: relative(APP_SRC, p).split(sep).join("/"), text: readFileSync(p, "utf8") }));
export const raw = (path: string): string => sources.find((s) => s.path === path)?.text ?? assert.fail(`missing ${path}`);
/** The sources a check hits, sorted. */
export const holders = (check: Check): string[] => sources.filter((s) => check(s.path, s.text)).map((s) => s.path).sort();

// The Windows helper (#42) is the one process not run with execFile, started in
// main/readers/windows-spawn.ts; test/unit/windows-script.test.ts pins how.
export const WINDOWS_SPAWN = "main/readers/windows-spawn.ts";
export const EXEC_READERS = ["main/linux-reader.ts", "main/macos-reader.ts"];
// The places that open anything in the system: the pairing page in the browser (#74), and the newer
// version's release page (#798, ADR 0014 section 2), each checked by its own test.
export const OPENS_PAGE = "main/pairing/setup.ts";
export const OPENS_RELEASE = "main/update/setup.ts";
// The only files that name `openPage`: the two setups that wire it and the two services that call it.
/** How often each allowed file names `openPage` (declaration plus the calls the pins above name). */
const OPEN_PAGE_COUNT: Record<string, number> = { "main/pairing/service.ts": 3, "main/pairing/setup.ts": 1, "main/update/service.ts": 2, "main/update/setup.ts": 1 };
/** The parameter that holds the deps in each service: it may appear only before a `.`. */
const HOLDER: Record<string, string> = { "main/pairing/service.ts": "d", "main/update/service.ts": "deps" };
export const NAMES_OPEN_PAGE = ["main/pairing/service.ts", "main/pairing/setup.ts", "main/update/service.ts", "main/update/setup.ts"];

/** The files that name `openPage`, which must be NAMES_OPEN_PAGE and no others (an allowlist, by `holders`). */
export const namesOpenPage: Check = forbids(/\bopenPage\b/, slashCode);

/** The one form that may load electron: a static import of plain names, one line, no alias (`import { a, b } from "electron";`). */
const ELECTRON_IMPORT = /^import (?:type )?\{ \w+(?:, \w+)* \} from "electron";$/gm;
/**
 * The parts of `namesShell`, each a way to reach electron's `shell`; a file that matches any part
 * reaches it. `imports` is the check before issue #1089. Since #1089 the other two are allowlists:
 * `names` lets the word `shell` stand only as the `shell: false` of a process option, so `shell` is
 * hit wherever it is named, as an import or re-export from any module (`import { shell } from
 * "./x.ts"`, `export { shell } from "..."`), a destructured name (`const { shell } = await
 * import("electron")`) or a key (`e["shell"]`); `loaders` lets a module be loaded only by a static
 * import, and electron only in ELECTRON_IMPORT, so a dynamic `import(`, a `require`, `export * from
 * "electron"` or "electron/common" is hit even when the name `shell` is built at run time.
 */
export const SHELL_REACH = {
  imports: forbids(/import\s*(\{[^}]*\bshell\b[^}]*\}|\*\s*as\s+\w+|\w+)\s*from\s*"electron"|require\(\s*"electron"\s*\)|\.shell\b/, slashCode),
  names: differs((v) => /\bshell\b/.test(v.replace(/\bshell: false\b/g, "")), false, slashCode),
  loaders: differs((v) => /["'`]electron(?:\/[^"'`]*)?["'`]|\bimport\s*\(|\b(?:require|createRequire)\b/.test(v.replace(ELECTRON_IMPORT, "")), false, slashCode),
} satisfies Record<string, Check>;
/** A check that hits when any of `parts` hits. */
export const anyOf = (parts: readonly Check[]): Check => (path, text, views) => parts.some((c) => c(path, text, views));
/** The files that reach electron's `shell` (SHELL_REACH): the two setups, no others. */
export const namesShell: Check = anyOf(Object.values(SHELL_REACH));

const count = (re: RegExp) => (v: string): number => v.match(re)?.length ?? 0;
const once = (re: RegExp): Check => differs(count(re), 1, slashCode);
const groups = (re: RegExp) => (v: string): (string | undefined)[] => [...v.matchAll(re)].map((m) => m[1]);
const names = groups(/^ {2}(\w+):/gm);

export const EXPOSED = ["getState", "command", "openDropped", "onUpdate", "startPairing", "pairingState", "reopenPairingPage", "unpair", "listView", "startClass", "openClassFile", "dismissFileError", "backToClass", "mixSignIn", "mixSignOut", "findMusicFiles", "cancelMusicFilesFind", "liveView", "startLive", "endLive", "makeControlCode", "dropPhone", "riders", "dropRider", "lockJoining", "newJoinCode", "updateStatus", "checkForUpdate", "openReleasePage", "setAutomaticChecks", "setPrereleases"];
const CHANNELS = ["player:state", "player:command", "player:open-dropped", "player:update", "player:pairing-start", "player:pairing-state", "player:unpair", "player:pairing-reopen", "list:view", "list:start", "list:open-file", "list:dismiss-error", "list:back", "player:mix-sign-in", "player:mix-sign-out", "room:state", "room:update", "room:command", "room:end", "room:remote-state", "room:remote-start", "room:remote-stop", "room:remote-update", "room:mix", "room:mix-report", "room:local", "room:local-report", "live:view", "live:start", "live:end", "live:code", "live:drop", "live:riders", "live:drop-rider", "live:lock", "live:new-code", "update:status", "update:check", "update:open-release", "update:set-auto", "update:set-prereleases", "player:music-files-find", "player:music-files-find-cancel"];
export const ROOM_EXPOSED = ["state", "onUpdate", "start", "pause", "resume", "previous", "next", "forward", "back", "undo", "follow", "endClass", "remoteState", "startRemote", "stopRemote", "onRemote", "onMix", "mixReport", "onLocal", "localReport"];

/** Each check by name; a check hits a file that breaks it in any view. */
export const MAC = {
  // Only the readers and the Windows helper name child_process (an allowlist, by `holders`).
  processes: forbids(/child_process/, slashCode),
  execFileOnce: once(/\bexecFile\(/g),
  shellOnlyFalse: differs((v) => count(/\bshell:/g)(v) - count(/\bshell: false\b/g)(v), 0, slashCode),
  shells: forbids(/\b(exec|execSync|execFileSync|spawnSync|fork)\(|shell:\s*true|\bopenPath\b/, slashCode),
  opens: forbids(/\bopenExternal\b/, slashCode),
  spawns: forbids(/\bspawn\(/, slashCode),
  spawnOnce: once(/\bspawn\(/g),
  openOnce: once(/\bopenExternal\b/g),
  // Issue #1078: the names are reached only as a direct call or the declaration, never through an
  // alias (`const f = d.openPage`, `{ openPage }`, `{ openPage: f } = d`, `d["openPage"]`), nor through
  // the object that holds openPage (`const x = d`, `d?.openPage(`): each allowed file names openPage
  // exactly OPEN_PAGE_COUNT times (the declaration and the pinned calls) and its holder only before a `.`.
  // `shell` is checked in the two setup files, the only ones that import it from electron (`namesShell`).
  openPageCount: (path, text, views = withSource(slashCode, path)) => differs(count(/\bopenPage\b/g), OPEN_PAGE_COUNT[path] ?? 0, slashCode)(path, text, views),
  holderAliased: (path, text, views = withSource(slashCode, path)) => {
    const holder = HOLDER[path];
    return holder !== undefined && differs((v) => groups(new RegExp(`(\\b${holder}\\b(?!\\s*\\.|: \\w+Deps\\b))`, "g"))(v), [], slashCode)(path, text, views);
  },
  openPageAliased: differs(groups(/(\bopenPage\b(?!\s*\(|: \())/g), [], slashCode),
  openExternalAliased: differs(groups(/((?<!\bshell\.)\bopenExternal\b|\bopenExternal\b(?!\())/g), [], slashCode),
  shellAliased: differs((v) => groups(/(\bshell\b(?!\.openExternal\())/g)(v.replace(/^import .*$/gm, "")), [], slashCode),
  pairingPages: differs(groups(/\bd\.openPage\(([^)]*)\)/g), ["e.page", "state.page"], slashCode),
  openPageEffects: differs(groups(/do: "open_page", page: ([\w.]+)/g), ["answer.page"], slashCode),
  releasePages: differs(groups(/\bdeps\.openPage\(([^)]*)\)/g), ["address"], slashCode),
  addressCount: differs(count(/\baddress\b/g), 4, slashCode),
  releaseAddressCount: differs(count(/\breleasePageAddress\b/g), 2, slashCode),
  scriptJoins: forbids(/`|\$\{|\+|\.concat\(|\.replace\(|\.join\(/, slashCode),
  namesOsascript: forbids(/osascript"/, slashCode),
  tells: forbids(/tell application|-e"/, slashCode),
  buildsMac: forbids(/\bcreateMacMusic\b/, slashCode),
  importsMac: forbids(/macos-reader|select-music/, slashCode),
  exposed: differs(names, EXPOSED, slashCode),
  channels: differs(groups(/"([^"]+)"/g), CHANNELS, slashCode),
  roomExposed: differs(names, ROOM_EXPOSED, slashCode),
  roomArguments: differs((v) => names(v).filter((n) => new RegExp(`^ {2}${n}: \\((?!\\)|cb: )`, "m").test(v)), ["mixReport", "localReport"], slashCode),
  roomIpcCalls: differs((v) => count(/ipcRenderer\./g)(v) - names(v).length, 0, slashCode),
  readerSecrets: forbids(/token|oauth|client.?id|bearer|authoriz|https?:|fetch\(|node:net|node:http|node:dns|node:fs|process\.env/i, slashCode),
} satisfies Record<string, Check>;
