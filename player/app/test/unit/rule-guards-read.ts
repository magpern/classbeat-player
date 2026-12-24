// What the guard of rules 9, 10 and 12 reads for the desktop and phone apps (rule-guards.test.ts). The names
// and the readers of TypeScript, markup, CSS and JSON are the web lane's (web/test/lib), imported, so there is
// one list. Added here: the native ways to speak or capture, which the shell's helpers and the phone's code
// could use and a web page cannot.
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, relative, sep } from "node:path";
import { build, type BuildOptions } from "esbuild";
import { CAPTURE_APIS, loadNamesIn, SPEECH_APIS } from "../../../../web/test/lib/rule-names.ts";
import { ktViews, MOBILE_SKIP, sourceOf } from "./rule-sources.ts";

// The web's readers import `typescript`. From web/ it would resolve to the web package's installed modules,
// which the desktop app's job does not install, so for those files alone it resolves from this package.
const WEB_LIB = new URL("../../../../web/test/lib/", import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier, specifier === "typescript" && context.parentURL?.startsWith(WEB_LIB) ? { ...context, parentURL: import.meta.url } : context),
});
type WebScan = { BINARY: RegExp; ruleFindings: (fileName: string, source: string) => string[] };
const { BINARY, ruleFindings } = (await import(new URL("../../../../web/test/lib/rule-scan.ts", import.meta.url).href)) as WebScan;

/** Native speech and capture, each with a line that must be caught. Only ever added to. */
export const NATIVE_NAMES: readonly (readonly [label: string, re: RegExp, sample: string])[] = [
  ["speech synthesizer", /SpeechSynthesi[sz]|SpeechUtterance/i, "new-object System.Speech.Synthesis.SpeechSynthesizer"],
  ["Windows speech", /System\.Speech|\bSpVoice\b|\bSAPI\b/i, "New-Object -ComObject SAPI.SpVoice"],
  ["Android speech", /\bTextToSpeech\b|UtteranceProgressListener/i, "import android.speech.tts.TextToSpeech"],
  ["a script that speaks", /includeStandardAdditions|\bsay\s+\\?["']|usr\/bin\/say\b|\b(?:spawn|execFile)\w*\(\s*["']say["']/, 'tell application "System Events" to say "go"'],
  ["a speaking program", /\bespeak(?:-ng)?\b|\bspd-say\b/, "spd-say go"],
  ["speech recognition", /SFSpeech|SpeechRecogni[sz]/i, "SFSpeechRecognizer()"],
  ["Apple capture", /AVCapture|AVAudioRecorder|UIImagePickerController|RPScreenRecorder|\bARSession\b/, "AVCaptureSession()"],
  ["Android capture", /android\.hardware\.(?:camera2|Camera)\b|androidx\.camera|\bCameraManager\b|\bAudioRecord\b|\bMediaProjection|(?:IMAGE|VIDEO)_CAPTURE\b/, "import android.hardware.camera2.CameraManager"],
  ["Windows capture", /Windows\.Media\.Capture|(?<![A-Za-z])MediaCapture(?![A-Za-z])/, "[Windows.Media.Capture.MediaCapture]::new()"],
  ["Electron capture", /\bdesktopCapturer\b/, 'import { desktopCapturer } from "electron";'],
  ["a capturing program", /\b(?:screencapture|imagesnap|arecord|parecord|pw-record)\b/, "arecord -d 1 x.wav"],
];

const API = new RegExp(`\\b(?:${[...SPEECH_APIS, ...CAPTURE_APIS].join("|")})\\b`, "g");
const NATIVE_CODE = /\.(kt|kts|java|swift)$/;

/** The file without its comments, in each way it is read. */
function views(path: string, text: string): string[] {
  if (NATIVE_CODE.test(path)) return ktViews(text);
  return [sourceOf(/\.(svg|plist)$/.test(path) ? "x.xml" : path)(text)];
}

