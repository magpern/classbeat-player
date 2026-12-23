// Rule guards for the phone's one WebSocket (rider/RiderSocket.kt; owner, 2026-11-26, ADR 0011 §8,
// #1171): where it connects and how, who builds it, what a rider sends, and that nothing around the
// rider token stores or logs. The network check itself is in rules.test.ts and kotlin-network.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { test } from "node:test";
import { REPO } from "./fixtures.ts";
import { kotlinSource } from "./kotlin-lex.ts";
import { type Check, type KtMutation, KT_BACKEND, KT_RIDER, ktFile, ktViews, MAIN_ACTIVITY, mobileKt, mutationGaps, RIDER_HANDSHAKE, RIDER_SOCKET } from "./rule-sources.ts";

const LIVE = join(...KT_RIDER, "LiveRiderTransport.kt");
const SESSION = join(...KT_RIDER, "RiderSession.kt");
const FRAMES = join(...KT_RIDER, "RiderFrames.kt");
const CALLS = join(...KT_BACKEND, "Calls.kt");
const SOCKET_TEST = join("android", "app", "src", "test", "kotlin", "org", "classbeat", "player", "rider", "RiderSocketTest.kt");

/** The lines of a file, comments out, that match. */
const lines = (text: string, re: RegExp): string[] => kotlinSource(text).split("\n").map((l) => l.trim()).filter((l) => re.test(l));

/** Every line of the socket's file that touches the connection, its address, its bytes or its TLS, in order. */
const TOUCHES = /socket|\bline\b|\bgone\b|\battempt\b|\baddress(?:es)?\b|\blookup\b|\blimit\b|\blate\b|\btls\b|secured|sslParameters|buildOrigin|opening|\b(?:in|out)put\b|RiderFrames\.write/i;
const CONNECTION = [
  "import java.net.InetSocketAddress",
  "import java.net.Socket",
  "import javax.net.ssl.SSLSocket",
  "import javax.net.ssl.SSLSocketFactory",
  "class RiderSocket internal constructor(",
  "private val buildOrigin: String,",
  "private val tls: SSLSocketFactory?,",
  "private val lookup: (String) -> Array<InetAddress> = InetAddress::getAllByName,",
  "constructor(buildOrigin: String, post: (Runnable) -> Unit) : this(buildOrigin, post, null)",
  "@Volatile private var line: Socket? = null",
  "private var gone = false",
  "@Volatile private var secured: SSLSocket? = null",
  "val opening = RiderHandshake.of(buildOrigin, random(RiderHandshake.KEY_BYTES))",
  "if (started || opening == null) return false",
  "worker.execute { run(opening) }",
  "synchronized(this) { gone = true }",
  "shut(line, secured)",
  "private fun shut(vararg which: Socket?) {",
  "for (socket in which) {",
  "socket?.close()",
  "private fun run(opening: RiderHandshake) {",
  "val limit = timer.schedule(::cut, openWithinMs.toLong(), TimeUnit.MILLISECONDS)",
  "connect(opening, until)?.let { talk(it, opening, limit) } ?: 0",
  "limit.cancel(false)",
  "private fun connect(opening: RiderHandshake, until: Long): SSLSocket? {",
  "val addresses = lookup(opening.host)",
  "for ((i, address) in addresses.withIndex()) {",
  "val attempt = Socket()",
  "if (gone) return null",
  "line = attempt",
  "val late = timer.schedule(Runnable { shut(attempt) }, (until - System.nanoTime()) / (addresses.size - i), TimeUnit.NANOSECONDS)",
  "return secure(attempt, InetSocketAddress(address, opening.port), opening)",
  "shut(attempt, secured)",
  "late.cancel(false)",
  "private fun secure(attempt: Socket, address: InetSocketAddress, opening: RiderHandshake): SSLSocket {",
  "attempt.tcpNoDelay = true",
  "attempt.connect(address)",
  "val factory = tls ?: SSLSocketFactory.getDefault() as SSLSocketFactory",
  "val socket = factory.createSocket(attempt, opening.host, opening.port, true) as SSLSocket",
  "secured = socket",
  'socket.sslParameters = socket.sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }',
  "socket.startHandshake()",
  "return socket",
  "private fun talk(socket: SSLSocket, opening: RiderHandshake, limit: ScheduledFuture<*>): Int {",
  "val input = socket.inputStream",
  "val output = socket.outputStream",
  "output.write(opening.request())",
  "output.flush()",
  "count = input.read(chunk)",
  "used = if (count < 0) -1 else opening.answer(chunk, count)",
  "if (used < 0 || !limit.cancel(false)) return 0",
  "worker.execute { write(socket) }",
  "return follow(socket, chunk.copyOfRange(used, count))",
  "private fun follow(socket: SSLSocket, first: ByteArray): Int {",
  "val input = socket.inputStream",
  "count = input.read(chunk)",
  "private fun write(socket: SSLSocket) {",
  "val output = socket.outputStream",
  "output.write(RiderFrames.write(next.opcode, next.payload, random(4)))",
  "output.flush()",
];
const connectsOtherwise: Check = (path, text) => path === RIDER_SOCKET && JSON.stringify(lines(text, TOUCHES)) !== JSON.stringify(CONNECTION);

