// What the phone app's own Kotlin may not touch of the process it runs in (ADR 0011 §8, #1171): it
// writes no output, runs no script in the page, and leaves the process-wide defaults alone. Two checks on every app source,
// with two exact exceptions, beside the checks by package in kotlin-network.ts.
import { join } from "node:path";
import { type Check, type KtMutation, KT_BACKEND, KT_RIDER, ktViews, MAIN_ACTIVITY, RIDER_SOCKET } from "./rule-sources.ts";

const ANDROID = join("android", "app", "src");
/** Every source that goes into the app, in any build of it: all but the tests. */
export const isApp = (path: string): boolean => path.startsWith(ANDROID) && !path.startsWith(join(ANDROID, "test"));

/** Of `System` only the clock, so that every other member, import or alias of it is refused. */
const OUTPUT: readonly RegExp[] = [
  /\bSystem\b(?!\.nanoTime\(\))/,
  /\bprint(?:ln|f)?\b/,
  /printStackTrace|dumpStack|PrintStream|PrintWriter|FileDescriptor/,
  /Log(?![a-z])|\blog\b/,
  /logg(?:er|ing)|logcat|timber|slf4j|napier|kermit|crashlytics/i,
  /StrictMode|\bTrace\b|\bDebug\b/,
  // The page's console is written to the log too, so no script of native code runs there.
  /\bconsole\b|evaluateJavascript|\beval\b|\btrigger\w*Event\b|javascript:/i,
  // The system's own files: a process's open outputs and the devices, as a path or as a part of one.
  /(?<![\w.-])(?:proc|dev|sys)(?![\w-])/,
];
const DEFAULTS: readonly RegExp[] = [
  /\b(?:set|clear)Propert(?:y|ies)\b/,
  /proxy/i,
  /\b(?:insert|add|remove)Provider(?:At)?\b|ProviderInstaller/,
  /\bsetDefault\w*|\.\s*default\w*\s*=(?!=)/,
  /StreamHandlerFactory|ContentHandlerFactory|bindProcessToNetwork|setProcessDefaultNetwork/,
];

const LOCKDOWN = join(...KT_BACKEND.slice(0, -1), "BridgeLockdown.kt");
const DISK = join(...KT_BACKEND.slice(0, -1), "classes", "Disk.kt");
const FLUSH = "android.os.ParcelFileDescriptor.open(folder, android.os.ParcelFileDescriptor.MODE_READ_ONLY).use { it.fileDescriptor.sync() }";
/**
 * Text a file may hold, whole: the lockdown takes Capacitor's cookie manager off the process again, and the
 * class cache opens a folder to be read and flushes it (#1215).
 */
export const ALLOWED: ReadonlyMap<string, string> = new Map([
  [LOCKDOWN, "if (CookieHandler.getDefault() is CapacitorCookieManager) CookieHandler.setDefault(null)"],
  [DISK, FLUSH],
]);

const names =
  (words: readonly RegExp[]): Check =>
  (path, text, views = ktViews) =>
    isApp(path) &&
    views(text).some((v) => {
      const allowed = ALLOWED.get(path);
      const plain = v.replaceAll("`", "");
      const rest = allowed ? plain.replace(allowed, " ") : plain;
      return words.some((re) => re.test(rest));
    });

export const WRITES = "output";
export const PROCESS = "a default of the whole process";
export const JAVA = "a source these checks do not read";
export const PROCESS_CHECKS: ReadonlyMap<string, Check> = new Map([
  [WRITES, names(OUTPUT)],
  [PROCESS, names(DEFAULTS)],
  // Java allows other spellings of a name; the app has none.
  [JAVA, (path) => isApp(path) && !path.endsWith(".kt")],
]);

