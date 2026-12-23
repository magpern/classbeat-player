import XCTest
@testable import App

// The phone paired again (issue #1133), as Android's PairedAgainInFlightTest and ExpiredThenPairedAgainTest,
// seen by the page: the list's word belongs to the pairing it came from, so the page never reads "expired"
// for a pairing that is valid, and nothing of a sync still running for the first one is kept.
final class PairedAgainTests: XCTestCase {
    private typealias F = FakeClasses

    private enum Change: CaseIterable { case sameAccount, otherAccount, unpairThenPair }

    /// Holds the first pairing's class calls (all of them, or only a class request) until `release`.
    private final class Gate: BackendTransport {
        private let backend: FakeBackend
        private let onlyClass: Bool
        private var held: [(BackendRequest, (HttpAnswer) -> Void)] = []

        init(_ backend: FakeBackend, onlyClass: Bool) {
            self.backend = backend
            self.onlyClass = onlyClass
        }

        func call(_ request: BackendRequest, answer: @escaping (HttpAnswer) -> Void) {
            let mine = request.token == Secrets.token() && request.path != "/api/player/device" && (!onlyClass || F.after(request) == nil)
            if mine { held.append((request, answer)) } else { backend.call(request, answer: answer) }
        }

        func release() {
            held.forEach { backend.call($0.0, answer: $0.1) }
            held = []
            backend.flush()
        }
    }

    private let tokenA = Secrets.token()
    private let tokenB = Secrets.token("C")
    private let alpha = FakeClasses.doc("Alpha of A")
    private let bravo = FakeClasses.doc("Bravo of B")
    private var approves = Accounts.a
    private var online = true
    private var rig: ClassRig!

    override func tearDown() {
        rig?.base.remove()
        super.tearDown()
    }

    private var storeA: FakeStore {
        FakeStore(PairingRecord(origin: FakeBackend.origin, token: tokenA, email: "a@example.test", accountId: Accounts.a))
    }

    /// Every account here has the same email: only the id tells them apart.
    private func route(_ r: BackendRequest) -> HttpAnswer {
        switch r.path {
        case "/api/pairing/start": return FakeBackend.answered(FakeBackend.startBody())
        case "/api/pairing/token": return FakeBackend.answered(FakeBackend.tokenBody(tokenB, email: "a@example.test", accountId: approves))
        case "/api/player/device": return FakeBackend.answered(FakeBackend.deviceBody(r.token == tokenA ? Accounts.a : approves))
        default: break
        }
        if !online { return .unreachable }
        if let after = F.after(r) {
            if after != 0 { return F.page(after, false) }
            return r.token == tokenA ? F.page(4, false, F.change(F.id(1), 2, alpha)) : F.page(9, false, F.change(F.id(3), 9, bravo))
        }
        return r.path.hasSuffix(F.id(1)) ? F.answer(F.id(1), alpha) : F.answer(F.id(3), bravo)
    }

    private func inFlight(_ change: Change, onlyClass: Bool, newSync: Bool, oldFirst: Bool) throws {
        let label = "\(change) onlyClass=\(onlyClass) newSync=\(newSync) oldFirst=\(oldFirst)"
        approves = change == .sameAccount ? Accounts.a : Accounts.b
        let backend = FakeBackend(), ports = FakePorts(), cache = MemoryCache()
        backend.route = { [unowned self] in self.route($0) }
        ports.forgets = { try? cache.clear() }
        let gate = Gate(backend, onlyClass: onlyClass)
        let pairing = PairingService(
            origin: FakeBackend.origin, allowLoopbackHttp: false, version: "1.0.0", transport: gate, store: storeA, ports: ports
        )
        let intents = InstructorIntents(pairing: pairing, cache: cache, transport: gate, work: HeldWork())
        pairing.load()
        backend.flush()

        var words: [String?] = []
        let heard: ClassReply = { words.append(F.status($0)) }
        intents.syncNow(heard)
        backend.flush() // the list answer arrives; with onlyClass the class request is then held
        // "Pair again" is offered once the pairing ran out; else the phone is unpaired first.
        if change == .unpairThenPair { pairing.unpair() } else { pairing.refused(.expired) }
        pairing.begin()
        backend.flush()
        ports.fireNext()
        backend.flush()
        XCTAssertEqual(pairing.credential()?.token, tokenB, label)
        intents.listClasses(heard)
        if oldFirst { gate.release() }
        if newSync { intents.syncNow(heard) }
        backend.flush()
        if !oldFirst { gate.release() }
        intents.listClasses(heard)

        XCTAssertFalse(words.contains("expired"), "\(label): \(words)")
        XCTAssertNil(cache.docs[F.id(1)], label)
        XCTAssertEqual(words.last, newSync ? "synced" : "waiting", label)
        if newSync { XCTAssertEqual(Array(cache.docs.keys), [F.id(3)], label) }
    }

