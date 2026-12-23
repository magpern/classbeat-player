import Foundation

// The rider's one connection to the live process (issue #1144, ADR 0016 section 4): a WebSocket to the
// backend origin fixed in the build, on its one live path, and nothing else.
//
// This is the second and last Swift file the network guard lets use the URLSession types it names
// (owner, 2026-12-22; player/mobile/test/ios-socket-shape.ts pins the whole file). It connects over
// TLS (loopback without it in a debug build only) with the system's own certificate and host checks,
// follows no redirect, keeps no cookie, cache or credential, and takes no frame over 64 KiB. It puts
// out what LiveLink gives it and passes on what comes; the rider token is never in the address or a
// header. It never throws and never logs. Everything here runs on the main thread, the system's
// calls included.
final class RiderSocket: NSObject, RiderPipe, URLSessionWebSocketDelegate {
    private let buildOrigin: String
    private let allowLoopbackHttp: Bool
    private weak var events: RiderPipeEvents?
    private var session: URLSession?
    /// Nil before the start and after the stop: whatever a task says then is dropped.
    private var task: URLSessionWebSocketTask?

    init(buildOrigin: String, allowLoopbackHttp: Bool) {
        self.buildOrigin = buildOrigin
        self.allowLoopbackHttp = allowLoopbackHttp
    }

    func start(_ events: RiderPipeEvents) -> Bool {
        guard self.session == nil, let opening = handshake() else { return false }
        self.events = events
        let session = URLSession(configuration: configuration(), delegate: self, delegateQueue: OperationQueue.main)
        let task = session.webSocketTask(with: opening)
        task.maximumMessageSize = RiderWire.maxFrameChars
        self.session = session
        self.task = task
        task.resume()
        read(task)
        return true
    }

    /// A frame that cannot go out needs no word here: reading then fails too.
    func transmit(_ text: String) {
        task?.send(.string(text)) { _ in }
    }

    /// The close goes out if it can; soon after, the connection is gone whatever the other side does.
    func stop() {
        events = nil
        task?.cancel(with: .normalClosure, reason: nil)
        task = nil
        guard let session = session else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(1000)) { session.invalidateAndCancel() }
    }

    /// The request that opens the connection, or nil for an origin this build may not call. The server
    /// takes a rider only with its own origin in the `Origin` header (ADR 0002 section 8).
    private func handshake() -> URLRequest? {
        guard OriginPolicy.parseBackendOrigin(buildOrigin, allowLoopbackHttp: allowLoopbackHttp) == buildOrigin,
              let address = Calls.liveAddress(buildOrigin),
              let url = URL(string: address) else { return nil }
        var out = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 86_400)
        out.httpShouldHandleCookies = false
        out.setValue(buildOrigin, forHTTPHeaderField: "Origin")
        return out
    }

    /// A class may be quiet for long, so the system's own timeouts are a day: LiveLink gives up on a
    /// connection that does not open or goes quiet.
    private func configuration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.urlCredentialStorage = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.waitsForConnectivity = false
        configuration.timeoutIntervalForRequest = 86_400
        configuration.timeoutIntervalForResource = 86_400
        return configuration
    }

    /// One frame at a time, each asked for after the last. A frame over the limit is an error, as is
    /// the end of the connection.
    private func read(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self = self, task === self.task else { return }
            switch result {
            case let .success(.string(text)): self.events?.came(text)
            case .success: self.events?.came(nil)
            case .failure:
                self.events?.broken()
                return
            }
            if task === self.task { self.read(task) }
        }
    }

    func urlSession(_: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol _: String?) {
        if webSocketTask === task { events?.up() }
    }

    func urlSession(
        _: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason _: Data?
    ) {
        if webSocketTask === task { events?.over(closeCode.rawValue) }
    }

    /// A redirect is never followed, and is no way to the live process.
    func urlSession(
        _: URLSession, task: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse,
        newRequest _: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
        task.cancel()
    }

    /// The task is over: with the code it was closed with, which is 0 when no close came.
    func urlSession(_: URLSession, task: URLSessionTask, didCompleteWithError _: Error?) {
        if let own = self.task, own === task { events?.over(own.closeCode.rawValue) }
    }
}
