import XCTest
@testable import App

/// A pipe in memory: the test says what comes and reads what goes out. Nothing here reaches a network.
final class FakePipe: RiderPipe {
    let starts: Bool
    private(set) weak var events: RiderPipeEvents?
    private(set) var sent: [String] = []
    private(set) var stops = 0

    init(starts: Bool = true) {
        self.starts = starts
    }

    func start(_ events: RiderPipeEvents) -> Bool {
        self.events = events
        return starts
    }

    func transmit(_ text: String) {
        sent.append(text)
    }

    func stop() {
        stops += 1
    }
}

/// Rider mode's real transport (issue #1144) under the real session, against the fake backend, a pipe
/// in memory and a clock moved by hand: joining, following, leaving, and every way a link is lost.
final class LiveRiderTransportTests: XCTestCase {
    private let origin = FakeBackend.origin
    private let token = RiderFixtures.token
    private var backend: FakeBackend!
    private var pipes: [FakePipe] = []
    private var pipesStart = true
    private var time = 0
    private var timers: [(at: Int, run: () -> Void)] = []
    private var session: RiderSession!
    /// Every answer and event the page was given, written out, or "refused".
    private var toPage: [String] = []

    override func setUp() {
        super.setUp()
        backend = FakeBackend()
        pipes = []
        pipesStart = true
        time = 0
        timers = []
        toPage = []
        let transport = LiveRiderTransport(
            origin: origin, calls: backend, later: { [unowned self] ms, run in self.timers.append((self.time + ms, run)) },
            pipe: { [unowned self] in
                self.pipes.append(FakePipe(starts: self.pipesStart))
                return self.pipes.last!
            }
        )
        session = RiderSession(transport: transport)
    }

    private func reply(_ data: [String: Any]?) {
        toPage.append(RiderFixtures.written(data))
    }

    /// Time goes on; what was due runs, in order.
    private func pass(_ ms: Int) {
        let until = time + ms
        while let next = timers.filter({ $0.at <= until }).min(by: { $0.at < $1.at }) {
            timers.remove(at: timers.firstIndex { $0.at == next.at }!)
            time = next.at
            next.run()
        }
        time = until
    }

    private func join() {
        session.join("KXPD-RMTB", "Sam", reply)
        backend.answerNext(RiderFixtures.joinedAnswer)
        XCTAssertTrue(session.joined)
    }

    /// Opens a link and connects it.
    private func connected() -> FakePipe {
        session.open(reply)
        let pipe = pipes.last!
        pipe.events?.up()
        return pipe
    }

