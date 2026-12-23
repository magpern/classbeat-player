import XCTest
@testable import App

// A paired phone and its account's stable id (issue #1133, contract #1134), as Android's AccountIdTest:
// learned when it is not stored, missing or malformed (an older server), and answered differently from the
// one stored. The real pairing, sync, intents and file cache, over a fake backend.
final class AccountIdTests: XCTestCase {
    private typealias F = FakeClasses

    private let token = Secrets.token()
    private let alpha = FakeClasses.doc("Alpha")
    private var rig: ClassRig!
    /// What `GET /api/player/device` answers.
    private var device = FakeBackend.answered(FakeBackend.deviceBody())
    private var online = true

    /// As an earlier version stored it: no `account_id` key at all.
    private var oldRecord: String {
        String(decoding: F.text(["v": 1, "origin": FakeBackend.origin, "token": token, "email": "coach@example.test"]), as: UTF8.self)
    }

    override func setUpWithError() throws {
        try super.setUpWithError()
        try afresh()
    }

    override func tearDown() {
        rig.base.remove()
        super.tearDown()
    }

    /// An empty folder, and a pairing an earlier version made.
    private func afresh() throws {
        rig?.base.remove()
        rig = try ClassRig(FakeStore())
        rig.store.text = oldRecord
        rig.route = { [unowned self] r in
            if !self.online { return .unreachable }
            if r.path == "/api/player/device" { return self.device }
            guard let after = F.after(r) else { return F.answer(F.id(1), self.alpha) }
            return after == 0 ? F.page(4, false, F.change(F.id(1), 2, self.alpha)) : F.page(after, false)
        }
    }

    private func answers(_ id: Any?) { device = FakeBackend.answered(FakeBackend.deviceBody(id)) }

    /// Classes kept under a key that is no account's.
    private func oldCache() throws {
        try rig.base.plant(rig.base.file(F.id(1)), F.text(alpha))
        try rig.base.plant(rig.base.state, Array((String(repeating: "7b", count: 32) + "\n4\n" + F.id(2)).utf8))
    }

    private func nothing(_ answer: [String: Any]?, _ status: String, line: UInt = #line) {
        XCTAssertEqual(RiderFixtures.written(answer), F.empty(status), line: line)
        XCTAssertEqual(RiderFixtures.written(rig.get(F.id(1))), F.notFound, line: line)
    }

    func testAPhonePairedByAnEarlierVersionServesNothingUntilItKnowsItsAccountThenFetchesAgain() throws {
        try oldCache()
        rig.launch(flush: false)
        // Before any answer: the ordinary state while no sync runs.
        nothing(rig.list(), "waiting")
        XCTAssertEqual(F.titles(rig.sync()), ["Alpha"])
        XCTAssertEqual(F.status(rig.list()), "synced")
        XCTAssertEqual(rig.storedId, Accounts.a)
        // The old cursor was not adopted: the list was asked for from the start, once the id was known.
        XCTAssertEqual(rig.backend.requests.first?.path, "/api/player/device")
        XCTAssertTrue(rig.classCalls[0].contains("after=0"))
        // The next start knows the id, so it serves the classes offline too.
        online = false
        rig.launch()
        XCTAssertEqual(F.titles(rig.list()), ["Alpha"])
    }

    func testOfflineBeforeTheIdIsKnownNothingCachedIsServedOrStoredAndTheNextSyncAsksAgain() throws {
        try oldCache()
        online = false
        for _ in 0..<2 {
            rig.launch()
            nothing(rig.list(), "waiting")
            nothing(rig.sync(), "offline")
            nothing(rig.sync(), "offline")
            XCTAssertEqual(rig.classCalls, [], "only the device is asked for")
            XCTAssertNil(rig.storedId)
        }
        online = true
        XCTAssertEqual(F.titles(rig.sync()), ["Alpha"])
        XCTAssertEqual(rig.storedId, Accounts.a)
    }

    func testAnOlderServerOrAMalformedIdIsAnUnknownAccountAskedForAgainAtEachSync() {
        let bad: [Any?] = [
            nil, NSNull(), "", "coach@example.test", Accounts.a.uppercased(), Accounts.a + "\n", 7, [Accounts.a],
            "11111111-1111-1111-8111-111111111111",
        ]
        for id in bad {
            let label = "\(String(describing: id))"
            rig.store.text = oldRecord
            answers(id)
            rig.launch()
            for _ in 0..<2 {
                rig.backend.requests = []
                nothing(rig.sync(), "waiting")
                XCTAssertEqual(rig.backend.requests.map { $0.path }, ["/api/player/device"], label)
            }
            XCTAssertNil(rig.storedId, label)
            // The rest of the answer holds: the pairing stays, with its email and its device name.
            XCTAssertEqual(rig.pairing.view(), .paired(email: "coach@example.test", deviceName: "Phone", expired: false, notice: nil), label)
        }
        // The server is brought up to date while the app runs.
        answers(Accounts.a)
        XCTAssertEqual(F.titles(rig.sync()), ["Alpha"])
    }