const LIVE = join(...KT_RIDER, "LiveRiderTransport.kt");
const SESSION = join(...KT_RIDER, "RiderSession.kt");
const BRIDGE = join(...KT_BACKEND.slice(0, -1), "mode", "RiderBridge.kt");
/** Where each form is planted: around the live link, and where the app is put together. */
const PLACES: readonly (readonly [string, string])[] = [
  [LIVE, "heard++"],
  [RIDER_SOCKET, "secured = socket"],
  [SESSION, "token = t"],
  [BRIDGE, "joinedChanged()"],
  [MAIN_ACTIVITY, "val webView = bridge.webView"],
];
export const WRITE_FORMS = [
  "print(text)", "println(text)", "kotlin.io.println(text)", "System.out.print(text)", "System.out.println(text)", "System.out.write(b)", "System.out.printf(text)",
  "System.out.append(text)", "System.err.append(text)", "System.err.write(b)", "System . out\n  .write(b)", "System/* */.err.append(text)", "`System`.out.write(b)",
  "val o = System::out", "with(System.out) { append(text) }", "val s = java.lang.System.err", "System.console().writer()", "System.getLogger(text)", 'System.setProperty("x", text)',
  "FileOutputStream(FileDescriptor.out).write(b)", "PrintStream(o)", "Throwable(text).printStackTrace()", "Thread.dumpStack()", 'android.util.Log.d("x", text)', 'Log.i("x", text)',
  'val l = Log::d', 'android.util.EventLog.writeEvent(1, text)', "LogPrinter(3, text)", "Timber.d(text)", "Logger.debug(text)", "java.util.logging.Logger.getGlobal()", "logger.info(text)",
  "Looper.getMainLooper().setMessageLogging(p)", "android.os.Trace.beginSection(text)", 'webView.evaluateJavascript("console.log(1)", null)',
  'webView.evaluateJavascript("console.info(1)", null)', "webView.evaluateJavascript(script, null)", 'webView.loadUrl("javascript:" + script)', "bridge.eval(script, null)", "bridge.triggerWindowJSEvent(script)", 'val s = "console.warn(1)"',
  'java.io.FileOutputStream("/proc/self/fd/1").write(b)', 'java.io.File("/proc/self/fd", n).writeText(text)', 'java.io.File("/proc", n).writeText(text)', 'java.io.File(root, "proc/self/fd/2").writeText(text)',
  'java.io.File("/sys/kernel/debug", n).writeText(text)', 'java.io.File(root, "proc").resolve(n)', 'java.io.FileWriter("/dev/stdout").write(text)', 'java.io.File("/dev/kmsg").appendText(text)', 'java.nio.file.Paths.get("/", "dev", n)',
];
export const DEFAULT_FORMS = [
  'System.setProperty("https.proxyHost", h)', "System.setProperties(p)", "System.getProperties().setProperty(a, b)", 'java.security.Security.setProperty("x", "y")',
  "java.security.Security.insertProviderAt(p, 1)", "Security.addProvider(p)", 'Security.removeProvider("x")', "ProviderInstaller.installIfNeeded(this)",
  "ProxySelector.setDefault(s)", "Authenticator.setDefault(a)", "CookieHandler.setDefault(c)", "SSLContext.setDefault(c)", "SSLContext.default = c", "HttpsURLConnection.setDefaultHostnameVerifier(v)",
  "HttpsURLConnection.defaultSSLSocketFactory = f", "androidx.webkit.ProxyController.getInstance()", "URL.setURLStreamHandlerFactory(f)", "manager.bindProcessToNetwork(n)",
];
const planted = (check: string, forms: readonly string[]): KtMutation[] =>
  PLACES.flatMap(([path, anchor]) => [
    ...forms.map((f): KtMutation => [check, path, anchor, `${anchor}; ${f}`, false]),
    [check, path, anchor, `${anchor}; val s = "//"; ${forms[0]}`, true] as const,
  ]);
