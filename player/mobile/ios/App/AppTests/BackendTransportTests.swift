import XCTest
@testable import App

// The real transport (issue #1143) against FakeHttp, inside the process: each limit the owner set, and
// what goes out. No test reaches a network.
final class BackendTransportTests: XCTestCase {
    private let origin = FakeBackend.origin
    private let id = "0b7a3c1e-1f2d-4e5a-8b9c-0d1e2f3a4b5c"

    /// Makes the call and waits for its one answer, on the main thread and never from inside `call`.
    private func call(_ transport: HttpsBackendTransport, _ request: BackendRequest) -> HttpAnswer? {
        let done = expectation(description: "\(request)")
        var out: HttpAnswer?
        transport.call(request) { answer in
            XCTAssertTrue(Thread.isMainThread)
            out = answer
            done.fulfill()
        }
        XCTAssertNil(out, "never answered from inside call")
        wait(for: [done], timeout: Patience.seconds)
        return out
    }

    private func assertHttp(_ answer: HttpAnswer?, _ status: Int, _ body: NSObject?, _ retry: Int? = nil, line: UInt = #line) {
        guard case let .http(s, b, r)? = answer else { return XCTFail("no answer: \(String(describing: answer))", line: line) }
        XCTAssertEqual(s, status, line: line)
        XCTAssertEqual(b as? NSObject, body, line: line)
        XCTAssertEqual(r, retry, line: line)
    }

    /// Told apart from an answer with no body.
    private func assertTooLong(_ answer: HttpAnswer?, line: UInt = #line) {
        guard case .http(200, let body?, nil)? = answer, body is TooLong else { return XCTFail("\(String(describing: answer))", line: line) }
    }

    private func assertUnreachable(_ answer: HttpAnswer?, _ what: String = "", line: UInt = #line) {
        guard case .unreachable? = answer else { return XCTFail("answered: \(what)", line: line) }
    }