/** What one file holds that rules 9, 10 and 12 forbid; empty when it holds nothing. */
export function findingsIn(path: string, text: string): string[] {
  const code = views(path, text);
  // Speech and capture, also inside a string that holds a script for a page or a helper.
  const apis = code.flatMap((v) => [...v.matchAll(API)].map((m) => `${m[0]} (rule 10 or 12)`));
  const natives = NATIVE_NAMES.filter(([, re]) => code.some((v) => re.test(v))).map(([label]) => `${label} (rule 10 or 12)`);
  // Kotlin and Swift have no syntax reader here; the rest goes to the web's readers by its kind.
  const read = NATIVE_CODE.test(path)
    ? code.flatMap((v) => loadNamesIn(v).map((name) => `"${name}" (rule 9, a load name)`))
    : ruleFindings(/\.(xml|plist)$/.test(path) ? `${path}.svg` : /(^|\/)\.(npmrc|gitattributes)$/.test(path) ? `${path}.txt` : path, text);
  return [...new Set([...read, ...apis, ...natives])];
}

/** Not shipped and not run by the apps: installed and built files, and the tests with their planted examples. */
const APP_SKIP = new Set(["node_modules", "dist", "screenshots", "test", "package-lock.json"]);
/** The phone app's own code: its pages' sources and build, and the two native apps without their tests. */
export const MOBILE_ROOTS = ["src", "build.mjs", "build-config.mjs", "android/app/src/main", "ios/App/App"];

/** The files under `root`, as paths from it with forward slashes; `skip` says which paths are left out. */
export function filesUnder(root: string, skip: (path: string) => boolean): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = join(dir, e.name);
      const path = relative(root, full).split(sep).join("/");
      if (skip(path)) return [];
      return e.isDirectory() ? walk(full) : [path];
    });
  return walk(root).sort();
}

export const appFiles = (appDir: string): string[] => filesUnder(appDir, (path) => APP_SKIP.has(path));

export function mobileOwnFiles(mobileDir: string): string[] {
  const skip = (path: string): boolean => MOBILE_SKIP.has(path.split("/").join(sep));
  return MOBILE_ROOTS.flatMap((root) => (/\.mjs$/.test(root) ? [root] : filesUnder(join(mobileDir, root), (p) => skip(`${root}/${p}`)).map((p) => `${root}/${p}`)));
}

/** Every finding in these files, each with its path. Reading nothing is itself a finding. */
export function fileFindings(root: string, files: readonly string[]): string[] {
  const read = files.filter((path) => !BINARY.test(path));
  if (read.length === 0) return [`nothing was read in ${root}`];
  return read.flatMap((path) => findingsIn(path, readFileSync(join(root, path), "utf8")).map((what) => `${path}: ${what}`));
}

/** The scripts and styles these builds make, in memory, as they are shipped. */
export async function bundles(cwd: string, builds: readonly BuildOptions[]): Promise<{ path: string; text: string }[]> {
  // By its real path: from a folder reached through a link (macOS's temporary folder) the outputs' paths would not
  // start at it, and an exception names a bundle by its path.
  const dir = realpathSync(cwd);
  const results = await Promise.all(builds.map((b) => build({ ...b, absWorkingDir: dir, write: false, logLevel: "silent" })));
  return results
    .flatMap((r) => r.outputFiles!)
    .filter((f) => /\.(c?js|css)$/.test(f.path))
    .map((f) => ({ path: relative(dir, f.path).split(sep).join("/"), text: f.text }));
}

/**
 * What a bundle may hold although the reading would report it, each only in its own file and with its reason.
 * A shader variable of three.js, the strength of a surface's shine: never shown to anyone.
 */
export const BUNDLE_EXCEPTIONS: ReadonlyMap<string, RegExp> = new Map([["dist/room-scene.js", /\bspecularIntensityFactor\b/g]]);

export function bundleFindings(outputs: readonly { path: string; text: string }[]): string[] {
  if (outputs.length === 0) return ["no bundle was built"];
  return outputs.flatMap(({ path, text }) => {
    const exception = BUNDLE_EXCEPTIONS.get(path);
    return findingsIn(path, exception ? text.replace(exception, "") : text).map((what) => `${path}: ${what}`);
  });
}
