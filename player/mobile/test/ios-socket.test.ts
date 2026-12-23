// The rule guards for the rider's socket (issue #1144, ADR 0016 sections 4 and 8): the second and last
// Swift file on the network. It keeps the owner's limits, it is made in one place, and what it may name
// is refused in every other file. Each check is shown to fail on a planted example.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { mutationGaps, type Check, type Mutation } from "../../app/test/unit/rule-sources.ts";
import { NAME_CHECKS } from "./ios-names.ts";
import { reachesElsewhere } from "./ios-reach.ts";
import { anotherSocketBody, anotherSocketShape, SOCKET_BODIES, SOCKET_SHAPE, socketMadeElsewhere } from "./ios-socket-shape.ts";
import { iosText, iosViews, swiftFiles } from "./ios-sources.ts";
import { ALLOWED_TYPES, BACKEND_TRANSPORT, followsRedirects, logs, loosensTrust, networkOutside, RIDER_SOCKET, SHELL, SOCKET_TYPES, socketOutside } from "./ios-transport-rules.ts";
import { bodyOf } from "./ios-transport-shape.ts";

const at = (path: string): string => join(...path.split("/"));
const SOCKET = at(RIDER_SOCKET);
const NAV = [at("ios/App/App/LockedNavigation.swift"), "    private let inner: WebViewDelegationHandler\n"] as const;
const LINK = [at("ios/App/App/Policy/LiveRiderTransport.swift"), "    private var isUp = false\n"] as const;
const CALLS = [at(BACKEND_TRANSPORT), "    private let cap: Int\n"] as const;
const FAKES = [at("ios/App/AppTests/LiveRiderTransportTests.swift"), "@testable import App\n"] as const;
// The desktop's rule guards read this file too, so the word they ban is put together here.
const W = "Web" + "Socket";
const TASK = `URLSession${W}Task`;
const NAMED = NAME_CHECKS.find(([name]) => name === "a name off the list")![1];

const CHECKS = new Map<string, Check>([
  ["the network in another file", networkOutside],
  ["the socket's task in another file", socketOutside],
  ["a network name off the list", NAMED],
  ["another declaration", anotherSocketShape],
  ["another body", anotherSocketBody],
  ["made elsewhere", socketMadeElsewhere],
  ["a loosened certificate check", loosensTrust],
  ["a followed redirect elsewhere", followsRedirects],
  ["logging", logs],
  ["an address off its list", reachesElsewhere],
]);

test("the iOS sources hold every check of the socket", () => {
  const hits = swiftFiles.flatMap((f) => [...CHECKS].filter(([, hit]) => hit(f.path, f.text)).map(([name]) => `${f.path}: ${name}`));
  assert.deepEqual(hits, []);
});

test("the network exception is two files, each with five type names of its own", () => {
  assert.equal(RIDER_SOCKET, "ios/App/App/RiderSocket.swift");
  assert.deepEqual([...SOCKET_TYPES], ["URLSession", "URLSessionConfiguration", "URLSessionTask", `URLSession${W}Delegate`, TASK]);
  for (const view of iosViews(SOCKET)(iosText(SOCKET))) for (const type of SOCKET_TYPES) assert.match(view, new RegExp(`\\b${type}\\b`), type);
  // The same text anywhere else is a hit: another folder, the tests, the other file of the exception.
  for (const path of ["ios/App/App/Policy/RiderSocket.swift", "ios/App/AppTests/RiderSocket.swift", BACKEND_TRANSPORT, "ios/App/App/RiderBridge.swift", "RiderSocket.swift"]) {
    assert.ok(networkOutside(at(path), iosText(SOCKET)), path);
    assert.ok(socketOutside(at(path), iosText(SOCKET)), path);
    for (const type of SOCKET_TYPES.filter((t) => path !== BACKEND_TRANSPORT || !(ALLOWED_TYPES as readonly string[]).includes(t))) {
      assert.ok(networkOutside(at(path), `let t: ${type}? = nil`), `${path} ${type}`);
      assert.ok(NAMED(at(path), `let t: ${type}? = nil\n`), `${path} ${type}`);
    }
  }
});

test("every function of the socket has its body pinned", () => {
  assert.equal(SOCKET_SHAPE.filter((l) => /\{\}$/.test(l)).length, Object.keys(SOCKET_BODIES).length);
  for (const [head, body] of Object.entries(SOCKET_BODIES)) {
    assert.ok(body.length > 0, head);
    assert.deepEqual(bodyOf(iosText(SOCKET), head), body, head);
  }
});

const after = (check: string, [path, anchor]: readonly [string, string], line: string, hidden = false): Mutation => [check, path, anchor, `${anchor}${line}\n`, hidden];
const swap = (check: string, from: string, to: string): Mutation => [check, SOCKET, from, to, false];
const inShell = (from: string, to: string): Mutation => ["made elsewhere", at(SHELL), from, to, false];
const RESUME = [SOCKET, "        task.resume()\n"] as const;

