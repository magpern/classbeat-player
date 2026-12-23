// The iOS rider session (issue #898) held to the live contract: the frame types it passes to the
// page are the ones routing.json delivers to a rider, the examples its XCTests replay are the
// schema's own, and its sources keep the rider token in memory only, naming no storage and no log.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bans, iosText, swiftFiles } from "./ios-sources.ts";
import { swiftSource } from "./swift-lex.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const V1 = join(HERE, "..", "..", "..", "schema", "live", "v1");

type Route = { type: string; schema: string; to: string[] };
const routes = (JSON.parse(readFileSync(join(V1, "routing.json"), "utf8")) as { messages: Route[] }).messages;

const RIDER_SOURCES = [
  "ios/App/App/RiderBridge.swift",
  "ios/App/App/RiderSocket.swift",
  "ios/App/App/Policy/LiveRiderTransport.swift",
  "ios/App/App/Policy/RiderSession.swift",
  "ios/App/App/Policy/RiderTransport.swift",
  "ios/App/App/Policy/RiderWire.swift",
];

test("the Swift rider types are exactly the messages routing.json delivers to a rider", () => {
  const m = /static let riderTypes: Set<String> = \[([^\]]*)\]/.exec(iosText("ios/App/App/Policy/RiderWire.swift"));
  assert.ok(m, "RiderWire.riderTypes is written as one literal");
  const swift = [...m[1]!.matchAll(/"([a-z_]+)"/g)].map((x) => x[1]!).sort();
  const routed = [...new Set(routes.filter((r) => r.to.includes("rider")).map((r) => r.type))].sort();
  assert.deepEqual(swift, routed);
});

test("the examples the XCTests replay are every routed message's valid examples, as the schema has them", () => {
  const ROW = /^ {8}\("([^"]+)", (true|false), #"(.*)"#\),$/;
  const rows = iosText("ios/App/AppTests/RiderExamples.swift")
    .split("\n")
    .filter((l) => l.startsWith('        ("'))
    .map((l) => {
      const m = ROW.exec(l);
      assert.ok(m, `not a row: ${l.slice(0, 60)}`);
      return { name: m[1]!, toRider: m[2] === "true", value: JSON.parse(m[3]!) as unknown };
    });
  const expected = routes.flatMap((r) => {
    const dir = r.schema.replace(/\.schema\.json$/, "");
    return readdirSync(join(V1, "examples", dir, "valid"))
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => ({
        name: `${dir}/${f}`,
        toRider: r.to.includes("rider"),
        value: JSON.parse(readFileSync(join(V1, "examples", dir, "valid", f), "utf8")) as unknown,
      }));
  });
  assert.ok(expected.some((e) => e.toRider) && expected.some((e) => !e.toRider));
  assert.deepEqual(rows, expected);
});

/** Every line of the app that puts a frame out, by file: `hello`, handed on by the link to its connection. */
const PUT_OUT: Readonly<Record<string, readonly string[]>> = {
  "ios/App/App/Policy/LiveRiderTransport.swift": ["if isUp && events != nil { pipe.transmit(text) }"],
  "ios/App/App/Policy/RiderSession.swift": ["link?.transmit(hello)"],
  "ios/App/App/RiderSocket.swift": ["task?.send(.string(text)) { _ in }"],
};
const putsOut = (text: string): string[] => swiftSource(text).split("\n").map((l) => l.trim()).filter((l) => /(?<!func )\btransmit\b|\bsend\b/.test(l));

test("a rider's only message is hello, as routing.json has it, and one line of the app starts it", () => {
  const all = JSON.parse(readFileSync(join(V1, "routing.json"), "utf8")) as { messages: { type: string; from: string[] }[] };
  assert.deepEqual(all.messages.filter((m) => m.from.includes("rider")).map((m) => m.type), ["hello"]);
  const app = swiftFiles.filter((f) => f.path.startsWith(join("ios", "App", "App", sep)));
  assert.deepEqual(Object.fromEntries(app.map((f) => [f.path.split(sep).join("/"), putsOut(f.text)] as const).filter(([, l]) => l.length > 0)), PUT_OUT);
  // It can fail: a second message, or a line that hands the call on.
  for (const line of ["link?.transmit(other)", "let f = link.transmit", "task.send(.data(d)) { _ in }"]) assert.deepEqual(putsOut(`func f() {\n${line}\n}`), [line]);
});

test("the join and the live address are the contract's, and the join sends exactly its body", () => {
  const calls = swiftSource(iosText("ios/App/App/Policy/Calls.swift"));
  const http = (JSON.parse(readFileSync(join(V1, "routing.json"), "utf8")) as { http: { route: string; credential: string; body: string | null }[] }).http;
  const join_ = http.find((h) => h.route === "POST /api/live/join");
  assert.equal(join_?.credential, "none");
  const body = JSON.parse(readFileSync(join(V1, join_!.body!), "utf8")) as { required: string[] };
  const m = /BackendRequest\(origin, \.post, "\/api\/live\/join", body: \[([^\]]*)\]\)/.exec(calls);
  assert.ok(m, "the join is written as one call, with no token");
  assert.deepEqual([...m[1]!.matchAll(/"(\w+)":/g)].map((x) => x[1]), body.required);
  assert.deepEqual([...new Set([...calls.matchAll(/\/api\/live\/\w+/g)].map((x) => x[0]))].sort(), ["/api/live/join", "/api/live/ws"]);
});

const STORES_OR_LOGS = /\b(Keychain\w*|SecItem\w*|kSec\w*|UserDefaults|FileManager|NSKeyedArchiver|print|debugPrint|dump|NSLog|os_log|Logger|OSLog)\b/;

test("the rider sources hold the token in memory only: no storage, file or log API", () => {
  const check = bans(STORES_OR_LOGS);
  for (const path of RIDER_SOURCES) {
    assert.ok(swiftFiles.some((f) => f.path === path), `${path} exists`);
    assert.equal(check(path, iosText(path)), false, path);
  }
  // The check can fail: each banned name, planted in code, is a hit; in a comment it is not.
  for (const name of ["SecItemAdd", "UserDefaults", "FileManager", "print", "NSLog", "os_log", "Logger"]) {
    assert.equal(check("ios/App/App/Planted.swift", `func f() { ${name}(token) }\n`), true, name);
  }
  assert.equal(check("ios/App/App/Planted.swift", "// never print the token\nlet a = 1\n"), false);
});