/** The request's address, host and origin come from the build's origin, and the origin is HTTPS. */
const REQUEST = [
  '"GET ${Calls.LIVE_PATH} HTTP/1.1",',
  '"Host: ${origin.removePrefix(SCHEME)}",',
  '"Upgrade: $PROTOCOL",',
  '"Connection: Upgrade",',
  '"$KEY: $key",',
  '"$VERSION: 13",',
  '"Origin: $origin",',
];
const GATE = "if (!origin.startsWith(SCHEME) || OriginPolicy.parseBackendOrigin(origin, false) != origin) return null";
const WORDS = [
  'const val PROTOCOL = "websocket"', 'const val KEY = "Sec-WebSocket-Key"', 'const val VERSION = "Sec-WebSocket-Version"', 'const val ACCEPT = "Sec-WebSocket-Accept"',
  'val REFUSED = listOf("Sec-WebSocket-Extensions", "Sec-WebSocket-Protocol")', 'private const val SCHEME = "https://"', GATE,
];
// The file itself, comments and all: the lexer moves a string's templates in front of its text.
const plain = (text: string): string[] => text.split("\n").map((l) => l.trim());
const asksOtherwise: Check = (path, text) => {
  if (path !== RIDER_HANDSHAKE) return false;
  const all = plain(text);
  const at = all.findIndex((l) => l.endsWith("= listOf("));
  const end = all.indexOf(').joinToString("") { it + END }.plus(END).toByteArray(Charsets.US_ASCII)');
  return JSON.stringify(all.slice(at + 1, end)) !== JSON.stringify(REQUEST) || !WORDS.every((w) => all.includes(w));
};

const MADE = "live = LiveRiderTransport(origin, transport, { ms, run -> handler.postDelayed(run, ms.toLong()) }) { RiderSocket(origin, main) }";
const NAMED = /\bRiderSocket\b/;
/** Only MainActivity makes one, for the build's HTTPS origin, on one line; only its own test makes others. */
const madeOtherwise: Check = (path, text) => {
  if (path === RIDER_SOCKET || path === SOCKET_TEST) return false;
  const found = lines(text, NAMED);
  if (path !== MAIN_ACTIVITY) return found.length > 0 || ktViews(text).some((v) => NAMED.test(v));
  const all = lines(text, /./);
  const at = all.indexOf(MADE);
  return JSON.stringify(found) !== JSON.stringify(["import org.classbeat.player.rider.RiderSocket", MADE]) || all[at - 1] !== 'if (origin?.startsWith("https://") == true) {';
};

