// Rider mode's real transport (issue #1144, ADR 0016 section 4): the join is one of the fixed backend
// calls (Calls.liveJoin), and each live link runs on one RiderPipe, which carries text and decides
// nothing. What a link does with it is here: when it counts as open, lost or quiet, and what the
// session hears. Pure: no import at all; the network is in BackendTransport.swift and
// RiderSocket.swift. It keeps the contract of RiderTransport.swift. Every method runs on the main thread.
final class LiveRiderTransport: RiderTransport {
    private let origin: String
    private let calls: BackendTransport
    private let later: (Int, @escaping () -> Void) -> Void
    private let pipe: () -> RiderPipe

    /// `later` runs something after so many milliseconds; `pipe` makes a new pipe for each link.
    init(origin: String, calls: BackendTransport, later: @escaping (Int, @escaping () -> Void) -> Void, pipe: @escaping () -> RiderPipe) {
        self.origin = origin
        self.calls = calls
        self.later = later
        self.pipe = pipe
    }

    func join(_ session: String, _ nickname: String, answer: @escaping (HttpAnswer) -> Void) {
        calls.call(Calls.liveJoin(origin, session, nickname), answer: answer)
    }

    func open(_ events: RiderLinkEvents) -> RiderLink {
        let link = LiveLink(events, pipe(), later)
        link.begin()
        return link
    }
}

/// One connection's bytes: the system's in the app (RiderSocket.swift), a fake in the tests. It is
/// used once.
protocol RiderPipe: AnyObject {
    /// Starts to connect, for `events`, which hears of it only later. False when this build may not:
    /// then nothing was started and nothing follows.
    func start(_ events: RiderPipeEvents) -> Bool

    /// Puts out one text frame.
    func transmit(_ text: String)

    /// Closes it, whatever it was doing; no event follows.
    func stop()
}

/// What a pipe tells its link.
protocol RiderPipeEvents: AnyObject {
    /// It is connected.
    func up()

    /// A frame came: its text, or nil when it was not text.
    func came(_ text: String?)

    /// Nothing more can be read. The end, with its code, should follow.
    func broken()

    /// It is over, with the code it closed with, or any other number for none.
    func over(_ code: Int)
}

/// One live link on its pipe. Its events hear of its end once, and nothing after `close`.
final class LiveLink: RiderLink, RiderPipeEvents {
    /// While the instructor is in, a state comes at least every 2 s (ADR 0007 section 8): a link that
    /// brings nothing for this long is lost, though nothing said so, as on the web page
    /// (web/src/rider/app.ts).
    static let quietMs = 10_000
    /// How long a link that cannot be read any more waits for its close code.
    static let codeWaitMs = 1000

    /// Nil once the link is over.
    private var events: RiderLinkEvents?
    private let pipe: RiderPipe
    private let later: (Int, @escaping () -> Void) -> Void
    private var isUp = false
    private var hostIn = true
    /// Counts the frames, so that a wait can tell whether one came meanwhile.
    private var heard = 0

    init(_ events: RiderLinkEvents, _ pipe: RiderPipe, _ later: @escaping (Int, @escaping () -> Void) -> Void) {
        self.events = events
        self.pipe = pipe
        self.later = later
    }

    /// Connects, within the time every backend call has.
    fileprivate func begin() {
        if !pipe.start(self) { return lose(after: 0) }
        later(TransportContract.timeoutMs) { [weak self] in
            if self?.isUp == false { self?.end(RiderClose.lost) }
        }
    }

    func transmit(_ text: String) {
        if isUp && events != nil { pipe.transmit(text) }
    }

    func close() {
        events = nil
        pipe.stop()
    }

    func up() {
        if isUp { return }
        isUp = true
        expect()
        events?.opened()
    }

    /// A frame that is not text is no message, and says nothing.
    func came(_ text: String?) {
        guard isUp, let text = text else { return }
        heard += 1
        hostIn = RiderWire.hostIn(text) ?? hostIn
        expect()
        events?.text(text)
    }

    func broken() {
        lose(after: Self.codeWaitMs)
    }

    func over(_ code: Int) {
        end((1000...4999).contains(code) ? code : RiderClose.lost)
    }

    /// Waits for the next frame, while there should be one: with the instructor away there need not be.
    private func expect() {
        if !hostIn { return }
        let before = heard
        later(Self.quietMs) { [weak self] in
            if self?.heard == before { self?.end(RiderClose.lost) }
        }
    }

    private func lose(after ms: Int) {
        later(ms) { [weak self] in self?.end(RiderClose.lost) }
    }

    private func end(_ code: Int) {
        guard let events = events else { return }
        close()
        events.closed(code)
    }
}
