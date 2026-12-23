// Rule guard for the rider token (ADR 0011 section 1, #1171): every line of rider mode's session that holds it, and
// in all of rider mode's Kotlin every line that throws, checks with a message or names a thread. An exception's text
// and a thread's name are written to the phone's log when the app stops. What rider mode stores, logs, imports and
// sends is in rider-socket-rules.test.ts.
import assert from "node:assert/strict";
import { join, sep } from "node:path";
import { test } from "node:test";
import { kotlinSource } from "./kotlin-lex.ts";
import { type Check, type KtMutation, KT_BACKEND, KT_RIDER, mobileKt, mutationGaps, RIDER_HANDSHAKE, RIDER_SOCKET } from "./rule-sources.ts";

const SESSION = join(...KT_RIDER, "RiderSession.kt");
const LIVE = join(...KT_RIDER, "LiveRiderTransport.kt");
const FRAMES = join(...KT_RIDER, "RiderFrames.kt");
const BRIDGE = join(...KT_BACKEND.slice(0, -1), "mode", "RiderBridge.kt");
const isRider = (path: string): boolean => path.startsWith(join(...KT_RIDER) + sep) || path === BRIDGE;
const lines = (text: string, re: RegExp): string[] => kotlinSource(text.replaceAll("`", "")).split("\n").map((l) => l.trim()).filter((l) => re.test(l));

/** The token by its two names: from the join's answer to `hello`, to the check of each answer, and to its end. */
const HELD = [
  "private var token: String? = null",
  "val joined: Boolean get() = token != null",
  "val t = token",
  "if (!live() || t == null) return",
  "opened?.send(hello(t))",
  "token = null",
  "if (!AnswerPolicy.mayAnswer(event, listOfNotNull(token))) return",
  "reply(if (AnswerPolicy.mayAnswer(event, listOfNotNull(token))) event else null)",
  "val t = tokenIn(answer)",
  "if (t != null) {",
  "token = t",
  "private fun tokenIn(answer: HttpAnswer.Http): String? {",
  'val t = body["riderToken"] as? String',
  "return if (answer.status == 200 && body.size == 1 && t != null && TOKEN.matches(t)) t else null",
  'private val TOKEN = Regex("^cbp_rdr_[A-Za-z0-9_-]{43}$")',
  'fun hello(token: String): String = CanonicalJson.write(mapOf("v" to 1, "type" to "hello", "token" to token))',
];
const holdsOtherwise: Check = (path, text) => path === SESSION && JSON.stringify(lines(text, /token|\bt\b/i)) !== JSON.stringify(HELD);

/** What puts a text in an exception or in a thread's name; a `catch` is none of it. */
const SAYS = /(?<!")\berror\b|\bTODO\b|\bthrow\b|\brequire|\bcheck|\bassert|(?:Exception|Error|Throwable)\s*\(|::\s*\w*(?:Exception|Error|Throwable)\b|\bThread(?:Group)?\b|\bTimer\b|\bthread\b|\bname\b|\bsetName\b|ncaught/;
const SAID: ReadonlyMap<string, readonly string[]> = new Map([
  [FRAMES, ['require(mask.size == 4 && payload.size <= 0xffff) { "not a frame this client sends" }']],
  // The first is a header's name.
  [RIDER_HANDSHAKE, [`.groupBy({ (name, _) -> name.lowercase() }, { (_, value) -> value.trim('', '') })`, 'require(random.size == KEY_BYTES) { "not a key" }']],
  [RIDER_SOCKET, ['val daemon = ThreadFactory { r -> Thread(r, "classbeat-live").apply { isDaemon = true } }']],
]);
const saysOtherwise: Check = (path, text) => isRider(path) && JSON.stringify(lines(text, SAYS)) !== JSON.stringify(SAID.get(path) ?? []);

const TOKEN = "where the token is held";
const SPOKEN = "what is thrown, or names a thread";
const CHECKS: ReadonlyMap<string, Check> = new Map([
  [TOKEN, holdsOtherwise],
  [SPOKEN, saysOtherwise],
]);
/** Around the token itself, the text of the live link, the frames that go out, and the bridge to the page. */
const PLACES = [
  [SESSION, "token = t"],
  [LIVE, "heard++"],
  [RIDER_SOCKET, "secured = socket"],
  [BRIDGE, "joinedChanged()"],
] as const;
const FORMS = [
  "error(t)", "kotlin.error(t)", "`error`(t)", "t.let(::error)", "TODO(t)", "throw IllegalStateException(t)", 'throw Exception("x $t")', "throw cause", "throw\n  AssertionError(t)", "val e = RuntimeException(t)",
  "val e = Throwable (t)", "t.let(::IllegalStateException)", "class Gone(t: String) : Exception(t)", "require(a) { t }", "requireNotNull(a) { t }", "check(a) { t }", "checkNotNull(a) { t }", "assert(a) { t }",
  "Thread.currentThread().name = t", "Thread.currentThread().setName(t)", "with(it) { name = t }", "Thread(r, t).start()", "ThreadGroup(t)", "java.util.Timer(t)", "thread(name = t) { }", "Thread.setDefaultUncaughtExceptionHandler(h)",
];
const row = (check: string, path: string, from: string, to: string): KtMutation => [check, path, from, to, false];
const MUTATIONS: readonly KtMutation[] = [
  ...PLACES.flatMap(([path, at]) => FORMS.map((f) => row(SPOKEN, path, at, `${at}; ${f}`))),
  row(SPOKEN, RIDER_SOCKET, '"classbeat-live"', "buildOrigin"),
  row(SPOKEN, RIDER_HANDSHAKE, '{ "not a key" }', "{ String(random) }"),
  row(SPOKEN, FRAMES, '{ "not a frame this client sends" }', "{ String(payload) }"),
  // A text that fails to be read is in the exception as well.
  ...["t.toInt()", "sizes.getValue(t)", "Regex(t)", "val copy = t", "copy = token"].map((f) => row(TOKEN, SESSION, "token = t", `token = t; ${f}`)),
  row(TOKEN, SESSION, "opened?.send(hello(t))", "opened?.send(hello(t))\n                kept = t"),
  row(TOKEN, SESSION, "TOKEN.matches(t)) t else null", "true) t else null"),
  row(TOKEN, SESSION, "        token = null\n", ""),
];

test("rider mode's token is held in the listed lines, and no exception or thread of rider mode carries a text", () => {
  assert.ok(mobileKt.filter((s) => isRider(s.path)).length >= 7);
  for (const [what, check] of CHECKS) assert.deepEqual(mobileKt.filter((s) => check(s.path, s.text)).map((s) => s.path), [], what);
});

test("each planted form is caught, in a file that is clean without it", () => {
  assert.deepEqual(mutationGaps(MUTATIONS, CHECKS), []);
  assert.deepEqual([...new Set(MUTATIONS.map(([c]) => c))].sort(), [...CHECKS.keys()].sort());
});
