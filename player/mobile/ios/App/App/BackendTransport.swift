import Foundation

// The real transport (issue #1143, ADR 0016 section 4): the backend origin fixed in the build, and
// nothing else. The Swift twin of Android's HttpsBackendTransport.
//
// This is one of the two Swift files the network guard lets use the URLSession types it names, and the
// only one that makes the backend calls; the other is RiderSocket.swift (owner, 2026-12-22;
// player/mobile/test/ios-transport.test.ts pins them). It keeps TransportContract: it calls
// only what TransportContract.address allows, over HTTPS (loopback HTTP in a debug build only) with
// the system's own certificate and host checks, follows no redirect, keeps no cookie, cache or
// credential, reads at most 64 KiB of an answer and gives the whole call 10 seconds. It never throws
// and never logs; every answer goes through `post` (the main thread), never from inside `call`.
final class HttpsBackendTransport: BackendTransport {
    let timeoutMs: Int
    private let buildOrigin: String
    private let allowLoopbackHttp: Bool
    private let post: (@escaping () -> Void) -> Void
    /// Empty in the app. Only the tests pass one: an in-process stand-in for the network.
    private let standIns: [AnyClass]

    convenience init(buildOrigin: String, allowLoopbackHttp: Bool, post: @escaping (@escaping () -> Void) -> Void) {
        self.init(buildOrigin: buildOrigin, allowLoopbackHttp: allowLoopbackHttp, post: post, timeoutMs: TransportContract.timeoutMs, standIns: [])
    }

    init(buildOrigin: String, allowLoopbackHttp: Bool, post: @escaping (@escaping () -> Void) -> Void, timeoutMs: Int, standIns: [AnyClass]) {
        self.buildOrigin = buildOrigin
        self.allowLoopbackHttp = allowLoopbackHttp
        self.post = post
        self.timeoutMs = timeoutMs
        self.standIns = standIns
    }

    func call(_ request: BackendRequest, answer: @escaping (HttpAnswer) -> Void) {
        let post = self.post
        guard let made = urlRequest(request) else {
            post { answer(.unreachable) }
            return
        }
        // The owner's limit holds for every call, even one whose request allows more.
        let cap = min(request.maxBodyBytes, TransportContract.maxBodyBytes)
        let exchange = BackendExchange(cap: cap) { result in post { answer(result) } }
        exchange.begin(made, configuration(), timeoutMs: timeoutMs)
    }

    /// The request as it goes out, or nil to refuse it: an origin this build may not call, or a
    /// call the contract does not know.
    private func urlRequest(_ request: BackendRequest) -> URLRequest? {
        guard OriginPolicy.parseBackendOrigin(buildOrigin, allowLoopbackHttp: allowLoopbackHttp) == buildOrigin,
              let address = TransportContract.address(request, buildOrigin: buildOrigin),
              let url = URL(string: address) else { return nil }
        var out = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: Double(timeoutMs) / 1000)
        out.httpMethod = request.method.rawValue
        out.httpShouldHandleCookies = false
        for (name, value) in TransportContract.headers(request) { out.setValue(value, forHTTPHeaderField: name) }
        if request.body != nil {
            guard let body = TransportContract.body(request) else { return nil }
            out.httpBody = body
        }
        return out
    }

    private func configuration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.urlCredentialStorage = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.waitsForConnectivity = false
        configuration.timeoutIntervalForRequest = Double(timeoutMs) / 1000
        configuration.timeoutIntervalForResource = Double(timeoutMs) / 1000
        if !standIns.isEmpty { configuration.protocolClasses = standIns }
        return configuration
    }
}

/// One call and its answer, given once: whatever comes after it is dropped. It has no say in the
/// certificate or host checks: it implements none of the challenge methods, so the system decides.
final class BackendExchange: NSObject, URLSessionDataDelegate {
    private let cap: Int
    /// Nil once answered. This and the rest below are touched on `serial` only.
    private var answer: ((HttpAnswer) -> Void)?
    private let serial = DispatchQueue(label: "org.classbeat.player.backend")
    private var status: Int?
    private var retryAfterS: Int?
    private var bytes = Data()

    init(cap: Int, answer: @escaping (HttpAnswer) -> Void) {
        self.cap = cap
        self.answer = answer
    }

    /// The session is this call's own and ends with it, so nothing is shared between two calls. Only
    /// the transport above may start one.
    fileprivate func begin(_ request: URLRequest, _ configuration: URLSessionConfiguration, timeoutMs: Int) {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        queue.underlyingQueue = serial
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
        let task = session.dataTask(with: request)
        // One deadline for the whole call, whatever the connection is doing: the timeouts above also
        // stop a stalled one, but a server that sends slowly is stopped here.
        serial.asyncAfter(deadline: .now() + .milliseconds(timeoutMs)) { [weak self, weak task] in
            self?.finish(.unreachable)
            task?.cancel()
        }
        task.resume()
        session.finishTasksAndInvalidate()
    }

    private func finish(_ result: HttpAnswer) {
        let answer = self.answer
        self.answer = nil
        bytes = Data()
        answer?(result)
    }

    /// A redirect is never followed, and is no answer from the backend.
    func urlSession(
        _: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest _: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
        finish(.unreachable)
        task.cancel()
    }

    func urlSession(
        _: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        // A redirect without an address, and anything outside HTTP's codes, is no answer either.
        guard let http = response as? HTTPURLResponse, (200...599).contains(http.statusCode), !(300...399).contains(http.statusCode) else {
            finish(.unreachable)
            completionHandler(.cancel)
            return
        }
        status = http.statusCode
        retryAfterS = TransportContract.retryAfter(http.value(forHTTPHeaderField: "Retry-After"))
        // Announced as too long: not read at all.
        if http.expectedContentLength > Int64(cap) {
            finish(.http(status: http.statusCode, body: TooLong(), retryAfterS: retryAfterS))
            completionHandler(.cancel)
            return
        }
        completionHandler(.allow)
    }

    func urlSession(_: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard answer != nil, let status = status else { return }
        if bytes.count + data.count > cap {
            // Too long: what came is dropped and the rest is never read.
            finish(.http(status: status, body: TooLong(), retryAfterS: retryAfterS))
            dataTask.cancel()
            return
        }
        bytes.append(data)
    }

    func urlSession(_: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard error == nil, let status = status else { return finish(.unreachable) }
        finish(.http(status: status, body: TransportContract.readBody(bytes, max: cap), retryAfterS: retryAfterS))
    }
}
