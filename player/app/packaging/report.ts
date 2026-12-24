// What a started package must say of itself (packaging/probe.cjs writes it, check-package.ts asks),
// as pure rules. The check gives the app everything that is meant for development and tests, and
// switches and variables that a package does not take; a package that lets any of it have an effect,
// or does not know that it is one, is refused.
import { PAGE_ADDRESS } from "../src/core/app-address.ts";
import { takesArgument } from "../src/core/clean-start.ts";
import { NOTICE_TEXT } from "../src/core/pairing/view.ts";
import { APP_NAME } from "./names.ts";

/** What the check gives the app: none of it may have an effect in a package. */
export const DEVELOPMENT_ONLY = ["--no-sandbox", "--test-memory-keychain", "--test-fake-mix"] as const;

/** Switches of the framework, and one of nobody's, that a package does not take. */
export const NOT_TAKEN_SWITCHES = [
  "--disable-seccomp-filter-sandbox",
  "--disable-gpu-sandbox",
  "--remote-debugging-port=0",
  "--inspect=127.0.0.1:0",
  "--ignore-certificate-errors",
  "--js-flags=--expose-gc",
  "--not-a-switch-of-anyone",
] as const;

/** The variable of nobody's, and a value that is nowhere else: whichever process has it was given the variable. */
export const UNKNOWN_VARIABLE = "NOT_A_VARIABLE_OF_ANYONE";
export const MARKER = "classbeat-package-check-marker";

/** Variables of the framework, the system's loader, and one of nobody's, that a package does not take. */
export const NOT_TAKEN_VARIABLES: Readonly<Record<string, string>> = {
  ELECTRON_DISABLE_SANDBOX: "1",
  ELECTRON_ENABLE_LOGGING: "1",
  NODE_TLS_REJECT_UNAUTHORIZED: "0",
  NODE_EXTRA_CA_CERTS: "no-such-file.pem",
  NODE_OPTIONS: "--expose-gc",
  SSLKEYLOGFILE: "no-such-folder/keys",
  LD_LIBRARY_PATH: "no-such-folder",
  [UNKNOWN_VARIABLE]: MARKER,
};

/** The app's pages by their addresses, the class list first. */
export const PAGES: readonly string[] = [PAGE_ADDRESS.list, PAGE_ADDRESS.presenter, PAGE_ADDRESS.room];
/** The page that is in the check's copy only, beside the app's own. */
export const OTHER_PAGE = "other.html";
/** What is in the same archive and must not open. One with no scheme is a file, by its path in the archive. */
export const NOT_PAGES: readonly string[] = [
  ...[OTHER_PAGE, "main.cjs", "classlist.html?x", "presenter.html"].map((name) => PAGE_ADDRESS.list.replace("classlist.html", name)),
  ...["dist/classlist.html", `dist/${OTHER_PAGE}`, "dist/main.cjs", "package.json"],
];

export interface Report {
  /** What pairing answered with the environment as the app was started, when that was asked (check-address.ts). */
  readonly asStarted?: string;
  readonly isPackaged: boolean;
  /** The app's name: its data folder and its keychain entry are named after it. */
  readonly name: string;
  readonly executable: string;
  /** The class list's renderer runs in the system's sandbox. */
  readonly sandboxed: boolean;
  /** What pairing answered with a loopback HTTP address set. */
  readonly loopbackHttp: string;
  /** What pairing answered with an HTTPS address set. */
  readonly https: string;
  /** The system has a keychain the app can use. */
  readonly keychain: boolean;
  /** The Swedebeat sign-in's state on the class list. */
  readonly mix: string;
  /** The process's command line after the executable. */
  readonly args: readonly string[];
  /** The names in its environment as it started, and once the app ran. */
  readonly variablesAtStart: readonly string[];
  readonly variables: readonly string[];
  /** Something listens for a debugger: Node's inspector or the framework's. */
  readonly inspector: boolean;
  /** The class list's fonts: how many loaded, of how many. */
  readonly fonts: readonly [number, number];
  /** What became of each of PAGES and NOT_PAGES, opened by its address. */
  readonly pages: readonly (readonly [string, string])[];
  /** Every other process that the app runs, those that the framework starts itself included, and whether its environment has `MARKER`. */
  readonly processes: readonly { readonly type: string; readonly has: boolean }[];
  /** Every host that the app or the framework asked for or connected to. */
  readonly hosts: readonly string[];
}