    /// The events the page was given since the last time, with those that waited.
    private func events() -> [String] {
        for _ in 0..<(RiderSession.maxQueued + 1) {
            session.receive(reply)
            if toPage.last == "refused" { break }
        }
        let read = toPage.filter { $0.contains(#""kind":"#) }
        toPage = []
        return read
    }

    private var hello: [String] { [RiderWire.hello(token) ?? ""] }

    private func closed(_ code: Int) -> String { #"{"code":\#(code),"kind":"closed"}"# }

    // Joining.

    func testAJoinIsTheContractsCallWithTheCodeAndTheNicknameAndNoToken() throws {
        session.join("KXPD-RMTB", "Sam", reply)
        XCTAssertEqual(backend.requests.count, 1)
        let request = backend.requests[0]
        XCTAssertEqual(request.method, .post)
        XCTAssertEqual(request.path, "/api/live/join")
        XCTAssertEqual(request.body, ["session": "KXPD-RMTB", "nickname": "Sam"])
        XCTAssertNil(request.token)
        XCTAssertFalse("\(request)".contains("KXPD") || "\(request)".contains("Sam"))
        XCTAssertEqual(toPage, [], "answered only when the backend has")
        backend.answerNext(RiderFixtures.joinedAnswer)
        XCTAssertEqual(toPage, [#"{"result":"joined"}"#])
        XCTAssertEqual(pipes.count, 0, "nothing connects before the page asks")
    }

    func testAJoinRefusedOrUnreachableJoinsNothing() {
        session.join("KXPD-RMTB", "Sam", reply)
        backend.answerNext(.http(status: 403, body: ["error": "cannot_join"], retryAfterS: nil))
        session.join("KXPD-RMTB", "Sam", reply)
        backend.answerNext(.unreachable)
        XCTAssertEqual(toPage, [#"{"body":{"error":"cannot_join"},"result":"answer","status":403}"#, #"{"result":"unreachable"}"#])
        XCTAssertFalse(session.joined)
    }

    func testTheLiveAddressIsTheBackendsOwnAndHoldsNothingElse() {
        XCTAssertEqual(Calls.liveAddress("https://classbeat.test:8443"), "wss://classbeat.test:8443/api/live/ws")
        XCTAssertEqual(Calls.liveAddress("http://localhost:8000"), "ws://localhost:8000/api/live/ws")
        for other in ["", "classbeat.test", "ftp://classbeat.test", "wss://classbeat.test"] { XCTAssertNil(Calls.liveAddress(other), other) }
        XCTAssertTrue(Calls.allowed(.post, "/api/live/join", withToken: false))
        XCTAssertFalse(Calls.allowed(.post, "/api/live/join", withToken: true))
        XCTAssertFalse(Calls.allowed(.get, "/api/live/join", withToken: false))
        for path in ["/api/live/sessions", "/api/live/control", "/api/live/controller", "/api/live/ws"] {
            XCTAssertFalse(Calls.allowed(.post, path, withToken: false), path)
        }
    }

    // Following.

    func testARiderFollowsAClassAndHelloIsAllThatGoesOut() throws {
        join()
        session.open(reply)
        let pipe = pipes[0]
        XCTAssertEqual(pipe.sent, [], "nothing goes out before it is connected")
        pipe.events?.up()
        pipe.events?.up()
        XCTAssertEqual(pipe.sent, hello)
        let frames = ["welcome-rider/host-in.json", "host-status/connected.json", "rider-state/running-three-coming.json", "ended/host-ended.json"].map(RiderExamples.text)
        for frame in frames { pipe.events?.came(frame) }
        XCTAssertEqual(pipe.sent.count, 1)
        let read = try events().map { try XCTUnwrap(RiderFixtures.object($0)) }
        XCTAssertEqual(read.map { $0["kind"] as? String }, ["opened", "frame", "frame", "frame", "frame"])
        XCTAssertEqual(read.compactMap { $0["text"] as? String }, frames)
        // The class ended: the token is gone and the connection closed.
        XCTAssertFalse(session.joined)
        XCTAssertEqual(pipe.stops, 1)
    }

    func testAMessageThatIsMalformedTooLongOrNotForARiderNeverReachesThePage() {
        join()
        let pipe = connected()
        let long = String(repeating: "x", count: RiderWire.maxFrameChars)
        let bad: [String?] = [
            nil, "", "x", "null", "[]", "{", #"{"v":1}"#, #"{"type":"ended"}"#, #"{"v":2,"type":"ended","reason":"host_ended"}"#,
            #"{"v":1,"type":"welcome","role":"host"}"#, #"{"v":1,"type":"host_status","connected":true,"pad":"\#(long)"}"#,
        ]
        for text in bad { pipe.events?.came(text) }
        for row in RiderExamples.all where !row.toRider { pipe.events?.came(row.text) }
        XCTAssertEqual(events(), [#"{"kind":"opened"}"#])
        XCTAssertTrue(session.joined)
        XCTAssertEqual(pipe.stops, 0)
    }

    // Leaving.

    func testLeavingClosesTheConnectionAndNothingIsHeardAfterIt() {
        join()
        let pipe = connected()
        let link = pipe.events
        session.leave(reply)
        XCTAssertEqual(pipe.stops, 1)
        XCTAssertFalse(session.joined)
        link?.came(RiderExamples.text("host-status/connected.json"))
        link?.over(4403)
        pass(60_000)
        XCTAssertEqual(events(), [])
        XCTAssertEqual(pipe.sent.count, 1)
    }

    func testLeavingWhileItStillConnectsClosesItToo() {
        join()
        session.open(reply)
        let link = pipes[0].events
        session.leave(reply)
        link?.up()
        XCTAssertEqual(pipes[0].stops, 1)
        XCTAssertEqual(pipes[0].sent, [])
    }

    // A lost connection. The page waits and opens again (src/rider/link.ts), with the same token.

    func testALostConnectionKeepsTheTokenAndTheNextOneSaysHelloAgain() {
        join()
        let first = connected()
        let link = first.events
        link?.over(0)
        XCTAssertEqual(events(), [#"{"kind":"opened"}"#, closed(RiderClose.lost)])
        XCTAssertTrue(session.joined)
        XCTAssertEqual(first.stops, 1)
        let second = connected()
        XCTAssertFalse(first === second)
        XCTAssertEqual(second.sent, hello)
        // The first one's late words go nowhere.
        link?.over(4401)
        XCTAssertEqual(events(), [#"{"kind":"opened"}"#])
        XCTAssertTrue(session.joined)
    }

    func testACloseCodeIsPassedOnAndAFinalOneEndsTheClass() {
        for (code, told, stays) in [(1009, 1009, true), (999, RiderClose.lost, true), (5000, RiderClose.lost, true), (4401, 4401, false), (4403, 4403, false), (4409, 4409, false)] {
            if !session.joined { join() }
            let pipe = connected()
            pipe.events?.broken()
            pipe.events?.over(code)
            pipe.events?.over(0)
            XCTAssertEqual(events(), [#"{"kind":"opened"}"#, closed(told)], "\(code)")
            XCTAssertEqual(session.joined, stays, "\(code)")
            pass(60_000)
            XCTAssertEqual(events(), [], "\(code)")
        }
    }

    func testAConnectionThatCannotBeReadAndGivesNoCodeIsLostSoonAfter() {
        join()
        let pipe = connected()
        pipe.events?.broken()
        pass(LiveLink.codeWaitMs - 1)
        XCTAssertEqual(pipe.stops, 0)
        pass(1)
        XCTAssertEqual(pipe.stops, 1)
        XCTAssertEqual(events(), [#"{"kind":"opened"}"#, closed(RiderClose.lost)])
    }

    func testAConnectionThatDoesNotOpenIsGivenUpAfterTenSeconds() {
        join()
        session.open(reply)
        pass(9999)
        XCTAssertEqual(pipes[0].stops, 0)
        pass(1)
        XCTAssertEqual(pipes[0].stops, 1)
        XCTAssertEqual(events(), [closed(RiderClose.lost)])
        XCTAssertTrue(session.joined)
    }

    func testAPipeThatMayNotStartIsALostLinkToldLater() {
        pipesStart = false
        join()
        toPage = []
        session.open(reply)
        XCTAssertEqual(toPage, [#"{"result":"opening"}"#])
        XCTAssertEqual(pipes[0].stops, 0)
        pass(0)
        XCTAssertEqual(events(), [closed(RiderClose.lost)])
    }

    func testAQuietConnectionIsLostOnlyWhileTheInstructorIsIn() {
        join()
        let pipe = connected()
        let away = RiderExamples.text("host-status/away.json")
        pipe.events?.came(RiderExamples.text("welcome-rider/host-in.json"))
        for _ in 0..<5 {
            pass(9000)
            pipe.events?.came(RiderExamples.text("host-status/connected.json"))
        }
        XCTAssertEqual(pipe.stops, 0)
        pipe.events?.came(away)
        pass(600_000)
        XCTAssertEqual(pipe.stops, 0, "with the instructor away nothing need come")
        pipe.events?.came(RiderExamples.text("host-status/connected.json"))
        pass(LiveLink.quietMs - 1)
        XCTAssertEqual(pipe.stops, 0)
        pass(1)
        XCTAssertEqual(pipe.stops, 1)
        XCTAssertEqual(events().last, closed(RiderClose.lost))
        XCTAssertTrue(session.joined)
    }

    func testAConnectionThatNeverSaysWelcomeIsLost() {
        join()
        let pipe = connected()
        pass(LiveLink.quietMs)
        XCTAssertEqual(pipe.stops, 1)
        XCTAssertEqual(events(), [#"{"kind":"opened"}"#, closed(RiderClose.lost)])
    }

    /// The shell connects rider mode only in a build with a backend address.
    func testABuildWithNoAddressKeepsRiderModeOffline() {
        XCTAssertTrue(ShellViewController.riderTransport(origin: nil, debug: true, calls: backend) is OfflineRiderTransport)
        XCTAssertTrue(ShellViewController.riderTransport(origin: origin, debug: false, calls: backend) is LiveRiderTransport)
    }
}
