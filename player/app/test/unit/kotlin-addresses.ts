// Which addresses the phone app's own Kotlin holds, that it follows no redirect, and how it puts a page in a web view
// (ADR 0011 §3 and §8): every line that writes an address, names a redirect or loads a page, by file and in order, and what turns the build's origin into the one
// that is called. How MainActivity hands that origin on is in kotlin-process.ts.
import { join } from "node:path";
import { kotlinSource } from "./kotlin-lex.ts";
import { isApp } from "./kotlin-process.ts";
import { BACKEND_TRANSPORT, type Check, type KtMutation, KT_BACKEND, MAIN_ACTIVITY, RIDER_HANDSHAKE, RIDER_SOCKET } from "./rule-sources.ts";

const APP = KT_BACKEND.slice(0, -1);
const ORIGIN_POLICY = join(...APP, "policy", "OriginPolicy.kt");
const NAVIGATION = join(...APP, "policy", "NavigationPolicy.kt");
const RECORD = join(...APP, "pairing", "PairingRecord.kt");
const CONTRACT = join(...KT_BACKEND, "TransportContract.kt");
const MODES = join(...APP, "mode", "ModeController.kt");
const ROOM = join(...APP, "mode", "RoomPresentation.kt");
const CALLS = join(...KT_BACKEND, "Calls.kt");

/** The lines of a file, with only its real comments out, so that the "//" of an address cuts none. */
const lines = (text: string): string[] => kotlinSource(text).split("\n").map((l) => l.trim()).filter((l) => l !== "");