    func testAnIdOnceStoredStaysWhenALaterAnswerHasNone() {
        rig.launch()
        _ = rig.sync()
        for id in [nil, "not-an-id"] {
            answers(id)
            rig.launch()
            XCTAssertEqual(F.titles(rig.list()), ["Alpha"])
            XCTAssertEqual(F.status(rig.sync()), "synced")
            XCTAssertEqual(rig.storedId, Accounts.a)
        }
    }

    func testAnotherIdForTheSameTokenWipesEverythingStoredAndIsKept() {
        rig.launch()
        _ = rig.sync()
        answers(Accounts.b)
        rig.launch(flush: false)
        XCTAssertEqual(F.titles(rig.list()), ["Alpha"])
        // A sync of the first id is running when the answer comes: it writes nothing more.
        nothing(rig.sync(), "waiting")
        XCTAssertEqual(rig.storedId, Accounts.b)
        XCTAssertFalse(rig.base.holds(F.id(1)))
        rig.backend.requests = []
        XCTAssertEqual(F.titles(rig.sync()), ["Alpha"])
        XCTAssertTrue(rig.classCalls[0].contains("after=0"), "from the start")
    }

    func testTheAppStoppingAnywhereInTheWipeAfterAnotherIdLeavesNothingOfTheFirstToServe() throws {
        for at in 0...2 {
            try afresh()
            answers(Accounts.a)
            rig.launch()
            XCTAssertEqual(F.titles(rig.sync()), ["Alpha"])
            answers(Accounts.b)
            rig.deletesLeft = at
            rig.launch()
            XCTAssertTrue(rig.stopped)
            rig.recover()
            online = false
            rig.launch()
            nothing(rig.list(), "waiting")
            online = true
        }
    }

    func testAnAnswerRefusedWhileAskingForTheIdEndsOrPausesThePairing() {
        // The start's own check finds no server, so the sync is the one that hears it.
        device = .unreachable
        rig.launch()
        device = FakeBackend.tokenExpired
        XCTAssertEqual(F.status(rig.sync()), "expired")
        nothing(rig.list(), "expired")
        device = .unreachable
        rig.launch()
        device = FakeBackend.error(401, "token_revoked")
        nothing(rig.sync(), "unpaired")
        XCTAssertNil(rig.store.text)
    }

    func testTheAppStoppingAnywhereInTheSwitchFromAnOldKeyLeavesNothingToServe() throws {
        var stops = 0
        while stops < 20 {
            try afresh()
            try oldCache()
            online = true
            rig.deletesLeft = stops
            rig.launch()
            XCTAssertEqual(F.titles(rig.list()), [])
            let stopped = rig.stopped
            // The id was kept before the first file went.
            XCTAssertEqual(rig.storedId, Accounts.a)
            rig.recover()
            online = false
            rig.launch()
            nothing(rig.list(), "waiting")
            online = true
            XCTAssertEqual(F.titles(rig.sync()), ["Alpha"])
            XCTAssertTrue(rig.classCalls[0].contains("after=0"))
            if !stopped { break }
            stops += 1
        }
        XCTAssertEqual(stops, 3, "the state file, the class and its folder")
    }

    func testAnIdTheStoreCannotKeepIsUsedForThisRunAndLearnedAgainAtTheNextStart() {
        rig.store.saves = false
        rig.launch()
        XCTAssertEqual(F.titles(rig.sync()), ["Alpha"])
        XCTAssertEqual(rig.store.text, oldRecord, "the pairing is not lost")
        online = false
        rig.launch()
        nothing(rig.list(), "waiting")
        online = true
        rig.store.saves = true
        XCTAssertEqual(F.titles(rig.sync()), ["Alpha"])
        XCTAssertEqual(rig.storedId, Accounts.a)
    }

    func testNoAnswerToThePageNoViewAndNoRecordsWordsHoldTheId() {
        rig.launch()
        let first = rig.sync()
        let holder = rig.pairing.holder
        XCTAssertEqual(holder?.accountId, Accounts.a)
        var said = [RiderFixtures.written(first), RiderFixtures.written(rig.list()), "\(rig.pairing.view())", "\(rig.pairing.state)", "\(String(describing: holder))"]
        said.append(String(reflecting: rig.pairing.state))
        said.append("\(PairingProtocol.parseDevice(device))")
        said.append(String(reflecting: PairingProtocol.parsePoll(FakeBackend.answered(FakeBackend.tokenBody()))))
        for words in said { XCTAssertFalse(words.contains(Accounts.a), words) }
    }
}
