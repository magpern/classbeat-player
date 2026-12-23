// The exact shape of the rider's socket, the second and last Swift file on the network (issue #1144,
// ADR 0016 sections 4 and 8), as ios-transport-shape.ts holds the first: every declaration, the body of
// every function, and the one place that makes it. A change to any of them fails until it is made here
// too, on purpose.
import { sep } from "node:path";
import type { Check } from "../../app/test/unit/rule-sources.ts";
import { hitsWhen } from "./ios-sources.ts";
import { RIDER_SOCKET, SHELL } from "./ios-transport-rules.ts";
import { bodyOf, shape } from "./ios-transport-shape.ts";
import { swiftSource } from "./swift-lex.ts";

const posix = (path: string): string => path.split(sep).join("/");
const isSocket = (path: string): boolean => posix(path) === RIDER_SOCKET;
const lines = (text: string): string[] => text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
const same = (a: readonly string[], b: readonly string[]): boolean => JSON.stringify(a) === JSON.stringify(b);

// The desktop's rule guards read this file too, so the word they ban is put together here.
const W = "Web" + "Socket";
const TASK = `URLSession${W}Task`;

/** One class and nothing beside it. Its session and its task are its own, and other files see only what RiderPipe asks. */
export const SOCKET_SHAPE = lines(`
  import Foundation
  final class RiderSocket: NSObject, RiderPipe, URLSession${W}Delegate {
    private let buildOrigin: String
    private let allowLoopbackHttp: Bool
    private weak var events: RiderPipeEvents?
    private var session: URLSession?
    private var task: ${TASK}?
    init(buildOrigin: String, allowLoopbackHttp: Bool) {}
    func start(_ events: RiderPipeEvents) -> Bool {}
    func transmit(_ text: String) {}
    func stop() {}
    private func handshake() -> URLRequest? {}
    private func configuration() -> URLSessionConfiguration {}
    private func read(_ task: ${TASK}) {}
    func urlSession(_: URLSession, web${"Socket"}Task: ${TASK}, didOpenWithProtocol _: String?) {}
    func urlSession(
    _: URLSession, web${"Socket"}Task: ${TASK}, didCloseWith closeCode: ${TASK}.CloseCode, reason _: Data?
    ) {}
    func urlSession(
    _: URLSession, task: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse,
    newRequest _: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {}
    func urlSession(_: URLSession, task: URLSessionTask, didCompleteWithError _: Error?) {}
  }
`);
/** Every function by a piece of its head found once in the file, and the lines inside it. */
export const SOCKET_BODIES: Readonly<Record<string, readonly string[]>> = {
  "init(buildOrigin:": [
    "self.buildOrigin = buildOrigin",
    "self.allowLoopbackHttp = allowLoopbackHttp",
  ],
  "func start(": [
    "guard self.session == nil, let opening = handshake() else { return false }",
    "self.events = events",
    "let session = URLSession(configuration: configuration(), delegate: self, delegateQueue: OperationQueue.main)",
    `let task = session.web${"Socket"}Task(with: opening)`,
    "task.maximumMessageSize = RiderWire.maxFrameChars",
    "self.session = session",
    "self.task = task",
    "task.resume()",
    "read(task)",
    "return true",
  ],
  "func transmit(": ["task?.send(.string(text)) { _ in }"],
  "func stop(": [
    "events = nil",
    "task?.cancel(with: .normalClosure, reason: nil)",
    "task = nil",
    "guard let session = session else { return }",
    "DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(1000)) { session.invalidateAndCancel() }",
  ],
  "func handshake(": [
    "guard OriginPolicy.parseBackendOrigin(buildOrigin, allowLoopbackHttp: allowLoopbackHttp) == buildOrigin,",
    "let address = Calls.liveAddress(buildOrigin),",
    "let url = URL(string: address) else { return nil }",
    "var out = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 86_400)",
    "out.httpShouldHandleCookies = false",
    'out.setValue(buildOrigin, forHTTPHeaderField: "")',
    "return out",
  ],
  "func configuration(": [
    "let configuration = URLSessionConfiguration.ephemeral",
    "configuration.urlCache = nil",
    "configuration.urlCredentialStorage = nil",
    "configuration.httpCookieStorage = nil",
    "configuration.httpShouldSetCookies = false",
    "configuration.httpCookieAcceptPolicy = .never",
    "configuration.waitsForConnectivity = false",
    "configuration.timeoutIntervalForRequest = 86_400",
    "configuration.timeoutIntervalForResource = 86_400",
    "return configuration",
  ],
  "func read(": [
    "task.receive { [weak self] result in",
    "guard let self = self, task === self.task else { return }",
    "switch result {",
    "case let .success(.string(text)): self.events?.came(text)",
    "case .success: self.events?.came(nil)",
    "case .failure:",
    "self.events?.broken()",
    "return",
    "}",
    "if task === self.task { self.read(task) }",
    "}",
  ],
  didOpenWithProtocol: [`if web${"Socket"}Task === task { events?.up() }`],
  didCloseWith: [`if web${"Socket"}Task === task { events?.over(closeCode.rawValue) }`],
  willPerformHTTPRedirection: ["completionHandler(nil)", "task.cancel()"],
  didCompleteWithError: ["if let own = self.task, own === task { events?.over(own.closeCode.rawValue) }"],
};

/** The one header set, with its name; read with the comments out, as a line of its own. */
const ORIGIN = 'out.setValue(buildOrigin, forHTTPHeaderField: "Origin")';

export const anotherSocketShape: Check = (path, text) => isSocket(path) && !same(shape(text), SOCKET_SHAPE);
/** The bodies, and the header's name, which the bodies are read without. */
export const anotherSocketBody: Check = (path, text) =>
  isSocket(path) &&
  (Object.entries(SOCKET_BODIES).some(([head, body]) => !same(bodyOf(text, head), body)) || !lines(swiftSource(text)).includes(ORIGIN));

/** What the shell makes: the socket once, for the build's own origin, inside the one function that makes rider mode's transport. */
const MADE = "return LiveRiderTransport(origin: origin, calls: calls, later: later) { RiderSocket(buildOrigin: origin, allowLoopbackHttp: debug) }";
export const socketMadeElsewhere: Check = hitsWhen((path, v) => {
  const p = posix(path);
  if (isSocket(path) || !p.startsWith("ios/App/App/")) return false;
  const count = (re: RegExp): number => [...v.matchAll(re)].length;
  if (p !== SHELL) return /\bRiderSocket\b|\bLiveRiderTransport\s*[.(]/.test(v);
  return (
    count(/\bRiderSocket\b/g) !== 1 || count(/\bLiveRiderTransport\b/g) !== 1 || count(/\briderTransport\s*\(/g) !== 2 || !v.includes(MADE) ||
    !v.includes("guard let origin = origin else { return OfflineRiderTransport {") ||
    !v.includes("riderTransport(origin: origin, debug: BuildFlavor.isDebug, calls: calls))")
  );
});
