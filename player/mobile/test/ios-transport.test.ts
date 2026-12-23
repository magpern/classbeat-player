// The rule guards for the iOS backend transport (issue #1143, ADR 0016 sections 4 and 8): the network
// exception for the calls is one Swift file and five type names (the rider's socket, the other file, is in
// ios-socket.test.ts), and that file keeps the owner's limits. Each check is shown to fail: for a second file, a loosened certificate check, a followed redirect and more.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { mutationGaps, type Check, type Mutation } from "../../app/test/unit/rule-sources.ts";
import { iosText, iosViews, swiftFiles } from "./ios-sources.ts";
import {
  ALLOWED_TYPES, anotherSession, BACKEND_SETTING, BACKEND_TRANSPORT, followsRedirects, keepsMore, logs, loosensTrust, madeElsewhere, networkOutside,
  settingOff, SHELL, URL_SESSION,
} from "./ios-transport-rules.ts";

import { anotherBody, anotherShape, BODIES, bodyOf, SHAPE } from "./ios-transport-shape.ts";

const at = (path: string): string => join(...path.split("/"));
const TRANSPORT = at(BACKEND_TRANSPORT);
const CHECKS = new Map<string, Check>([
  ["the network in another file", networkOutside],
  ["a loosened certificate check", loosensTrust],
  ["a followed redirect", followsRedirects],
  ["another session", anotherSession],
  ["something kept", keepsMore],
  ["another declaration", anotherShape],
  ["another body", anotherBody],
  ["made elsewhere", madeElsewhere],
  ["logging", logs],
  ["the setting", settingOff],
]);

test("the iOS sources hold every transport check", () => {
  for (const path of [BACKEND_TRANSPORT, BACKEND_SETTING, SHELL]) assert.ok(iosText(at(path)).length > 0, path);
  const hits = swiftFiles.flatMap((f) => [...CHECKS].filter(([, hit]) => hit(f.path, f.text)).map(([name]) => `${f.path}: ${name}`));
  assert.deepEqual(hits, []);
});

test("the network exception is one file and five type names", () => {
  assert.equal(BACKEND_TRANSPORT, "ios/App/App/BackendTransport.swift");
  assert.deepEqual([...ALLOWED_TYPES], ["URLSession", "URLSessionConfiguration", "URLSessionDataDelegate", "URLSessionDataTask", "URLSessionTask"]);
  // The file uses each, and without the exception it would be a hit in both views.
  for (const view of iosViews(TRANSPORT)(iosText(TRANSPORT))) {
    assert.match(view, URL_SESSION);
    for (const type of ALLOWED_TYPES) assert.match(view, new RegExp(`\\b${type}\\b`), type);
  }
  // The same text anywhere else is a hit: the tests' own folder, the policies, a file of the same name.
  for (const path of ["ios/App/App/Policy/BackendTransport.swift", "ios/App/AppTests/BackendTransport.swift", "ios/App/App/RiderBridge.swift", "BackendTransport.swift"]) {
    assert.ok(networkOutside(at(path), iosText(TRANSPORT)), path);
    for (const type of ALLOWED_TYPES) assert.ok(networkOutside(at(path), `let t: ${type}? = nil`), `${path} ${type}`);
  }
});

test("every function of the transport has its body pinned", () => {
  assert.equal(SHAPE.filter((l) => /\{\}$/.test(l)).length, Object.keys(BODIES).length);
  for (const [head, body] of Object.entries(BODIES)) {
    assert.ok(body.length > 0, head);
    assert.deepEqual(bodyOf(iosText(TRANSPORT), head), body, head);
  }
});

// A second Swift file, planted; LockedNavigation, the policies and the shell are real ones.
const PLANTED = at("ios/App/App/Planted.swift");
const NAV = at("ios/App/App/LockedNavigation.swift");
const NAV_LINE = "    private let inner: WebViewDelegationHandler\n";
const CONTRACT = at("ios/App/App/Policy/TransportContract.swift");
const FAKES = at("ios/App/AppTests/FakeHttp.swift");
const RESUME = "        task.resume()\n";
const REDIRECT = "        completionHandler(nil)\n";
const CHALLENGE = "    func urlSession(_ s: URLSession, didReceive c: URLAuthenticationChallenge, completionHandler h: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {";
const trust = (body: string): Mutation => ["a loosened certificate check", TRANSPORT, "    private func finish(", `${CHALLENGE} ${body} }\n\n    private func finish(`, false];
const after = (check: string, path: string, anchor: string, line: string, hidden = false): Mutation => [check, path, anchor, `${anchor}${line}\n`, hidden];

