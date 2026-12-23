import XCTest
@testable import App

// What changes while the classes are being read or stored (issue #1185): the phone unpaired, paired again,
// or its screen closed, before the work is done and between the work and its answer. Nothing of an earlier
// account or a closed screen is ever given, and no write comes after a wipe.
final class ClassWorkTests: XCTestCase {
    private typealias F = FakeClasses

    /// Before the work is done, or once it is done and not yet answered.
    private enum When: CaseIterable { case before, between }
    private enum Change: CaseIterable { case unpaired, otherAccount, sameAccount, anotherId }

    private let tokenA = Secrets.token()
    private let tokenB = Secrets.token("C")
    private let alpha = FakeClasses.doc("Alpha of A")
    private let bravo = FakeClasses.doc("Bravo of B")
    private var approves = Accounts.b
    private var rig: ClassRig!

    override func tearDown() {
        rig?.base.remove()
        super.tearDown()
    }

    /// The account the token's classes belong to.
    private func holder(_ r: BackendRequest) -> String { r.token == tokenA ? Accounts.a : approves }

    private func route(_ r: BackendRequest) -> HttpAnswer {
        switch r.path {
        case "/api/pairing/start": return FakeBackend.answered(FakeBackend.startBody())
        case "/api/pairing/token": return FakeBackend.answered(FakeBackend.tokenBody(tokenB, email: "coach@example.test", accountId: approves))
        case "/api/player/device": return FakeBackend.answered(FakeBackend.deviceBody(holder(r)))
        default: break
        }
        if let after = F.after(r) {
            if after != 0 { return F.page(after, false) }
            return holder(r) == Accounts.a ? F.page(4, false, F.change(F.id(1), 2, alpha)) : F.page(9, false, F.change(F.id(3), 9, bravo))
        }
        return r.path.hasSuffix(F.id(1)) ? F.answer(F.id(1), alpha) : F.answer(F.id(3), bravo)
    }

    /// A phone paired as A, with A's class on it when `synced`, whose work is held from now on.
    private func start(synced: Bool = true) throws {
        rig?.base.remove()
        let record = PairingRecord(origin: FakeBackend.origin, token: tokenA, email: "coach@example.test", accountId: Accounts.a)
        rig = try ClassRig(FakeStore(record))
        rig.route = { [unowned self] r in self.route(r) }
        rig.launch()
        if synced { XCTAssertEqual(F.titles(rig.sync()), ["Alpha of A"]) }
        rig.work.holds = true
    }

    private func make(_ change: Change) {
        approves = change == .sameAccount ? Accounts.a : Accounts.b
        // The backend names another account for the same pairing.
        if change == .anotherId { return rig.pairing.checked(tokenA, .ok(name: "Phone", accountId: Accounts.b)) }
        rig.pairing.unpair()
        if change != .unpaired { rig.pair(tokenB) }
    }

    /// Does `change` at `when`, then everything left.
    private func pass(_ when: When, _ change: () -> Void) {
        if when == .between { rig.work.begin() }
        change()
        rig.work.finish()
    }

    func testAListAskedForBeforeThePairingChangedHasNothingOfTheEarlierOne() throws {
        for when in When.allCases {
            for change in Change.allCases {
                try start()
                var lists: [[String: Any]?] = []
                rig.intents.listClasses { lists.append($0) }
                XCTAssertEqual(lists.count, 0)
                pass(when) { make(change) }
                let label = "\(when) \(change)"
                XCTAssertEqual(lists.count, 1, label)
                XCTAssertEqual(lists.first.map { F.titles($0) }, [], label)
                XCTAssertEqual(lists.first.flatMap { F.status($0) }, change == .unpaired ? "unpaired" : "waiting", label)
                XCTAssertFalse(rig.base.holds(F.id(1)), label)
            }
        }
    }

    func testAClassAskedForBeforeThePairingChangedIsNotGiven() throws {
        for when in When.allCases {
            for change in Change.allCases {
                try start()
                var answers: [String] = []
                rig.intents.getClass(F.id(1)) { answers.append(RiderFixtures.written($0)) }
                pass(when) { make(change) }
                XCTAssertEqual(answers, [F.notFound], "\(when) \(change)")
            }
        }
    }

    /// Paired again with another account whose classes are here by the time of the answer: they are what is given.
    func testAListReadForTheEarlierAccountIsReadAnewForTheOneHeldNow() throws {
        try start()
        var lists: [[String: Any]?] = []
        rig.intents.listClasses { lists.append($0) }
        rig.work.begin()
        make(.otherAccount)
        let mine = try XCTUnwrap(rig.cache)
        _ = try mine.claim(Accounts.b)
        try mine.put(Accounts.b, F.id(3), F.hash(bravo), F.text(bravo))
        rig.work.finish()
        XCTAssertEqual(lists.map { F.titles($0) }, [["Bravo of B"]])
    }

    func testAClosedScreenIsNeverAnsweredAndChangesNothing() throws {
        for when in When.allCases {
            try start()
            rig.intents.listClasses { _ in XCTFail("the page is gone: \(when)") }
            rig.intents.getClass(F.id(1)) { _ in XCTFail("the page is gone: \(when)") }
            let before = rig.base.all()
            let intents = rig.intents
            pass(when) { intents?.close() }
            XCTAssertEqual(rig.base.all(), before)
        }
    }

    /// Lets a sync go `steps` pieces of work far, with their answers and the backend's.
    private func advance(_ steps: Int) {
        for _ in 0..<steps {
            rig.work.begin()
            rig.work.deliver()
            rig.backend.flush()
        }
    }

    /// A sync cut off at any piece of its work by a new pairing, of the same account or another: nothing of it
    /// is stored after the wipe, so the next sync brings every class.
    func testASyncCutOffAtAnyPieceOfItsWorkLeavesNothingToTheNextPairing() throws {
        for when in When.allCases {
            for change in [Change.otherAccount, .sameAccount] {
                for steps in 0..<5 {
                    try start(synced: false)
                    let label = "\(when) \(change) after \(steps)"
                    var words: [String?] = []
                    rig.intents.syncNow { words.append(F.status($0)) }
                    advance(steps)
                    pass(when) { make(change) }
                    rig.backend.flush()
                    rig.work.finish()
                    XCTAssertFalse(words.contains("expired"), label)
                    rig.work.holds = false
                    XCTAssertEqual(F.titles(rig.list()), [], label)
                    let list = rig.sync()
                    XCTAssertEqual(F.titles(list), [change == .sameAccount ? "Alpha of A" : "Bravo of B"], label)
                    XCTAssertEqual(F.status(list), "synced", label)
                }
            }
        }
    }

    func testAScreenClosedDuringASyncStoresNothingAfterItHasClosed() throws {
        for steps in 0..<5 {
            try start(synced: false)
            var asked = 0
            rig.intents.syncNow { _ in asked += 1 }
            advance(steps)
            let ended = asked
            rig.intents.close()
            let before = rig.base.all()
            advance(5)
            XCTAssertEqual(rig.base.all(), before, "after \(steps)")
            XCTAssertEqual(asked, ended, "after \(steps)")
        }
    }

    /// The word is never newer than the classes it stands with.
    func testAListAskedForDuringASyncIsNotCalledUpToDate() throws {
        try start(synced: false)
        var words: [String?] = []
        rig.intents.syncNow { words.append(F.status($0)) }
        rig.intents.listClasses { words.append(F.status($0)) }
        advance(8)
        XCTAssertEqual(words, ["syncing", "synced"])
    }
}