    func testAPairingCallCarriesItsJsonWithTheFixedHeadersAndNoToken() {
        FakeHttp.answer { _ in .json(200, #"{"device_code":"x"}"#) }
        assertHttp(call(.onFakeHttp(), Calls.pairingStart(origin, "1.2.3")), 200, ["device_code": "x"] as NSDictionary)
        XCTAssertEqual(FakeHttp.seen.count, 1)
        let r = FakeHttp.seen[0]
        XCTAssertEqual(r.method, "POST")
        XCTAssertEqual(r.url, origin + "/api/pairing/start")
        XCTAssertEqual(r.body, #"{"platform":"ios","version":"1.2.3"}"#)
        XCTAssertEqual(r.header("Accept"), "application/json")
        XCTAssertEqual(r.header("Content-Type"), "application/json")
        XCTAssertEqual(r.limitS, Patience.seconds, "the request carries the transport's limit")
        for h in ["Authorization", "Cookie", "Sec-Fetch-Site"] { XCTAssertNil(r.header(h), h) }
    }

    func testAPlayerCallCarriesTheTokenOnlyAsABearerAndAnErrorKeepsItsBodyAndRetryAfter() {
        FakeHttp.answer { _ in
            var reply = FakeHttp.Reply.json(429, #"{"error":"rate_limited"}"#)
            reply.headers = ["Retry-After": "120"]
            return reply
        }
        assertHttp(call(.onFakeHttp(), Calls.device(origin, Secrets.token())), 429, ["error": "rate_limited"] as NSDictionary, 120)
        let r = FakeHttp.seen[0]
        XCTAssertEqual(r.method, "GET")
        XCTAssertEqual(r.url, origin + "/api/player/device")
        XCTAssertEqual(r.header("Authorization"), "Bearer " + Secrets.token())
        XCTAssertEqual(r.body, "")
        XCTAssertNil(r.header("Cookie"))
    }

    func testARevokeIsADeleteAndAnAnswerThatIsEmptyOrNotJsonHasNoBody() {
        FakeHttp.answer { _ in FakeHttp.Reply(status: 204) }
        assertHttp(call(.onFakeHttp(), Calls.revoke(origin, Secrets.token())), 204, nil)
        XCTAssertEqual(FakeHttp.seen.map(\.method), ["DELETE"])
        for text in ["", "<html>"] {
            FakeHttp.answer { _ in .json(200, text) }
            assertHttp(call(.onFakeHttp(), Calls.device(origin, Secrets.token())), 200, nil)
        }
    }

    func testARidersJoinCarriesTheCodeAndTheNicknameAndNoCredential() {
        FakeHttp.answer { _ in .json(403, #"{"error":"cannot_join"}"#) }
        assertHttp(call(.onFakeHttp(), Calls.liveJoin(origin, "KXPD-RMTB", "Sam")), 403, ["error": "cannot_join"] as NSDictionary)
        let r = FakeHttp.seen[0]
        XCTAssertEqual(r.method, "POST")
        XCTAssertEqual(r.url, origin + "/api/live/join")
        XCTAssertEqual(r.body, #"{"nickname":"Sam","session":"KXPD-RMTB"}"#)
        for h in ["Authorization", "Cookie"] { XCTAssertNil(r.header(h), h) }
    }

    func testARedirectIsNeverFollowed() {
        for to in ["/api/player/device", "https://other.test/api/player/device"] {
            FakeHttp.answer { _ in FakeHttp.Reply(status: 302, headers: ["Location": to], redirect: to.hasPrefix("/") ? FakeBackend.origin + to : to) }
            assertUnreachable(call(.onFakeHttp(), Calls.device(origin, Secrets.token())), to)
            // Long enough for a followed redirect to show.
            RunLoop.main.run(until: Date().addingTimeInterval(0.2))
            XCTAssertEqual(FakeHttp.seen.count, 1, to)
        }
        // One without an address to go to is no answer either.
        FakeHttp.answer { _ in .json(304, "") }
        assertUnreachable(call(.onFakeHttp(), Calls.device(origin, Secrets.token())))
    }

    func testAnAnswerOver64KiBIsNotReadOnEveryCallEvenOneThatAllowsMore() {
        let cap = 64 * 1024
        XCTAssertEqual(TransportContract.maxBodyBytes, cap)
        let exactly = String(repeating: "a", count: cap - 2)
        FakeHttp.answer { _ in .json(200, "\"" + exactly + "\"") }
        assertHttp(call(.onFakeHttp(), Calls.device(origin, Secrets.token())), 200, exactly as NSString)
        let token = Secrets.token()
        for request in [Calls.device(origin, token), Calls.changes(origin, token, after: 0)!, Calls.classDocument(origin, token, id)!] {
            // Announced by its length, no byte of it given: answered at once, from the length alone.
            FakeHttp.answer { _ in FakeHttp.Reply(headers: ["Content-Length": "\(cap + 1)"], ends: false) }
            assertTooLong(call(.onFakeHttp(), request))
            // Not announced, and never ending: answered once past the limit, so the rest is not waited for.
            FakeHttp.answer { _ in FakeHttp.Reply(chunks: [Data(count: cap), Data(count: 1)], ends: false) }
            assertTooLong(call(.onFakeHttp(), request))
        }
    }

    func testAServerThatStallsOrSendsSlowlyIsGivenUpAtTheDeadlineForTheWholeCall() {
        // None of these ends by itself, so an answer comes only from a limit of the transport. It may come late
        // on a slow machine, and never before the limit.
        for reply in [FakeHttp.Reply(answers: false), FakeHttp.Reply(ends: false), FakeHttp.Reply(chunks: [Data("1".utf8)], gapMs: 100, repeats: true)] {
            FakeHttp.answer { _ in reply }
            let started = clock_gettime_nsec_np(CLOCK_MONOTONIC)
            assertUnreachable(call(.onFakeHttp(timeoutMs: 600), Calls.device(origin, Secrets.token())))
            XCTAssertGreaterThan(clock_gettime_nsec_np(CLOCK_MONOTONIC) - started, 500_000_000)
        }
    }

    func testTheAppsTransportUsesTheFixedTimeout() {
        XCTAssertEqual(TransportContract.timeoutMs, 10_000)
        XCTAssertEqual(HttpsBackendTransport(buildOrigin: origin, allowLoopbackHttp: false) { _ in }.timeoutMs, 10_000)
    }

    func testAnotherOriginAnotherCallOrPlainHttpNeverGoesOut() {
        FakeHttp.answer { _ in .json(200, "{}") }
        let token = Secrets.token()
        let plain = "http://localhost:8000"
        assertUnreachable(call(.onFakeHttp(), Calls.device("https://other.test", token)), "another origin")
        assertUnreachable(call(.onFakeHttp(), BackendRequest(origin, .get, "/api/player/classes", token: token)), "another path")
        assertUnreachable(call(.onFakeHttp(), BackendRequest(origin, .post, "/api/pairing/start", body: ["a": "b"], token: token)), "a token")
        assertUnreachable(call(.onFakeHttp(plain), Calls.device(plain, token)), "plain HTTP in a release build")
        let far = "http://classbeat.test"
        assertUnreachable(call(.onFakeHttp(far, allowLoopbackHttp: true), Calls.device(far, token)), "plain HTTP past this machine")
        XCTAssertEqual(FakeHttp.seen.count, 0)
        // A debug build may call a backend on this machine.
        assertHttp(call(.onFakeHttp(plain, allowLoopbackHttp: true), Calls.device(plain, token)), 200, [:] as NSDictionary)
        XCTAssertEqual(FakeHttp.seen.count, 1)
    }

    /// The certificate and host checks stay the system's: the delegate has no challenge method, so
    /// it is never asked. The redirect method shows the question can be answered yes.
    func testTheSystemDecidesOnTheCertificate() {
        let exchange = BackendExchange(cap: 1) { _ in }
        let session = "URL" + "Session:"
        XCTAssertTrue(exchange.responds(to: Selector((session + "task:willPerformHTTPRedirection:newRequest:completionHandler:"))))
        for name in ["didReceiveChallenge:completionHandler:", "task:didReceiveChallenge:completionHandler:"] {
            XCTAssertFalse(exchange.responds(to: Selector((session + name))), name)
        }
    }

    func testNoCookieIsKeptBetweenCalls() {
        FakeHttp.answer { _ in
            var reply = FakeHttp.Reply.json(200, "{}")
            reply.headers = ["Set-Cookie": "a=b; Path=/"]
            return reply
        }
        let transport = HttpsBackendTransport.onFakeHttp()
        for _ in 0..<2 { assertHttp(call(transport, Calls.device(origin, Secrets.token())), 200, [:] as NSDictionary) }
        XCTAssertEqual(FakeHttp.seen.count, 2)
        XCTAssertNil(FakeHttp.seen[1].header("Cookie"))
    }

    func testNoConnectionIsUnreachable() {
        FakeHttp.answer { _ in FakeHttp.Reply(fails: true) }
        assertUnreachable(call(.onFakeHttp(), Calls.device(origin, Secrets.token())))
    }

    func testRetryAfterIsWholeSecondsAtMostAnHour() {
        for (raw, expected) in [("0", 0), (" 7 ", 7), ("3601", 3600), ("99999", 3600)] {
            XCTAssertEqual(TransportContract.retryAfter(raw), expected, raw)
        }
        for raw in [nil, "", "-1", "1.5", "123456", "Wed, 21 Oct 2026 07:28:00 GMT", "7\n8", "\u{0667}"] {
            XCTAssertNil(TransportContract.retryAfter(raw), raw ?? "nil")
        }
    }

    func testABodyIsJsonInUtf8WithinTheLimit() {
        XCTAssertEqual(TransportContract.readBody(Data("{\"a\":1}".utf8), max: 7) as? NSObject, ["a": 1] as NSDictionary)
        let bad: [Data] = [Data(), Data("{\"a\":12}".utf8), Data("{} x".utf8), Data([0x22, 0xFF, 0x22]), Data([0x7B, 0, 0x7D, 0])]
        for data in bad { XCTAssertNil(TransportContract.readBody(data, max: 7), "\(data.count) bytes") }
    }

    /// The shell makes the real transport only for a build with a backend address.
    func testABuildWithNoAddressIsOffline() {
        XCTAssertTrue(ShellViewController.backendTransport(origin: nil, debug: true) is OfflineTransport)
        XCTAssertTrue(ShellViewController.backendTransport(origin: origin, debug: false) is HttpsBackendTransport)
    }
}