    func testPairedAgainDuringASyncThePageNeverReadsExpired() throws {
        for change in Change.allCases {
            for bits in 0..<8 { try inFlight(change, onlyClass: bits & 1 != 0, newSync: bits & 2 != 0, oldFirst: bits & 4 != 0) }
        }
    }

    // The pairing ran out and its sync ended "expired" before the phone is paired again.

    private func expired(line: UInt = #line) throws {
        rig?.base.remove()
        rig = try ClassRig(storeA)
        rig.route = { [unowned self] r in self.route(r) }
        online = true
        rig.launch()
        XCTAssertEqual(F.status(rig.sync()), "synced", line: line)
        rig.backend.expired = [tokenA]
        XCTAssertEqual(F.status(rig.sync()), "expired", line: line)
    }

    private func check(_ account: String, unpairFirst: Bool = false, offline: Bool, kept: [String], after: [String], line: UInt = #line) throws {
        try expired(line: line)
        approves = account
        if unpairFirst { rig.pairing.unpair() }
        rig.pair(tokenB, line: line)
        let first = rig.list()
        XCTAssertEqual(F.status(first), "waiting", line: line)
        XCTAssertEqual(F.titles(first), kept, line: line)
        online = !offline
        var during: [String: Any]?
        rig.intents.syncNow { during = $0 }
        XCTAssertEqual(F.status(rig.list()), "syncing", line: line)
        rig.backend.flush()
        XCTAssertEqual(F.status(during), offline ? "offline" : "synced", line: line)
        XCTAssertEqual(F.titles(during), after, line: line)
    }

    func testTheSameAccountPairedAgainAfterExpiringStartsAtWaitingItsClassesKept() throws {
        try check(Accounts.a, offline: false, kept: ["Alpha of A"], after: ["Alpha of A"])
        try check(Accounts.a, offline: true, kept: ["Alpha of A"], after: ["Alpha of A"])
    }

    func testAnotherAccountAfterExpiringStartsAtWaitingWithNoneOfTheFirstsClasses() throws {
        try check(Accounts.b, offline: false, kept: [], after: ["Bravo of B"])
        try check(Accounts.b, offline: true, kept: [], after: [])
    }

    func testUnpairedThenPairedAgainStartsAtWaiting() throws {
        try check(Accounts.a, unpairFirst: true, offline: false, kept: [], after: ["Bravo of B"])
    }

    func testACancelledPairAgainKeepsTheStateExpiredAlsoInASecondOne() throws {
        try expired()
        rig.pairing.begin()
        rig.backend.flush()
        XCTAssertEqual(F.status(rig.list()), "expired")
        rig.pairing.cancel()
        XCTAssertEqual(F.status(rig.list()), "expired")
        rig.pairing.begin()
        rig.backend.flush()
        XCTAssertEqual(F.status(rig.list()), "expired")
        XCTAssertEqual(F.titles(rig.list()), ["Alpha of A"])
    }
}
