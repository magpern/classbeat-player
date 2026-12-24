import XCTest
@testable import App

// The phone paired again with another account (issues #1132 and #1133), as Android's AccountChangeTest:
// nothing the first account cached is ever served under the second, wherever the app stopped in between. The
// real pairing, sync, intents and file cache, over a fake backend.
final class AccountChangeTests: XCTestCase {
    override class func setUp() { super.setUp(); PageWatch.start(); PageWatch.look("start") }
    private typealias F = FakeClasses

    /// An account as the backend answers it: what is shown, and what tells it apart.
    private struct Who {
        let email: String?
        let id: String
    }

    private static let coach = Who(email: "coach@example.test", id: Accounts.a)
    private static let second = Who(email: "other@example.test", id: Accounts.b)

    private let tokenA = Secrets.token()
    private let tokenB = Secrets.token("C")
    private let alpha = FakeClasses.doc("Alpha of A")
    private let bravo = FakeClasses.doc("Bravo of B")
    private var rig: ClassRig!
    /// Who approves the next pairing, and whether the class calls reach the backend.
    private var approves = AccountChangeTests.second
    private var online = true

    override func tearDown() {
        rig?.base.remove()
        super.tearDown()
    }

    /// A paired and synced phone of `email`'s, on an empty folder.
    private func synced(_ email: String? = AccountChangeTests.coach.email, line: UInt = #line) throws {
        rig?.base.remove()
        let store = FakeStore(PairingRecord(origin: FakeBackend.origin, token: tokenA, email: email, accountId: Accounts.a))
        rig = try ClassRig(store)
        rig.route = { [unowned self] request in self.route(request) }
        online = true
        rig.launch()
        let first = rig.sync()
        XCTAssertEqual(F.titles(first), ["Alpha of A"], line: line)
        XCTAssertEqual(F.incomplete(first), true, line: line)
    }

    /// Account A: one class kept, one it could not check, cursor 4. Account B: one class of its own.
    private func route(_ r: BackendRequest) -> HttpAnswer {
        switch r.path {
        case "/api/pairing/start": return FakeBackend.answered(FakeBackend.startBody())
        case "/api/pairing/token":
            return FakeBackend.answered(FakeBackend.tokenBody(tokenB, email: approves.email ?? NSNull(), accountId: approves.id))
        case "/api/player/device": return FakeBackend.answered(FakeBackend.deviceBody(r.token == tokenA ? Accounts.a : approves.id))
        default: break
        }
        if !online { return .unreachable }
        if let after = F.after(r) {
            if after != 0 { return F.page(after, false) }
            return r.token == tokenA ? F.page(4, false, F.change(F.id(1), 2, alpha), F.change(F.id(2), 4, bravo)) : F.page(9, false, F.change(F.id(3), 9, bravo))
        }
        if r.path.hasSuffix(F.id(1)) { return F.answer(F.id(1), alpha) }
        if r.path.hasSuffix(F.id(2)) { return F.answer(F.id(2), alpha, hash: F.hash(bravo)) }
        return F.answer(F.id(3), bravo)
    }

    /// The pairing has run out, as the next sync hears.
    private func expire(line: UInt = #line) {
        rig.backend.expired = [tokenA]
        XCTAssertEqual(F.status(rig.sync()), "expired", line: line)
    }

    private func pairAs(_ who: Who, line: UInt = #line) {
        approves = who
        rig.pair(tokenB, line: line)
    }

    private func nothingOfA(_ list: [String: Any]?, line: UInt = #line) {
        XCTAssertNotNil(list, line: line)
        XCTAssertFalse(RiderFixtures.written(list).contains("of A"), line: line)
        XCTAssertNil(F.incomplete(list), line: line)
        XCTAssertEqual(RiderFixtures.written(rig.get(F.id(1))), F.notFound, line: line)
    }

    /// Offline, then online: B sees nothing of A, and its first sync starts at 0, not at A's cursor.
    private func onlyB(line: UInt = #line) {
        online = false
        let first = rig.list()
        nothingOfA(first, line: line)
        XCTAssertEqual(F.titles(first), [], line: line)
        nothingOfA(rig.sync(), line: line)
        online = true
        rig.backend.requests = []
        let synced = rig.sync()
        XCTAssertEqual(rig.backend.requests.first.flatMap { F.after($0) }, 0, line: line)
        XCTAssertEqual(F.titles(synced), ["Bravo of B"], line: line)
        XCTAssertEqual(F.status(synced), "synced", line: line)
        nothingOfA(synced, line: line)
        rig.launch()
        XCTAssertEqual(F.titles(rig.list()), ["Bravo of B"], line: line)
    }

    func testPairedAgainWithAnotherAccountNothingOfTheFirstIsServedOfflineOrOnline() throws {
        try synced()
        expire()
        pairAs(Self.second)
        XCTAssertEqual(F.status(rig.list()), "waiting", "the last sync's word was A's")
        onlyB()
    }