/** Every line of the app that puts something out on the live link: `hello`, and what the protocol itself asks for. */
const PUTS_OUT = /\btransmit\b|\bsend\b|\boffer\b|\bOutgoing\b|\boutbox\b/;
const OUT: ReadonlyMap<string, readonly string[]> = new Map([
  [SESSION, ["opened?.send(hello(t))"]],
  [LIVE, ["calls.send(Calls.liveJoin(origin, session, nickname), answer)", "fun transmit(text: String)", "override fun send(text: String) {", "if (isUp && listener != null) pipe.transmit(text)"]],
  [join(...KT_RIDER, "RiderTransport.kt"), ["fun send(text: String)", "override fun send(text: String) = Unit"]],
  [
    RIDER_SOCKET,
    [
      "private val outbox = LinkedBlockingQueue<Outgoing>()",
      "private class Outgoing(val opcode: Int, val payload: ByteArray)",
      "override fun transmit(text: String) = send(Outgoing(RiderFrames.TEXT, text.toByteArray(Charsets.UTF_8)))",
      "if (open) outbox.add(closing(RiderFrames.NORMAL))",
      "private fun send(frame: Outgoing) {",
      "if (!offer(frame)) timer.execute(::cut)",
      "private fun offer(frame: Outgoing) = outbox.size < OUTBOX && outbox.add(frame)",
      "outbox.add(LAST)",
      "outbox.add(closing(if (code == RiderFrames.NO_CODE) RiderFrames.NORMAL else code))",
      "is Inbound.Ping -> offer(Outgoing(RiderFrames.PONG, what.payload))",
      "val next = outbox.take()",
      "val LAST = Outgoing(RiderFrames.CLOSE, ByteArray(0))",
      "fun closing(code: Int) = Outgoing(RiderFrames.CLOSE, RiderFrames.closePayload(code))",
    ],
  ],
]);
const isRider = (path: string): boolean => path.startsWith(join(...KT_RIDER) + sep) || path.endsWith(`${sep}main${sep}kotlin${sep}org${sep}classbeat${sep}player${sep}mode${sep}RiderBridge.kt`);
const sendsOtherwise: Check = (path, text) => isRider(path) && JSON.stringify(lines(text, PUTS_OUT)) !== JSON.stringify(OUT.get(path) ?? []);

const KEEPS = /\bLog\b|\bprintln?\b|printStackTrace|Logger|\bandroid\b|SharedPreferences|java\.io|java\.nio|\bFile\b|toString\(\)\s*=|\bStrictMode\b/;
const keepsOrLogs: Check = (path, text, views = ktViews) => isRider(path) && views(text).some((v) => KEEPS.test(v));
/** What each file of rider mode uses besides Kotlin itself and the app's own classes, in full. */
const BRIDGE = join(...KT_BACKEND.slice(0, -1), "mode", "RiderBridge.kt");
const USES: ReadonlyMap<string, readonly string[]> = new Map([
  [BRIDGE, ["androidx.activity.OnBackPressedCallback", "com.getcapacitor.JSObject", "com.getcapacitor.PluginCall"]],
  [RIDER_HANDSHAKE, ["java.security.MessageDigest", "java.util.Base64"]],
  [
    RIDER_SOCKET,
    [
      "java.net.InetAddress", "java.net.InetSocketAddress", "java.net.Socket", "java.security.SecureRandom", "java.util.concurrent.LinkedBlockingQueue", "java.util.concurrent.ScheduledFuture",
      "java.util.concurrent.ScheduledThreadPoolExecutor", "java.util.concurrent.Semaphore", "java.util.concurrent.SynchronousQueue", "java.util.concurrent.ThreadFactory",
      "java.util.concurrent.ThreadPoolExecutor", "java.util.concurrent.TimeUnit", "javax.net.ssl.SSLSocket", "javax.net.ssl.SSLSocketFactory",
    ],
  ],
]);
const OWN = /^import org\.classbeat\.player\.(?:backend|policy|rider)\.\w+$/;
const QUALIFIED = /\b(?:javax?|androidx?|kotlinx?|dalvik|com|org)\s*\.\s*\w/;
const usesOtherwise: Check = (path, text, views = ktViews) =>
  isRider(path) &&
  views(text).some((v) => {
    const all = v.replaceAll("`", "").split("\n").map((l) => l.trim());
    const imports = all.filter((l) => /^import\b/.test(l) && !OWN.test(l));
    const rest = all.filter((l) => !/^(?:import|package)\b/.test(l)).join("\n");
    return JSON.stringify(imports) !== JSON.stringify((USES.get(path) ?? []).map((n) => `import ${n}`)) || QUALIFIED.test(rest);
  });