export const PROCESS_MUTATIONS: readonly KtMutation[] = [
  ...planted(WRITES, WRITE_FORMS),
  ...planted(PROCESS, DEFAULT_FORMS),
  // Two slashes are one in a path, and hide the rest of the line from the view that takes them for a comment.
  [WRITES, MAIN_ACTIVITY, "val webView = bridge.webView", 'val webView = bridge.webView; val f = java.io.File("//proc/self/fd/1")', true],
  // The names under another name, at the import.
  ...["java.lang.System", "java.lang.System as S", "java.lang.System.out", "android.util.Log", "android.util.Log as L", "kotlin.io.print as p"].map(
    (n): KtMutation => [WRITES, MAIN_ACTIVITY, "import android.os.Bundle", `import ${n}\nimport android.os.Bundle`, false],
  ),
  // Each exception is its one line, once, in its file.
  [WRITES, DISK, FLUSH, FLUSH.replace("MODE_READ_ONLY", "MODE_READ_WRITE"), false],
  [WRITES, DISK, FLUSH, `${FLUSH}; ${FLUSH}`, false],
  [WRITES, DISK, FLUSH, `${FLUSH}; FileOutputStream(FileDescriptor.out).write(b)`, false],
  [WRITES, MAIN_ACTIVITY, "val webView = bridge.webView", `val webView = bridge.webView; ${FLUSH}`, false],
  [PROCESS, LOCKDOWN, "CookieHandler.setDefault(null)", "CookieHandler.setDefault(mine)", false],
  [PROCESS, LOCKDOWN, "CookieHandler.setDefault(null)", "CookieHandler.setDefault(null); CookieHandler.setDefault(null)", false],
];

/** Every line of MainActivity that names the backend's origin or the build's settings, in order: from the build to the two transports. */
const ORIGIN = [
  "import org.classbeat.player.policy.OriginPolicy",
  "val locked = BridgeLockdown.apply(bridge, BuildConfig.DEBUG, controller)",
  "val origin = OriginPolicy.parseBackendOrigin(BuildConfig.BACKEND_ORIGIN, BuildConfig.DEBUG)",
  'val transport = if (origin?.startsWith("https://") == true) HttpsBackendTransport(origin, main) else OfflineTransport(main)',
  "val pairing = PairingService(origin, BuildConfig.DEBUG, BuildConfig.VERSION_NAME, transport, KeystoreSecretStore(this), ports)",
  'if (origin?.startsWith("https://") == true) {',
  "live = LiveRiderTransport(origin, transport, { ms, run -> handler.postDelayed(run, ms.toLong()) }) { RiderSocket(origin, main) }",
];
const NAMES_ORIGIN = /origin|BuildConfig|http/i;
const FROM_THE_BUILD = /BACKEND_ORIGIN|\b(?:object|class|interface|typealias)\s+BuildConfig\b/;
export const ORIGINS = "where the origin comes from";
/** The address the two transports get is the build's, and only MainActivity reads it there. */
export const originOtherwise: Check = (path, text, views = ktViews) => {
  if (!isApp(path)) return false;
  if (path !== MAIN_ACTIVITY) return views(text).some((v) => FROM_THE_BUILD.test(v.replaceAll("`", "")));
  // The code with only its real comments out: the other view cuts a line at the "//" of an address.
  const lines = ktViews(text)[1]!.split("\n").map((l) => l.trim()).filter((l) => NAMES_ORIGIN.test(l));
  const expected = ["import org.classbeat.player.backend.HttpsBackendTransport", ...ORIGIN];
  return JSON.stringify(lines) !== JSON.stringify(expected);
};
const O = "BuildConfig.BACKEND_ORIGIN, BuildConfig.DEBUG)";
export const ORIGIN_MUTATIONS: readonly KtMutation[] = [
  [ORIGINS, MAIN_ACTIVITY, O, '"https://other.test", BuildConfig.DEBUG)', false],
  [ORIGINS, MAIN_ACTIVITY, `OriginPolicy.parseBackendOrigin(${O}`, '"https://other.test"', false],
  [ORIGINS, MAIN_ACTIVITY, O, `${O} ?: "https://other.test"`, false],
  [ORIGINS, MAIN_ACTIVITY, "val handler = Handler", 'val origin = "https://other.test"\n        val handler = Handler', false],
  [ORIGINS, MAIN_ACTIVITY, "HttpsBackendTransport(origin, main)", 'HttpsBackendTransport("https://other.test", main)', false],
  [ORIGINS, MAIN_ACTIVITY, "{ RiderSocket(origin, main) }", '{ RiderSocket("https://other.test", main) }', false],
  [ORIGINS, MAIN_ACTIVITY, "import android.os.Bundle", "import android.os.Bundle\nimport org.classbeat.player.policy.BuildConfig", false],
  [ORIGINS, LIVE, "private var away = false", "private var away = false\n    val o = BuildConfig.BACKEND_ORIGIN", false],
  [ORIGINS, LIVE, "private var away = false", "private var away = false\n    object BuildConfig", false],
];