const MUTATIONS: Mutation[] = [
  // A second file.
  after("the network in another file", PLANTED, "import Foundation\n", "let t = URLSession.shared.dataTask(with: url)"),
  after("the network in another file", NAV, NAV_LINE, "    let s = URLSession(configuration: .ephemeral)"),
  after("the network in another file", CONTRACT, "protocol BackendTransport: AnyObject {\n", "    var task: URLSessionTask { get }"),
  after("the network in another file", FAKES, "import XCTest\n", "let c = URLSessionConfiguration.ephemeral"),
  after("the network in another file", at(SHELL), "import UIKit\n", 'let s = "//"; let t = URLSession.shared', true),
  after("the network in another file", TRANSPORT, RESUME, "        let t: URLSessionStreamTask? = nil"),
  // Something in the transport that another file could use to get out: refused where it is declared.
  after("another declaration", TRANSPORT, "import Foundation\n", "typealias Net = URLSession"),
  after("another declaration", TRANSPORT, "import Foundation\n", "typealias Kept = URLSessionConfiguration"),
  after(
    "another declaration", TRANSPORT, "import Foundation\n",
    "func start(_ r: URLRequest) { BackendExchange(cap: 1 << 30) { _ in }.begin(r, .ephemeral, timeoutMs: 600_000) }",
  ),
  after("another declaration", TRANSPORT, "import Foundation\n", "extension NSObject { static func open() -> URLSession { .init(configuration: .ephemeral) } }"),
  after("another declaration", TRANSPORT, "import Foundation\n", "let net = URLSession(configuration: .ephemeral)"),
  after("another declaration", TRANSPORT, "import Foundation\n", "import WebKit"),
  after("another declaration", TRANSPORT, "    private let cap: Int\n", "    typealias Net = URLSession"),
  after("another declaration", TRANSPORT, "    private let cap: Int\n", "    static func open(_ url: URL) { }"),
  after("another declaration", TRANSPORT, "    private let cap: Int\n", "    struct Way { let session: URLSession }"),
  ["another declaration", TRANSPORT, "    fileprivate func begin(", "    func begin(", false],
  ["another declaration", TRANSPORT, "    private func urlRequest(", "    func urlRequest(", false],
  // A brace inside a string opens and closes nothing, so it hides no declaration.
  after("another declaration", TRANSPORT, RESUME, '        _ = "{" }\n    static func open() -> URLSession { .init(configuration: c) }\n    func rest() { _ = "}"'),
  // In the functions: another name for what is there, another call on the session, or a limit gone.
  after("another body", TRANSPORT, "        let configuration = URLSessionConfiguration.ephemeral\n", "        let c = configuration; c.urlCache = other"),
  after("another body", TRANSPORT, RESUME, "        session.data(from: other)"),
  after("another body", TRANSPORT, RESUME, "        let again = session.dataTask"),
  ["another body", TRANSPORT, "var out = URLRequest(url: url,", "var out = URLRequest(url: other,", false],
  ["another body", TRANSPORT, "min(request.maxBodyBytes, TransportContract.maxBodyBytes)", "request.maxBodyBytes", false],
  ["another body", TRANSPORT, "            self?.finish(.unreachable)\n", "", false],
  // Each limit on time, by itself: the XCTest cannot tell which one ended a call (#1183).
  ["another body", TRANSPORT, "timeoutInterval: Double(timeoutMs) / 1000)", "timeoutInterval: 600)", false],
  ["another body", TRANSPORT, "deadline: .now() + .milliseconds(timeoutMs))", "deadline: .now() + .milliseconds(600_000))", false],
  ["another body", TRANSPORT, "        if bytes.count + data.count > cap {", "        if false {", false],
  ["another body", TRANSPORT, "        self.answer = nil\n", "        dataTask.resume()\n", false],
  // A loosened certificate check: in the transport, by any of its ways, and in any other file.
  trust("h(.useCredential, URLCredential(trust: c.protectionSpace.serverTrust!))"),
  trust("h(.performDefaultHandling, nil)"),
  after("a loosened certificate check", TRANSPORT, RESUME, "        SecTrustSetExceptions(t, SecTrustCopyExceptions(t))"),
  after("a loosened certificate check", TRANSPORT, RESUME, "        configuration.tlsMinimumSupportedProtocolVersion = .TLSv10"),
  after("a loosened certificate check", NAV, NAV_LINE, "    func planted(_ c: URLAuthenticationChallenge) {}"),
  after("a loosened certificate check", NAV, NAV_LINE, '    let s = "//"; let c = URLCredential(trust: t)', true),
  // A followed redirect.
  ["a followed redirect", TRANSPORT, REDIRECT, "        completionHandler(request)\n", false],
  ["a followed redirect", TRANSPORT, "newRequest _: URLRequest", "newRequest request: URLRequest", false],
  ["a followed redirect", TRANSPORT, REDIRECT, "", false],
  ["a followed redirect", TRANSPORT, REDIRECT, `        if response.statusCode == 307 { completionHandler(again) }\n${REDIRECT}`, false],
  ["a followed redirect", TRANSPORT, REDIRECT, `        let go = completionHandler\n${REDIRECT}`, false],
  ["a followed redirect", TRANSPORT, "willPerformHTTPRedirection response", "willPerform response", false],
  // Another session, another kind of one, or another way to start a call.
  ["another session", TRANSPORT, "URLSessionConfiguration.ephemeral", "URLSessionConfiguration.default", false],
  ["another session", TRANSPORT, "delegate: self,", "delegate: nil,", false],
  after("another session", TRANSPORT, RESUME, "        URLSession.shared.dataTask(with: request).resume()"),
  after("another session", TRANSPORT, RESUME, "        session.downloadTask(with: other).resume()"),
  after("another session", TRANSPORT, RESUME, "        let c: URLSessionConfiguration = .background(withIdentifier: name)"),
  // The configuration keeps something, or a test's stand-in stays on.
  ["something kept", TRANSPORT, "configuration.urlCache = nil", "configuration.urlCache = .shared", false],
  ["something kept", TRANSPORT, "configuration.httpShouldSetCookies = false", "configuration.httpShouldSetCookies = true", false],
  ["something kept", TRANSPORT, "        configuration.urlCredentialStorage = nil\n", "", false],
  ["something kept", TRANSPORT, "configuration.timeoutIntervalForRequest = Double(timeoutMs) / 1000", "configuration.timeoutIntervalForRequest = 600", false],
  ["something kept", TRANSPORT, "configuration.timeoutIntervalForResource = Double(timeoutMs) / 1000", "configuration.timeoutIntervalForResource = 600", false],
  // Made with something other than the build's own origin and limits, or by another file.
  ["made elsewhere", TRANSPORT, "timeoutMs: TransportContract.timeoutMs, standIns: []", "timeoutMs: 60_000, standIns: []", false],
  after("made elsewhere", TRANSPORT, RESUME, "        _ = HttpsBackendTransport(buildOrigin: other, allowLoopbackHttp: true) { _ in }"),
  ["made elsewhere", at(SHELL), "allowLoopbackHttp: debug, post: post)", "allowLoopbackHttp: true, post: post)", false],
  ["made elsewhere", at(SHELL), "buildOrigin: origin,", 'buildOrigin: "https://other.test",', false],
  ["made elsewhere", at(SHELL), "let calls = backendTransport(origin: origin, debug: BuildFlavor.isDebug)", "let calls = backendTransport(origin: origin, debug: true)", false],
  ["made elsewhere", at(SHELL), "parseBackendOrigin(BackendSetting.backendOrigin,", "parseBackendOrigin(typed,", false],
  after("made elsewhere", NAV, NAV_LINE, "    let make = HttpsBackendTransport.init"),
  after("made elsewhere", NAV, NAV_LINE, '    let s = "//"; let e = BackendExchange(cap: 1) { _ in }', true),
  // Logging, in the transport or anywhere in the app.
  after("logging", TRANSPORT, RESUME, "        print(request.allHTTPHeaderFields ?? [:])"),
  after("logging", at("ios/App/App/PairingService.swift"), "    private var running = false\n", '    let l = Logger(subsystem: "a", category: "b")'),
  after("logging", NAV, NAV_LINE, '    let s = "//"; func planted() { NSLog(s) }', true),
  // The committed address: plain HTTP, a path, more than the one line.
  ["the setting", at(BACKEND_SETTING), 'backendOrigin = ""', 'backendOrigin = "http://localhost:8000"', false],
  ["the setting", at(BACKEND_SETTING), 'backendOrigin = ""', 'backendOrigin = "https://player.example.test/api"', false],
  ["the setting", at(BACKEND_SETTING), "static let backendOrigin", "static var backendOrigin", false],
];

test("each transport check fails on a planted example", () => {
  assert.deepEqual([...new Set(MUTATIONS.map(([check]) => check))].sort(), [...CHECKS.keys()].sort());
  assert.deepEqual(mutationGaps(MUTATIONS, CHECKS, (p) => iosText(p, { [PLANTED]: "import Foundation\n" })), []);
});

test("an HTTPS address may be committed", () => {
  const own = iosText(at(BACKEND_SETTING));
  for (const origin of ["", "https://player.example.test", "https://player.example.test:8443"]) {
    assert.ok(!settingOff(at(BACKEND_SETTING), own.replace('backendOrigin = ""', `backendOrigin = "${origin}"`)), origin);
  }
});