/** The token is in the session alone: the link and the socket carry a text they know nothing of. */
const namesToken: Check = (path, text, views = ktViews) => isRider(path) && path !== SESSION && views(text).some((v) => /token/i.test(v));

const CHECKS: ReadonlyMap<string, Check> = new Map([
  ["the connection", connectsOtherwise],
  ["the request", asksOtherwise],
  ["who makes it", madeOtherwise],
  ["what goes out", sendsOtherwise],
  ["what is kept or logged", keepsOrLogs],
  ["what it uses", usesOtherwise],
  ["the token elsewhere", namesToken],
]);
const S = "secured = socket";
const ALG = 'socket.sslParameters = socket.sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }';
const row = (check: string, path: string, from: string, to: string): KtMutation => [check, path, from, to, false];
const MUTATIONS: readonly KtMutation[] = [
  row("the connection", RIDER_SOCKET, ALG, "socket.sslParameters = socket.sslParameters"),
  row("the connection", RIDER_SOCKET, `        ${ALG}\n        socket.startHandshake()`, `        socket.startHandshake()\n        ${ALG}`),
  row("the connection", RIDER_SOCKET, "lookup(opening.host)", 'lookup("other.test")'),
  row("the connection", RIDER_SOCKET, "= InetAddress::getAllByName", "= { arrayOf(InetAddress.getLoopbackAddress()) }"),
  row("the connection", RIDER_SOCKET, "InetSocketAddress(address, opening.port)", "InetSocketAddress(address, 1)"),
  row("the connection", RIDER_SOCKET, "if (gone) return null", ""),
  row("the connection", RIDER_SOCKET, "(attempt, opening.host,", '(attempt, "other.test",'),
  row("the connection", RIDER_SOCKET, S, `${S}; attempt.getOutputStream().write(1)`),
  row("the connection", RIDER_SOCKET, "return follow(socket, ", "if (used == 1) return talk(socket, opening, limit)\n        return follow(socket, "),
  row("the request", RIDER_HANDSHAKE, '"Origin: $origin",', '"Origin: $origin", "Cookie: a",'),
  row("the request", RIDER_HANDSHAKE, "Calls.LIVE_PATH}", "Calls.LIVE_PATH}?a=1"),
  row("the request", RIDER_HANDSHAKE, "parseBackendOrigin(origin, false)", "parseBackendOrigin(origin, true)"),
  row("the request", RIDER_HANDSHAKE, 'SCHEME = "https://"', 'SCHEME = "http"'),
  row("who makes it", MAIN_ACTIVITY, "RiderSocket(origin, main)", 'RiderSocket("https://other.test", main)'),
  row("who makes it", MAIN_ACTIVITY, "val handler = Handler", "val again = ::RiderSocket\n        val handler = Handler"),
  row("who makes it", LIVE, "private var away = false", "private var away = false\n    val f = ::RiderSocket"),
  row("what goes out", SESSION, "opened?.send(hello(t))", 'opened?.send(hello(t))\n                opened?.send("{}")'),
  row("what goes out", LIVE, "isUp = true", 'isUp = true\n        pipe.transmit("x")'),
  row("what goes out", RIDER_SOCKET, S, `${S}\n        offer(Outgoing(RiderFrames.BINARY, ByteArray(1)))`),
  row("what is kept or logged", RIDER_SOCKET, S, `${S}; println(next)`),
  row("what is kept or logged", LIVE, "heard++", 'heard++; android.util.Log.d("x", text)'),
  row("what is kept or logged", SESSION, "token = t", 'token = t; java.io.File("x").writeText(t)'),
  row("what is kept or logged", BRIDGE, "joinedChanged()", 'joinedChanged(); android.util.Log.d("x", "y")'),
  row("what is kept or logged", BRIDGE, "joinedChanged()", 'joinedChanged(); java.io.File("x").writeText("y")'),
  row("what it uses", SESSION, "token = t", "token = t; java.nio.file.Files.write(p, t.toByteArray())"),
  row("what it uses", SESSION, "import org.classbeat.player.backend.Json\n", "import org.classbeat.player.backend.Json\nimport android.content.Context\n"),
  row("what it uses", LIVE, "heard++", "heard++; org.classbeat.player.classes.FileClassCache(d)"),
  row("what it uses", BRIDGE, "import androidx.activity.OnBackPressedCallback", "import androidx.activity.OnBackPressedCallback\nimport androidx.core.app.NotificationCompat"),
  row("what it uses", RIDER_SOCKET, "import java.security.SecureRandom", "import java.security.SecureRandom\nimport java.util.*"),
  row("the token elsewhere", LIVE, "heard++", "heard++; val token = text"),
];