    func testTheFirstThingAskedForUnderTheOtherAccountMayBeAClassOrASync() throws {
        try synced()
        expire()
        pairAs(Self.second)
        XCTAssertEqual(RiderFixtures.written(rig.get(F.id(1))), F.notFound)
        onlyB()

        try synced()
        expire()
        pairAs(Self.second)
        rig.backend.requests = []
        XCTAssertEqual(F.titles(rig.sync()), ["Bravo of B"])
        XCTAssertEqual(rig.backend.requests.first.flatMap { F.after($0) }, 0)
    }

    func testPairedAgainWithTheSameAccountItsClassesCuesAndCursorAreKept() throws {
        try synced()
        expire()
        // While the code waits, the expired pairing is still the one held.
        rig.pairing.begin()
        rig.backend.flush()
        guard case .waiting = rig.pairing.view() else { return XCTFail("no code") }
        XCTAssertEqual(F.titles(rig.list()), ["Alpha of A"])
        rig.pairing.cancel()
        rig.ports.timers = []

        pairAs(Self.coach)
        online = false
        let kept = rig.sync()
        XCTAssertEqual(F.titles(kept), ["Alpha of A"])
        XCTAssertEqual(F.incomplete(kept), true)
        XCTAssertEqual(F.document(rig.get(F.id(1))), F.text(alpha))
        online = true
        rig.backend.requests = []
        XCTAssertEqual(F.incomplete(rig.sync()), true)
        XCTAssertEqual(rig.backend.requests.first.flatMap { F.after($0) }, 4)
        rig.launch()
        XCTAssertEqual(F.titles(rig.list()), ["Alpha of A"])
    }

    func testTwoAccountsWithTheSameEmailOrWithNoneNeverShareACache() throws {
        for email in [Self.coach.email, nil] {
            try synced(email)
            expire()
            pairAs(Who(email: email, id: Accounts.b))
            XCTAssertEqual(rig.pairing.view(), .paired(email: email, deviceName: nil, expired: false, notice: nil), "the email is for display only")
            XCTAssertEqual(F.status(rig.list()), "waiting")
            onlyB()
        }
    }

    func testOneAccountWhoseEmailChangedKeepsItsClasses() throws {
        try synced()
        expire()
        pairAs(Who(email: "renamed@example.test", id: Accounts.a))
        XCTAssertEqual(rig.pairing.view(), .paired(email: "renamed@example.test", deviceName: nil, expired: false, notice: nil))
        online = false
        XCTAssertEqual(F.titles(rig.sync()), ["Alpha of A"])
    }

    func testTheAppStoppingAfterTheNewPairingWasSavedLeavesNothingOfTheFirst() throws {
        try synced()
        expire()
        pairAs(Self.second)
        rig.launch()
        onlyB()
    }

    func testTheAppStoppingBetweenDeletingTheTokenAndClearingTheCacheLeavesNothingToServe() throws {
        try synced()
        rig.forgets = false
        rig.intents.unpair()
        XCTAssertNil(rig.store.text)
        XCTAssertTrue(rig.base.holds(F.id(1)))
        // Unpaired: nobody's classes are served, before and after a relaunch.
        nothingOfA(rig.list())
        rig.launch()
        nothingOfA(rig.list())
        nothingOfA(rig.sync())
        pairAs(Self.second)
        onlyB()
    }

    func testTheAppStoppingAtAnyFileOfTheWipeLeavesNothingToServe() throws {
        var stops = 0
        while stops < 20 {
            try synced()
            expire()
            pairAs(Self.second)
            rig.deletesLeft = stops
            nothingOfA(rig.list())
            let stopped = rig.stopped
            rig.recover()
            rig.launch()
            onlyB()
            if !stopped { break }
            stops += 1
        }
        XCTAssertEqual(stops, 4, "the state file, the class, its row and its folder")
    }

    func testAWipeThatFailsServesNothingAsksNothingAndIsTriedAgain() throws {
        try synced()
        expire()
        pairAs(Self.second)
        rig.backend.requests = []
        rig.deletesLeft = 0
        for answer in [rig.list(), rig.sync(), rig.list()] {
            nothingOfA(answer)
            XCTAssertEqual(F.status(answer), "unavailable")
        }
        XCTAssertEqual(rig.backend.requests.count, 0)
        XCTAssertTrue(rig.base.holds(F.id(1)))
        rig.recover()
        onlyB()
    }

    func testACacheWithNoAccountOrAnotherKindOfKeyIsWipedOnceAndFetchedAgain() throws {
        try synced()
        for old in ["4\n" + F.id(2), String(repeating: "7b", count: 32) + "\n4\n" + F.id(2)] {
            try rig.base.plant(rig.base.state, Array(old.utf8))
            rig.launch()
            nothingOfA(rig.list())
            XCTAssertFalse(rig.base.holds(F.id(1)))
            rig.backend.requests = []
            XCTAssertEqual(F.titles(rig.sync()), ["Alpha of A"])
            XCTAssertEqual(rig.backend.requests.first.flatMap { F.after($0) }, 0)
            // Once: the next start keeps what was fetched, and goes on from its cursor.
            rig.launch()
            XCTAssertEqual(F.titles(rig.list()), ["Alpha of A"])
            rig.backend.requests = []
            _ = rig.sync()
            XCTAssertEqual(rig.backend.requests.first.flatMap { F.after($0) }, 4)
        }
    }
}
