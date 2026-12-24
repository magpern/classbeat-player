// What a package takes from its command line and its environment, pure (main/clean-start.ts applies it
// before anything else of the app runs). Everything the app, the framework and the system's own
// libraries need is listed here with the reason; nothing else is taken. An unpackaged build is a
// development run and is not touched.
//
// A switch that is not listed makes the package start again without it. So does a variable on Linux,
// whichever it is: there the framework starts the helpers that its page and graphics processes come from
// before the app's first line, with the environment that the app itself was started with, and taking a
// variable out of the app's process does not reach them. On macOS and Windows every other process is
// started later and gets what the app's own process has then, so a variable that is not listed is taken
// out there, and only one that the framework or the system's loader reads before the app's first line
// makes the package start again.
//
// It starts again once (STARTED_AGAIN); if something that is not listed is still there, it ends.

/** Marks the process that was started in place of the first one: it never starts another. */
export const STARTED_AGAIN = "--started-again";

/** The switches a package takes. */
const SWITCHES: readonly RegExp[] = [
  /^--started-again$/,
  // Where the app keeps its data: a second profile on one computer, and the check of a package, which
  // must not touch a person's own. The app's protections are the same in every folder.
  /^--user-data-dir=./s,
];

// The system's own variables, by system: what the framework's and the system's libraries need to find
// the person's folders, the screen, the language and the session. The helpers get these too, and no other.
const SYSTEM: Readonly<Record<string, readonly string[]>> = {
  linux: [
    // The person, their folders, and where the system's programs are (the browser that opens for pairing).
    "HOME", "USER", "LOGNAME", "SHELL", "PATH", "PWD", "TMPDIR",
    "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_CONFIG_DIRS", "XDG_DATA_HOME", "XDG_DATA_DIRS", "XDG_CACHE_HOME", "XDG_STATE_HOME",
    // The language and the time.
    "LANG", "LANGUAGE", "LC_ALL", "LC_CTYPE", "LC_COLLATE", "LC_MESSAGES", "LC_MONETARY", "LC_NUMERIC", "LC_TIME", "TZ",
    // The screen.
    "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "GDK_SCALE", "GDK_DPI_SCALE", "XCURSOR_THEME", "XCURSOR_SIZE",
    // Typing in languages that need an input method.
    "GTK_IM_MODULE", "QT_IM_MODULE", "XMODIFIERS",
    // The session: the keychain and the music app are on its bus, and the desktop tells which keychain it has.
    "DBUS_SESSION_BUS_ADDRESS", "DBUS_SYSTEM_BUS_ADDRESS", "XDG_CURRENT_DESKTOP", "ORIGINAL_XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE", "XDG_SESSION_DESKTOP",
    "XDG_SESSION_ID", "XDG_SESSION_CLASS", "XDG_SEAT", "XDG_VTNR", "DESKTOP_SESSION", "GNOME_DESKTOP_SESSION_ID", "KDE_FULL_SESSION", "KDE_SESSION_VERSION",
    // The window comes to the front when the app is started, and belongs to its icon. The framework sets the last one itself.
    "DESKTOP_STARTUP_ID", "XDG_ACTIVATION_TOKEN", "CHROME_DESKTOP",
    // The sound server.
    "PULSE_SERVER", "PIPEWIRE_REMOTE",
  ],
  darwin: [
    // The person, their folders, the language and the time.
    "HOME", "USER", "LOGNAME", "SHELL", "PATH", "PWD", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TZ",
    // What the system gives every app that it starts.
    "__CF_USER_TEXT_ENCODING", "__CFBundleIdentifier", "COMMAND_MODE", "SECURITYSESSIONID", "SSH_AUTH_SOCK", "XPC_FLAGS", "XPC_SERVICE_NAME", "MallocNanoZone",
  ],
  win32: [
    // The system's own folders and programs: its libraries and Windows PowerShell do not start without them.
    "SystemRoot", "windir", "SystemDrive", "ComSpec", "PATH", "PATHEXT", "ProgramData", "ALLUSERSPROFILE", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432",
    "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432", "PUBLIC", "OS", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
    // The person, their folders and their session.
    "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "USERNAME", "USERDOMAIN", "COMPUTERNAME", "LOGONSERVER", "SESSIONNAME",
  ],
};

/** What only the app itself takes; a helper gets none of it. */
const APP_ONLY: readonly string[] = [
  // The backend's address, in place of the build's own: a studio with a server of its own. HTTPS only in a
  // package (core/pairing/origin.ts).
  "PLAYER_BACKEND_ORIGIN",
  // A studio's proxy for the app's own calls. Certificates are checked through it as without it.
  "NODE_USE_ENV_PROXY", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy",
];

/** macOS and Windows: the families that the framework, its libraries or the system's loader read before the app's first line. */
const READ_FIRST = /^(?:ELECTRON|NODE|CHROM|GOOGLE|V8|UV_|OPENSSL|SSL|DYLD_)/i;

const lister = (platform: string, names: readonly string[]): ((name: string) => boolean) => {
  // Windows has one variable whatever the case of its name.
  const same = (n: string): string => (platform === "win32" ? n.toUpperCase() : n);
  const listed = new Set(names.map(same));
  return (name) => listed.has(same(name));
};
const system = (platform: string): readonly string[] => SYSTEM[platform] ?? SYSTEM.linux!;

/** Whether a package takes this variable. */
export const takesVariable = (platform: string, name: string): boolean => lister(platform, [...system(platform), ...APP_ONLY])(name);

/** Whether a package takes this argument. Only a switch can be listed: the app reads no other argument. */
export const takesArgument = (arg: string): boolean => SWITCHES.some((s) => s.test(arg));

/** Whether the framework may read this argument as a switch: whatever comes before the first visible character does not count. */
export const isSwitch = (platform: string, arg: string): boolean => (platform === "win32" ? /^[^\p{L}\p{N}\p{P}\p{S}]*[-/]/u : /^[^\p{L}\p{N}\p{P}\p{S}]*-/u).test(arg);

export type Environment = Readonly<Record<string, string | undefined>>;

/** The environment of a program that the app starts: the system's own variables and no other. */
export function helperEnvironment(platform: string, env: Environment): Record<string, string> {
  const listed = lister(platform, system(platform));
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && listed(e[0])));
}

export interface Started {
  readonly platform: string;
  /** The command line after the executable. */
  readonly args: readonly string[];
  /** The names of the variables in the environment, now. */
  readonly names: readonly string[];
  /** Linux: those that the process was started with, before the framework set some of its own. */
  readonly namesAtStart?: readonly string[];
  /** The framework is about to run without its sandbox, whatever asked for that. */
  readonly unsandboxed: boolean;
}

export interface CleanStart {
  /** The variables to take out of this process, before anything else. */
  readonly drop: readonly string[];
  /** Go on; or start again with `args` and end; or only end. */
  readonly then: "go" | "again" | "end";
  readonly args: readonly string[];
}

export function cleanStart(s: Started): CleanStart {
  const drop = s.names.filter((n) => !takesVariable(s.platform, n));
  const readBefore = s.platform === "linux" ? (s.namesAtStart ?? s.names).some((n) => !takesVariable("linux", n)) : drop.some((n) => READ_FIRST.test(n));
  const unlisted = s.args.some((a) => isSwitch(s.platform, a) && !takesArgument(a)) || readBefore || s.unsandboxed;
  if (!unlisted) return { drop, then: "go", args: [] };
  if (s.args.includes(STARTED_AGAIN)) return { drop, then: "end", args: [] };
  return { drop, then: "again", args: [...s.args.filter(takesArgument), STARTED_AGAIN] };
}