test("the rider's socket is pinned: its connection, its request, its one maker, and what goes out", () => {
  for (const path of [RIDER_SOCKET, RIDER_HANDSHAKE, LIVE, SESSION, FRAMES, MAIN_ACTIVITY, SOCKET_TEST]) assert.ok(ktFile(path), path);
  for (const [what, check] of CHECKS) assert.deepEqual(mobileKt.filter((s) => check(s.path, s.text)).map((s) => s.path), [], what);
});

test("each pin fails when what it holds is changed", () => {
  assert.deepEqual(mutationGaps(MUTATIONS, CHECKS), []);
  assert.deepEqual([...new Set(MUTATIONS.map(([c]) => c))].sort(), [...CHECKS.keys()].sort());
});

test("a rider's join and one message are the live contract's, on its two paths", () => {
  const V1 = join(REPO, "schema", "live", "v1");
  const routing = JSON.parse(readFileSync(join(V1, "routing.json"), "utf8")) as { messages: { type: string; from: string[] }[]; http: { route: string; credential: string; body: string }[] };
  assert.deepEqual(routing.messages.filter((m) => m.from.includes("rider")).map((m) => m.type), ["hello"]);
  const http = routing.http.find((h) => h.route === "POST /api/live/join")!;
  assert.equal(http.credential, "none");
  const body = JSON.parse(readFileSync(join(V1, http.body), "utf8")) as { required: string[] };
  const calls = kotlinSource(ktFile(CALLS).text);
  const m = /BackendRequest\(origin, Method\.POST, "\/api\/live\/join", mapOf\(([^)]*)\)\)/.exec(calls);
  assert.ok(m, "the join is one call, with no token");
  assert.deepEqual([...m[1]!.matchAll(/"(\w+)" to/g)].map((x) => x[1]), body.required);
  const live = mobileKt.filter((s) => s.path.startsWith(join("android", "app", "src", "main"))).flatMap((s) => [...kotlinSource(s.text).matchAll(/\/api\/live[\w/]*/g)].map((x) => `${s.path}: ${x[0]}`));
  assert.deepEqual([...new Set(live)].sort(), [`${CALLS}: /api/live/join`, `${CALLS}: /api/live/ws`]);
});
