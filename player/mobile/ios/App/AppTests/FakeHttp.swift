import XCTest
@testable import App

// The network's stand-in for the real transport's tests (issue #1143): it takes every request inside
// the process, before any connection is made, and answers from a script. Nothing leaves the test.
final class FakeHttp: URLProtocol {
    struct Reply {
        var status = 200
        var headers: [String: String] = [:]
        var chunks: [Data] = []
        /// Between chunks, and before the first.
        var gapMs = 0
        /// True: once the chunks are out, the first one comes again and again, so the answer never ends.
        var repeats = false
        /// False: the answer never ends after its last chunk.
        var ends = true
        /// False: nothing is ever answered.
        var answers = true
        var redirect: String?
        var fails = false

        static func json(_ status: Int, _ text: String) -> Reply { Reply(status: status, chunks: [Data(text.utf8)]) }
    }

    struct Seen {
        let method: String
        let url: String
        let headers: [String: String]
        let body: String
        /// The time limit the request itself carries, in seconds.
        let limitS: Double

        func header(_ name: String) -> String? {
            headers.first { $0.key.lowercased() == name.lowercased() }?.value
        }
    }

    private static let lock = NSLock()
    private static var script: (Seen) -> Reply = { _ in Reply(fails: true) }
    private static var log: [Seen] = []
    private var stopped = false

    /// Starts over with `script` for every request.
    static func answer(_ script: @escaping (Seen) -> Reply) {
        lock.lock()
        defer { lock.unlock() }
        self.script = script
        log = []
    }

    static var seen: [Seen] {
        lock.lock()
        defer { lock.unlock() }
        return log
    }

    private static func take(_ seen: Seen) -> Reply {
        lock.lock()
        defer { lock.unlock() }
        log.append(seen)
        return script(seen)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url else { return }
        let seen = Seen(
            method: request.httpMethod ?? "", url: url.absoluteString,
            headers: request.allHTTPHeaderFields ?? [:], body: Self.text(of: request), limitS: request.timeoutInterval
        )
        let reply = Self.take(seen)
        if !reply.answers { return }
        if reply.fails {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        var headers = ["Content-Type": "application/json"]
        headers.merge(reply.headers) { $1 }
        guard let response = HTTPURLResponse(url: url, statusCode: reply.status, httpVersion: "HTTP/1.1", headerFields: headers) else { return }
        if let to = reply.redirect, let next = URL(string: to) {
            client?.urlProtocol(self, wasRedirectedTo: URLRequest(url: next), redirectResponse: response)
            return
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        give(reply.chunks[...], reply)
    }

    override func stopLoading() {
        Self.lock.lock()
        defer { Self.lock.unlock() }
        stopped = true
    }

    private func give(_ chunks: ArraySlice<Data>, _ reply: Reply) {
        Self.lock.lock()
        let over = stopped
        Self.lock.unlock()
        if over { return }
        guard let next = chunks.first ?? (reply.repeats ? reply.chunks.first : nil) else {
            if reply.ends { client?.urlProtocolDidFinishLoading(self) }
            return
        }
        guard reply.gapMs > 0 else {
            client?.urlProtocol(self, didLoad: next)
            return give(chunks.dropFirst(), reply)
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(reply.gapMs)) {
            self.client?.urlProtocol(self, didLoad: next)
            self.give(chunks.dropFirst(), reply)
        }
    }

    /// The body as text: the system hands it over as a stream.
    private static func text(of request: URLRequest) -> String {
        if let body = request.httpBody { return String(decoding: body, as: UTF8.self) }
        guard let stream = request.httpBodyStream else { return "" }
        stream.open()
        defer { stream.close() }
        var out = Data()
        var chunk = [UInt8](repeating: 0, count: 4096)
        while true {
            let n = stream.read(&chunk, maxLength: chunk.count)
            if n <= 0 { return String(decoding: out, as: UTF8.self) }
            out.append(chunk, count: n)
        }
    }
}

extension HttpsBackendTransport {
    /// The real transport with FakeHttp in the network's place, answering on the main thread. Its limit is
    /// longer than a test waits unless the limit is what the test is about; the app's own is in testTheAppsTransportUsesTheFixedTimeout.
    static func onFakeHttp(
        _ origin: String = FakeBackend.origin, allowLoopbackHttp: Bool = false, timeoutMs: Int = Patience.limitMs
    ) -> HttpsBackendTransport {
        HttpsBackendTransport(
            buildOrigin: origin, allowLoopbackHttp: allowLoopbackHttp, post: { DispatchQueue.main.async(execute: $0) },
            timeoutMs: timeoutMs, standIns: [FakeHttp.self]
        )
    }
}