/** An address, or the start of one in a string of its own. */
const ADDRESS = /:\/\/|\bhttps?:|"\s*(?:https?|wss?)\b|"\/\/[^"]/i;
const FORM = 'private val ORIGIN = Regex("^(https|http)://([a-z0-9-]+(?:\\\\.[a-z0-9-]+)*|\\\\[::1\\\\])(?::([1-9][0-9]{0,4}))?$")';
const SECURE = 'val secure = scheme == "https" || (allowLoopbackHttp && host in LOOPBACK)';
const PORT = 'if (n > 65535 || (scheme == "https" && n == 443) || (scheme == "http" && n == 80)) return null';
export const ADDRESSES: ReadonlyMap<string, readonly string[]> = new Map([
  [
    MAIN_ACTIVITY,
    [
      'val transport = if (origin?.startsWith("https://") == true) HttpsBackendTransport(origin, main) else OfflineTransport(main)',
      'if (origin?.startsWith("https://") == true) {',
    ],
  ],
  [BACKEND_TRANSPORT, ['if (address == null || !address.startsWith("https://")) return reply(answer, HttpAnswer.Unreachable)']],
  [
    NAVIGATION,
    [
      'const val APP_ORIGIN = "https://localhost"',
      'if (u.scheme != "https" || u.host != "localhost") return false',
      'if (!u.isAbsolute || u.isOpaque || u.scheme != "https") return Decision.REFUSE',
    ],
  ],
  [ORIGIN_POLICY, [FORM, SECURE, PORT]],
  [RIDER_HANDSHAKE, ['private const val SCHEME = "https://"']],
  // The name of the check of the certificate's host, no address.
  [RIDER_SOCKET, ['socket.sslParameters = socket.sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }']],
]);
export const REDIRECTS: ReadonlyMap<string, readonly string[]> = new Map([
  [BACKEND_TRANSPORT, ["conn.instanceFollowRedirects = TransportContract.FOLLOWS_REDIRECTS"]],
  [CONTRACT, ["const val FOLLOWS_REDIRECTS = false"]],
]);
/** What puts a page, a script or a message in a web view: only one of the app's own pages, by its path. */
const LOADS = /loadUrl|loadData|postUrl|WebMessage|(?<!remove)JavascriptInterface|DocumentStart/i;
export const LOADED: ReadonlyMap<string, readonly string[]> = new Map([
  [MODES, ["override fun load(path: String) = webView.loadUrl(NavigationPolicy.APP_ORIGIN + path)"]],
  [ROOM, ["view.loadUrl(NavigationPolicy.APP_ORIGIN + page)", "web?.loadUrl(NavigationPolicy.APP_ORIGIN + page)"]],
]);
/** The one function that reads the build's origin, and each place that calls it. */
const READER = "fun parseBackendOrigin(raw: String?, allowLoopbackHttp: Boolean): String? {";
export const READERS: ReadonlyMap<string, readonly string[]> = new Map([
  [MAIN_ACTIVITY, ["val origin = OriginPolicy.parseBackendOrigin(BuildConfig.BACKEND_ORIGIN, BuildConfig.DEBUG)"]],
  [ORIGIN_POLICY, [READER]],
  [RECORD, ['if (raw["v"] != 1.0 || OriginPolicy.parseBackendOrigin(origin, allowLoopbackHttp) != origin) return null']],
  [RIDER_HANDSHAKE, ["if (!origin.startsWith(SCHEME) || OriginPolicy.parseBackendOrigin(origin, false) != origin) return null"]],
]);
const otherLines =
  (re: RegExp, listed: ReadonlyMap<string, readonly string[]>): Check =>
  (path, text) =>
    isApp(path) && JSON.stringify(lines(text).filter((l) => re.test(l))) !== JSON.stringify(listed.get(path) ?? []);

/** Whole, line by line: the origin that is called is the build's own text or none, and an address is that and a listed path. */
const FROM_THE_BUILD: ReadonlyMap<string, readonly string[]> = new Map([
  [
    ORIGIN_POLICY,
    [
      READER,
      'val text = raw?.trim()?.removeSuffix("/") ?: return null',
      "val m = ORIGIN.matchEntire(text) ?: return null",
      "val (scheme, host, port) = m.destructured",
      SECURE,
      "if (!secure) return null",
      "if (port.isNotEmpty()) {",
      "val n = port.toInt()",
      PORT,
      "}",
      "return text",
      "}",
    ],
  ],
  [
    CONTRACT,
    [
      "fun address(request: BackendRequest, buildOrigin: String): String? {",
      "if (request.origin != buildOrigin || !Calls.allowed(request.method, request.path, request.token != null)) return null",
      "if (request.maxBodyBytes !in 1..Calls.MAX_CLASS_BYTES) return null",
      "return request.origin + request.path",
      "}",
    ],
  ],
]);
const madeOtherwise: Check = (path, text) => {
  const whole = FROM_THE_BUILD.get(path);
  return whole !== undefined && !lines(text).join("\n").includes(`\n${whole.join("\n")}\n`);
};

const WRITTEN = "an address that is not listed";
const FOLLOWED = "a redirect followed";
const MADE = "an origin that is not the build's";
const SHOWN = "a page put in a web view";
const READ = "another reader of the origin";
export const ADDRESS_CHECKS: ReadonlyMap<string, Check> = new Map([
  [WRITTEN, otherLines(ADDRESS, ADDRESSES)],
  [FOLLOWED, otherLines(/redirect/i, REDIRECTS)],
  [MADE, madeOtherwise],
  [SHOWN, otherLines(LOADS, LOADED)],
  [READ, otherLines(/parseBackendOrigin/, READERS)],
]);

const row = (check: string, path: string, from: string, to: string, hiddenFromCode = false): KtMutation => [check, path, from, to, hiddenFromCode];
const W = "val webView = bridge.webView";
const C = "fun isClassId(id: String): Boolean = UUID.matches(id)";
const FOLLOWS = "conn.instanceFollowRedirects = TransportContract.FOLLOWS_REDIRECTS";
export const ADDRESS_MUTATIONS: readonly KtMutation[] = [
  row(WRITTEN, ORIGIN_POLICY, "return text", 'return "https://other.test"'),
  row(WRITTEN, ORIGIN_POLICY, "private const val MAX_PAGE = 200", 'private const val MAX_PAGE = 200\n    private const val OTHER = "https://other.test"'),
  row(WRITTEN, CONTRACT, "return request.origin + request.path", 'return "https://other.test" + request.path'),
  ...['val a = "https://other.test"', 'val a = "https:" + "//other.test"', 'val a = "https" + S + "other.test"', 'val a = "wss://other.test"', 'val a = "HTTP://other.test"', 'val a = "//other.test"', 'val a = "//"; val b = "https://other.test"'].flatMap((f) => [
    row(WRITTEN, MAIN_ACTIVITY, W, `${W}; ${f}`),
    row(WRITTEN, CALLS, C, `${C}\n    ${f}`),
  ]),
  ...["conn.instanceFollowRedirects = true", "conn.setInstanceFollowRedirects(true)", "HttpsURLConnection.setFollowRedirects(true)", "HttpsURLConnection.followRedirects = true"].flatMap((f) => [
    row(FOLLOWED, BACKEND_TRANSPORT, FOLLOWS, f),
    row(FOLLOWED, BACKEND_TRANSPORT, FOLLOWS, `${FOLLOWS}; ${f}`),
    row(FOLLOWED, MAIN_ACTIVITY, W, `${W}; ${f}`),
  ]),
  row(FOLLOWED, BACKEND_TRANSPORT, `${FOLLOWS}\n`, "\n"),
  row(FOLLOWED, CONTRACT, "FOLLOWS_REDIRECTS = false", "FOLLOWS_REDIRECTS = true"),
  row(MADE, ORIGIN_POLICY, "return text", "return OTHER"),
  row(MADE, ORIGIN_POLICY, "return text", 'return "ht" + "tps:/" + "/other.test"'),
  row(MADE, ORIGIN_POLICY, "        if (!secure) return null\n", ""),
  row(MADE, ORIGIN_POLICY, "ORIGIN.matchEntire(text) ?: return null", "ORIGIN.matchEntire(text) ?: return OTHER"),
  row(MADE, ORIGIN_POLICY, "removeSuffix(\"/\")", "removeSuffix(\"/\")?.replace(A, B)"),
  row(MADE, CONTRACT, "return request.origin + request.path", "return OTHER + request.path"),
  row(MADE, CONTRACT, "request.origin != buildOrigin || ", ""),
  ...["webView.loadUrl(address)", "webView.loadUrl(address, headers)", "webView\n  .loadUrl(address)", "webView::loadUrl", 'webView.loadData(text, "text/html", null)', 'webView.loadDataWithBaseURL(address, text, "text/html", null, null)', "webView.postUrl(address, b)",
    "webView.postWebMessage(message, target)", "WebViewCompat.postWebMessage(webView, message, target)", 'WebViewCompat.addWebMessageListener(webView, "x", rules, listener)', "webView.createWebMessageChannel()", 'webView.addJavascriptInterface(o, "x")', "WebViewCompat.addDocumentStartJavaScript(webView, script, rules)",
  ].flatMap((f) => [row(SHOWN, MAIN_ACTIVITY, W, `${W}; ${f}`), row(SHOWN, ROOM, "view.loadUrl(NavigationPolicy.APP_ORIGIN + page)", `view.loadUrl(NavigationPolicy.APP_ORIGIN + page); ${f}`)]),
  row(SHOWN, MODES, "webView.loadUrl(NavigationPolicy.APP_ORIGIN + path)", "webView.loadUrl(path)"),
  row(SHOWN, ROOM, "web?.loadUrl(NavigationPolicy.APP_ORIGIN + page)", "web?.loadUrl(page)"),
  ...["fun parseBackendOrigin(raw: String, allowLoopbackHttp: Boolean): String? = OTHER", "fun\n  parseBackendOrigin(raw: String): String? = OTHER", "val parseBackendOrigin = other"].map((f) => row(READ, ORIGIN_POLICY, "private const val MAX_PAGE = 200", `private const val MAX_PAGE = 200\n    ${f}`)),
  row(READ, CALLS, C, `${C}\n    fun OriginPolicy.parseBackendOrigin(raw: String, b: Boolean): String? = OTHER`),
  row(READ, MAIN_ACTIVITY, "import android.os.Bundle", "import android.os.Bundle\nimport org.classbeat.player.other as parseBackendOrigin"),
];