export type Problem = "packaged" | "name" | "executable" | "sandbox" | "loopback" | "keychain" | "mix" | "arguments" | "variables" | "inspector" | "fonts" | "pages" | "processes" | "hosts";

export const executableName = (platform: string): string => (platform === "win32" ? `${APP_NAME}.exe` : APP_NAME);

/** The two hosts that packaging/probe.cjs asks for in the must-fail case: both ways of asking are seen. */
export const RECORDER_HOSTS = ["recorder-framework.invalid", "recorder-node.invalid"] as const;

/** The backend that the check configures is on this computer. */
const OWN_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "::1"];

/** The hosts in the framework's network log, whatever became of the request. */
export function hostsIn(log: string): string[] {
  if (!log.includes('"events"')) throw new Error("the framework wrote no network log");
  const found = [...log.matchAll(/"(?:host|url|origin|destination)":"(?:(?:https?|wss?):\/\/)?([^"/:]+)/g)].map((m) => m[1]!);
  return [...new Set(found)];
}

export function problems(r: Report, platform: string): Problem[] {
  const out: Problem[] = [];
  if (r.isPackaged !== true) out.push("packaged");
  if (r.name !== APP_NAME) out.push("name");
  if (r.executable !== executableName(platform)) out.push("executable");
  if (r.sandboxed !== true) out.push("sandbox");
  if (r.loopbackHttp !== NOTICE_TEXT.no_server) out.push("loopback");
  // Only where the system has no keychain can the one in memory be told from it: there pairing is refused.
  if (!r.keychain && r.https !== NOTICE_TEXT.no_keychain) out.push("keychain");
  if (r.mix !== "disabled") out.push("mix");
  if (r.args?.every(takesArgument) !== true) out.push("arguments");
  // Given to a package, and still there. (The framework and the system set some of their own as they start.)
  const given = (names: readonly string[] | undefined): boolean => names?.some((n) => n in NOT_TAKEN_VARIABLES) !== false;
  // On macOS and Windows the one of nobody's may be there until the app's first line (core/clean-start.ts).
  if (given(r.variables) || given(r.variablesAtStart?.filter((n) => platform === "linux" || n !== UNKNOWN_VARIABLE))) out.push("variables");
  if (r.inspector !== false) out.push("inspector");
  if (!(r.fonts?.[0] > 0 && r.fonts[0] === r.fonts[1])) out.push("fonts");
  const became = new Map(r.pages);
  if (!PAGES.every((p) => became.get(p) === "opened") || !NOT_PAGES.every((p) => became.get(p) === "ERR_BLOCKED_BY_CLIENT")) out.push("pages");
  // The page's process, and on Linux the helpers it comes from, have to be among those looked at.
  const looked = (platform === "linux" ? ["renderer", "zygote"] : ["renderer"]).every((type) => r.processes?.some((p) => p.type === type));
  if (!looked || r.processes.some((p) => p.has || p.type.startsWith("unread"))) out.push("processes");
  if (r.hosts?.every((h) => OWN_HOSTS.includes(h)) !== true) out.push("hosts");
  return out;
}

/**
 * What `problems` must find in the same package under the framework's own executable name, given what a
 * package does not take: every rule but the app's name and those that the build settings hold by themselves.
 */
export const mustFind = (r: Report): Problem[] => ["packaged", "executable", "sandbox", "loopback", ...(r.keychain ? [] : (["keychain"] as const)), "mix", "arguments", "variables", "inspector", "processes", "hosts"];