const MUTATIONS: Mutation[] = [
  // Its types and calls in another file, the tests' own fakes and the backend's transport among them.
  ...[NAV, LINK, CALLS, FAKES].flatMap((place): Mutation[] => [
    after("the network in another file", place, `    let t: ${TASK}? = nil`),
    after("the socket's task in another file", place, `    let t: ${TASK}? = nil`),
    after("a network name off the list", place, `    let t: ${TASK}? = nil`),
    after("a network name off the list", place, `    let t: URLSession${W}Delegate? = nil`),
  ]),
  after("the socket's task in another file", NAV, `    let s = "//"; let t: ${TASK}? = nil`, true),
  // A type the exception does not name, in the file itself.
  ...["URLSessionDataTask", "URLSessionStreamTask", "URLSessionDownloadTask", "URLSessionDataDelegate", "NSURLSession"].flatMap((type): Mutation[] => [
    after("the network in another file", RESUME, `        let t: ${type}? = nil`),
    after("a network name off the list", RESUME, `        let t: ${type}? = nil`),
  ]),
  // Another declaration, or one that other files could use.
  after("another declaration", [SOCKET, "import Foundation\n"], "let net = URLSession(configuration: .ephemeral)"),
  after("another declaration", [SOCKET, "import Foundation\n"], "import WebKit"),
  after("another declaration", [SOCKET, "    private let buildOrigin: String\n"], "    static let shared = 1"),
  swap("another declaration", "    private var session: URLSession?", "    var session: URLSession?"),
  swap("another declaration", "    private var task:", "    var task:"),
  swap("another declaration", "    private func handshake()", "    func handshake()"),
  swap("another declaration", "_ events: RiderPipeEvents) -> Bool {", "_ events: RiderPipeEvents, origin: String) -> Bool {"),
  // Another place to go, another session, another kind of message, or a limit gone.
  swap("another body", "Calls.liveAddress(buildOrigin)", "Calls.liveAddress(other)"),
  swap("another body", "guard OriginPolicy.parseBackendOrigin(buildOrigin, allowLoopbackHttp: allowLoopbackHttp) == buildOrigin,\n              let", "guard let"),
  swap("another body", 'forHTTPHeaderField: "Origin")', 'forHTTPHeaderField: "Authorization")'),
  ...["//", "///"].map((c) => swap("another body", 'forHTTPHeaderField: "Origin")', `forHTTPHeaderField: "Referer") ${c} out.setValue(buildOrigin, forHTTPHeaderField: "Origin")`)),
  swap("another body", '        out.setValue(buildOrigin, forHTTPHeaderField: "Origin")\n', '        // out.setValue(buildOrigin, forHTTPHeaderField: "Origin")\n        out.setValue(buildOrigin, forHTTPHeaderField: "Referer")\n'),
  swap("another body", "URLSessionConfiguration.ephemeral", "URLSessionConfiguration.default"),
  swap("another body", "configuration.urlCache = nil", "configuration.urlCache = .shared"),
  swap("another body", "        configuration.httpCookieStorage = nil\n", ""),
  swap("another body", "        out.httpShouldHandleCookies = false\n", ""),
  swap("another body", "        task.maximumMessageSize = RiderWire.maxFrameChars\n", ""),
  swap("another body", "RiderWire.maxFrameChars", "Int.max"),
  swap("another body", "delegate: self,", "delegate: nil,"),
  swap("another body", "send(.string(text))", "send(.string(other))"),
  swap("another body", "        completionHandler(nil)\n", "        completionHandler(again)\n"),
  swap("another body", "        completionHandler(nil)\n", ""),
  swap("another body", "session.invalidateAndCancel()", "session.finishTasksAndInvalidate()"),
  after("another body", RESUME, "        session.dataTask(with: opening).resume()"),
  // Made by another file, with another origin, or twice.
  after("made elsewhere", NAV, "    let s = RiderSocket(buildOrigin: other, allowLoopbackHttp: false)"),
  after("made elsewhere", NAV, "    let make = RiderSocket.self"),
  after("made elsewhere", NAV, "    let t = LiveRiderTransport(origin: other, calls: c, later: l) { p }"),
  after("made elsewhere", NAV, '    let s = "//"; let make = RiderSocket.self', true),
  inShell("RiderSocket(buildOrigin: origin,", "RiderSocket(buildOrigin: other,"),
  inShell("allowLoopbackHttp: debug) }\n", "allowLoopbackHttp: true) }\n"),
  inShell("LiveRiderTransport(origin: origin,", "LiveRiderTransport(origin: other,"),
  inShell("riderTransport(origin: origin, debug: BuildFlavor.isDebug, calls: calls))", "riderTransport(origin: other, debug: BuildFlavor.isDebug, calls: calls))"),
  inShell("riderTransport(origin: origin, debug: BuildFlavor.isDebug, calls: calls))", "riderTransport(origin: origin, debug: true, calls: calls))"),
  inShell("guard let origin = origin else { return OfflineRiderTransport {", "guard let origin = origin ?? other else { return OfflineRiderTransport {"),
  // What holds for every file holds here: the certificate, the log, the list of addresses.
  after("a loosened certificate check", RESUME, "        func planted(_ c: URLAuthenticationChallenge) {}"),
  after("a loosened certificate check", RESUME, "        configuration.tlsMinimumSupportedProtocolVersion = .TLSv10"),
  after("a followed redirect elsewhere", LINK, "    func willPerformHTTPRedirection() {}"),
  after("logging", RESUME, "        print(opening)"),
  after("logging", LINK, "    func planted(_ text: String) { print(text) }"),
  swap("an address off its list", "URL(string: address)", "URL(string: other)"),
];

test("each check of the socket fails on a planted example", () => {
  assert.deepEqual([...new Set(MUTATIONS.map(([check]) => check))].sort(), [...CHECKS.keys()].sort());
  assert.deepEqual(mutationGaps(MUTATIONS, CHECKS, iosText), []);
});
