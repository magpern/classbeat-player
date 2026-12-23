// The exact shape of the one Swift file on the network (issue #1143, ADR 0016 section 8). The exception
// in ios-transport-rules.ts is by type name, so this file holds what those types may be used for: every
// declaration of the file, with what other files can see of it, and the body of every function. A change to any of them fails until it is made here too, on purpose.
import { sep } from "node:path";
import type { Check } from "../../app/test/unit/rule-sources.ts";
import { BACKEND_TRANSPORT } from "./ios-transport-rules.ts";
import { swiftCode } from "./swift-lex.ts";

const isTransport = (path: string): boolean => path.split(sep).join("/") === BACKEND_TRANSPORT;
const lines = (text: string): string[] => text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
const same = (a: readonly string[], b: readonly string[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The file without what is inside its functions: its declarations and their members, in order. The
 * strings' words are out here and below, so a brace in one moves nothing. */
export function shape(text: string): string[] {
  let depth = 0;
  let out = "";
  for (const ch of swiftCode(text)) {
    if (ch === "}") depth--;
    if (depth < 2) out += ch;
    if (ch === "{") depth++;
  }
  return lines(out);
}

/** The lines inside the function that starts with [head]; none when it is not there once. */
export function bodyOf(text: string, head: string): string[] {
  const src = swiftCode(text);
  const at = src.indexOf(head);
  if (at < 0 || src.indexOf(head, at + 1) >= 0) return [];
  const start = src.indexOf("{", at) + 1;
  let depth = 1;
  let i = start;
  for (; i < src.length && depth > 0; i++) depth += src[i] === "{" ? 1 : src[i] === "}" ? -1 : 0;
  return lines(src.slice(start, i - 1));
}

/** Two classes and nothing beside them: no alias, extension, free function, global or other type. */
export const SHAPE = lines(`
  import Foundation
  final class HttpsBackendTransport: BackendTransport {
    let timeoutMs: Int
    private let buildOrigin: String
    private let allowLoopbackHttp: Bool
    private let post: (@escaping () -> Void) -> Void
    private let standIns: [AnyClass]
    convenience init(buildOrigin: String, allowLoopbackHttp: Bool, post: @escaping (@escaping () -> Void) -> Void) {}
    init(buildOrigin: String, allowLoopbackHttp: Bool, post: @escaping (@escaping () -> Void) -> Void, timeoutMs: Int, standIns: [AnyClass]) {}
    func call(_ request: BackendRequest, answer: @escaping (HttpAnswer) -> Void) {}
    private func urlRequest(_ request: BackendRequest) -> URLRequest? {}
    private func configuration() -> URLSessionConfiguration {}
  }
  final class BackendExchange: NSObject, URLSessionDataDelegate {
    private let cap: Int
    private var answer: ((HttpAnswer) -> Void)?
    private let serial = DispatchQueue(label: "")
    private var status: Int?
    private var retryAfterS: Int?
    private var bytes = Data()
    init(cap: Int, answer: @escaping (HttpAnswer) -> Void) {}
    fileprivate func begin(_ request: URLRequest, _ configuration: URLSessionConfiguration, timeoutMs: Int) {}
    private func finish(_ result: HttpAnswer) {}
    func urlSession(
    _: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest _: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {}
    func urlSession(
    _: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {}
    func urlSession(_: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {}
    func urlSession(_: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {}
  }
`);
/** Every function by a piece of its head found once in the file, and the lines inside it. */
export const BODIES: Readonly<Record<string, readonly string[]>> = {
  "convenience init(": [
    "self.init(buildOrigin: buildOrigin, allowLoopbackHttp: allowLoopbackHttp, post: post, timeoutMs: TransportContract.timeoutMs, standIns: [])",
  ],
  "timeoutMs: Int, standIns:": [
    "self.buildOrigin = buildOrigin",
    "self.allowLoopbackHttp = allowLoopbackHttp",
    "self.post = post",
    "self.timeoutMs = timeoutMs",
    "self.standIns = standIns",
  ],
  "func call(": [
    "let post = self.post",
    "guard let made = urlRequest(request) else {",
    "post { answer(.unreachable) }",
    "return",
    "}",
    "let cap = min(request.maxBodyBytes, TransportContract.maxBodyBytes)",
    "let exchange = BackendExchange(cap: cap) { result in post { answer(result) } }",
    "exchange.begin(made, configuration(), timeoutMs: timeoutMs)",
  ],
  "func urlRequest(": [
    "guard OriginPolicy.parseBackendOrigin(buildOrigin, allowLoopbackHttp: allowLoopbackHttp) == buildOrigin,",
    "let address = TransportContract.address(request, buildOrigin: buildOrigin),",
    "let url = URL(string: address) else { return nil }",
    "var out = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: Double(timeoutMs) / 1000)",
    "out.httpMethod = request.method.rawValue",
    "out.httpShouldHandleCookies = false",
    "for (name, value) in TransportContract.headers(request) { out.setValue(value, forHTTPHeaderField: name) }",
    "if request.body != nil {",
    "guard let body = TransportContract.body(request) else { return nil }",
    "out.httpBody = body",
    "}",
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
    "configuration.timeoutIntervalForRequest = Double(timeoutMs) / 1000",
    "configuration.timeoutIntervalForResource = Double(timeoutMs) / 1000",
    "if !standIns.isEmpty { configuration.protocolClasses = standIns }",
    "return configuration",
  ],
  "init(cap:": [
    "self.cap = cap",
    "self.answer = answer",
  ],
  "func begin(": [
    "let queue = OperationQueue()",
    "queue.maxConcurrentOperationCount = 1",
    "queue.underlyingQueue = serial",
    "let session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)",
    "let task = session.dataTask(with: request)",
    "serial.asyncAfter(deadline: .now() + .milliseconds(timeoutMs)) { [weak self, weak task] in",
    "self?.finish(.unreachable)",
    "task?.cancel()",
    "}",
    "task.resume()",
    "session.finishTasksAndInvalidate()",
  ],
  "func finish(": [
    "let answer = self.answer",
    "self.answer = nil",
    "bytes = Data()",
    "answer?(result)",
  ],
  "willPerformHTTPRedirection": [
    "completionHandler(nil)",
    "finish(.unreachable)",
    "task.cancel()",
  ],
  "didReceive response:": [
    "guard let http = response as? HTTPURLResponse, (200...599).contains(http.statusCode), !(300...399).contains(http.statusCode) else {",
    "finish(.unreachable)",
    "completionHandler(.cancel)",
    "return",
    "}",
    "status = http.statusCode",
    'retryAfterS = TransportContract.retryAfter(http.value(forHTTPHeaderField: ""))',
    "if http.expectedContentLength > Int64(cap) {",
    "finish(.http(status: http.statusCode, body: TooLong(), retryAfterS: retryAfterS))",
    "completionHandler(.cancel)",
    "return",
    "}",
    "completionHandler(.allow)",
  ],
  "didReceive data:": [
    "guard answer != nil, let status = status else { return }",
    "if bytes.count + data.count > cap {",
    "finish(.http(status: status, body: TooLong(), retryAfterS: retryAfterS))",
    "dataTask.cancel()",
    "return",
    "}",
    "bytes.append(data)",
  ],
  "didCompleteWithError": [
    "guard error == nil, let status = status else { return finish(.unreachable) }",
    "finish(.http(status: status, body: TransportContract.readBody(bytes, max: cap), retryAfterS: retryAfterS))",
  ],
};

export const anotherShape: Check = (path, text) => isTransport(path) && !same(shape(text), SHAPE);
export const anotherBody: Check = (path, text) => isTransport(path) && Object.entries(BODIES).some(([head, body]) => !same(bodyOf(text, head), body));
