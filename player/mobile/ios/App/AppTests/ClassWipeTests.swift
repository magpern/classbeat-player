import XCTest
@testable import App

// A wipe that does not finish (issue #1133): wherever it stops, the classes of the account paired next all
// come back, the same account's too, and nobody is served what is left. The real pairing, sync, intents and
// file cache, over a fake backend.
final class ClassWipeTests: XCTestCase {
    private typealias F = FakeClasses

    /// What sets a wipe off.
    private enum Cause: CaseIterable {
        case unpaired, revoked, anotherAccount, anotherId
    }

    private let tokenA = Secrets.token()
    private let tokenNext = Secrets.token("C")
    private let titles = [Accounts.a: ["One of A", "Three of A", "Two of A"], Accounts.b: ["One of B", "Two of B"]]
    private var rig: ClassRig!
    /// Whose each token is, as the backend says.
    private var owners: [String: String] = [:]
    /// Who approves the next pairing.
    private var approves = Accounts.b
    private var online = true

    override func tearDown() {
        rig?.base.remove()
        super.tearDown()
    }

    /// Account A's classes are 1, 2 and 3, account B's 11 and 12; each cursor is past the last of them.
    private func classes(_ account: String?) -> [(id: String, doc: [String: Any])] {
        let first = account == Accounts.b ? 11 : 1
        return (titles[account ?? ""] ?? []).enumerated().map { (F.id(first + $0.offset), F.doc($0.element)) }
    }

    private func route(_ r: BackendRequest) -> HttpAnswer {
        let account = r.token.flatMap { owners[$0] }
        switch r.path {
        case "/api/pairing/start": return FakeBackend.answered(FakeBackend.startBody())
        case "/api/pairing/token":
            owners[tokenNext] = approves
            return FakeBackend.answered(FakeBackend.tokenBody(tokenNext, accountId: approves))
        case "/api/player/device": return FakeBackend.answered(FakeBackend.deviceBody(account))
        default: break
        }
        if !online { return .unreachable }
        let all = classes(account)
        if let after = F.after(r) {
            if after >= all.count { return F.page(after, false) }
            let changes = all.enumerated().map { F.change($0.element.id, $0.offset + 1, $0.element.doc) }
            return FakeBackend.answered(["changes": changes, "cursor": all.count, "more": false] as [String: Any])
        }
        guard let one = all.first(where: { r.path.hasSuffix($0.id) }) else { return FakeBackend.error(404, "not_found") }
        return F.answer(one.id, one.doc)
    }

    /// A phone paired with A, with all of A's classes, on an empty folder.
    private func synced() throws {
        rig?.base.remove()
        let record = PairingRecord(origin: FakeBackend.origin, token: tokenA, email: "coach@example.test", accountId: Accounts.a)
        rig = try ClassRig(FakeStore(record))
        rig.route = { [unowned self] request in self.route(request) }
        owners = [tokenA: Accounts.a]
        online = true
        rig.launch()
        XCTAssertEqual(F.titles(rig.sync()), titles[Accounts.a])
    }

    private func pair(_ account: String, line: UInt = #line) {
        approves = account
        rig.pair(tokenNext, line: line)
    }

    /// Sets the wipe off, with `deletes` deletions that still work.
    private func wipe(_ cause: Cause, _ deletes: Int) {
        switch cause {
        case .unpaired:
            rig.deletesLeft = deletes
            rig.intents.unpair()
        case .revoked:
            rig.deletesLeft = deletes
            rig.pairing.refused(.gone)
        case .anotherAccount:
            rig.backend.expired = [tokenA]
            XCTAssertEqual(F.status(rig.sync()), "expired")
            pair(Accounts.b)
            rig.deletesLeft = deletes
            _ = rig.list()
        case .anotherId:
            owners[tokenA] = Accounts.b
            rig.deletesLeft = deletes
            rig.launch()
        }
    }

    /// The pairing held now ends, and the app stops before that wipes anything.
    private func unpairedWithoutAWipe() {
        rig.forgets = false
        rig.intents.unpair()
        rig.forgets = true
    }

    private func label(_ cause: Cause, _ stops: Int, _ account: String, _ relaunched: Bool) -> String {
        "\(cause) after \(stops), then \(account == Accounts.a ? "the same" : "another"), \(relaunched ? "" : "not ")relaunched"
    }

    func testWhereverAWipeStopsEveryClassOfTheAccountPairedNextComesBack() throws {
        for cause in Cause.allCases {
            for (account, relaunched) in [(Accounts.a, true), (Accounts.a, false), (Accounts.b, true), (Accounts.b, false)] {
                var stops = 0
                while stops < 20 {
                    let what = label(cause, stops, account, relaunched)
                    try synced()
                    wipe(cause, stops)
                    let stopped = rig.stopped
                    rig.recover()
                    unpairedWithoutAWipe()
                    if relaunched { rig.launch() }
                    pair(account)

                    // Offline first: nothing, also when the wipe did not reach the first file, since a start with no pairing wipes.
                    online = false
                    XCTAssertEqual(F.titles(rig.list()), [], what)
                    online = true
                    rig.backend.requests = []
                    let list = rig.sync()
                    XCTAssertEqual(F.titles(list), titles[account], what)
                    XCTAssertEqual(F.status(list), "synced", what)
                    XCTAssertNil(F.incomplete(list), what)
                    XCTAssertEqual(rig.backend.requests.first.flatMap { F.after($0) }, 0, what)
                    if !stopped { break }
                    stops += 1
                }
                XCTAssertEqual(stops, 8, "the state file, three classes with their rows and their folder")
            }
        }
    }

    /// The files of the classes, their rows and the state among them.
    private var left: [String] { rig.base.all().keys.sorted() }

    /// The app stops right after the pairing was ended, or once the wipe has deleted `deletes` things.
    private func stoppedUnpairing(_ deletes: Int?) throws {
        try synced()
        guard let deletes = deletes else { return unpairedWithoutAWipe() }
        wipe(.unpaired, deletes)
        rig.recover()
    }

    func testTheNextStartFinishesAnUnpairingStoppedAnywhereTheStateFirst() throws {
        for deletes in [nil, 0, 1, 2, 3, 4, 5, 6, 7] as [Int?] {
            let what = "after \(deletes.map { String($0) } ?? "no wipe")"
            try stoppedUnpairing(deletes)
            let state = (deletes ?? 0) == 0
            XCTAssertEqual(left.contains("cursor"), state, what)
            // This start is stopped too, once the state is gone.
            if state {
                rig.deletesLeft = 1
                rig.launch()
                XCTAssertEqual(left.count, 6, what)
                XCTAssertFalse(left.contains("cursor"), what)
                rig.recover()
            }
            rig.launch()
            XCTAssertEqual(left, [], what)
            XCTAssertEqual(RiderFixtures.written(rig.list()), F.empty("unpaired"), what)
            XCTAssertEqual(rig.backend.requests.count, 0, what)
        }
    }

    func testAStartThatCannotReadItsPairingRemovesNothing() throws {
        // Paired, and the Keychain cannot be read: the next start has it all.
        try synced()
        let before = rig.base.all()
        rig.store.reads = false
        rig.launch()
        XCTAssertEqual(F.status(rig.list()), "unpaired")
        XCTAssertEqual(rig.base.all(), before)
        rig.store.reads = true
        rig.launch()
        XCTAssertEqual(F.titles(rig.list()), titles[Accounts.a])
        // Nothing found, and the app never said so.
        rig.store.text = nil
        rig.launch()
        XCTAssertEqual(rig.base.all(), before)
        // Ended, and the Keychain cannot say so now.
        try stoppedUnpairing(nil)
        let whole = rig.base.all()
        rig.store.reads = false
        rig.launch()
        XCTAssertEqual(rig.base.all(), whole)
        rig.store.reads = true
        rig.launch()
        XCTAssertEqual(left, [])
    }

    func testAPairingMadeAfterAStoppedUnpairingKeepsAllOfItsOwn() throws {
        for account in [Accounts.a, Accounts.b] {
            for relaunched in [true, false] {
                try stoppedUnpairing(nil)
                if relaunched { rig.launch() }
                pair(account)
                // Stopped before its first sync, and after it: no start wipes a thing of a pairing that is held.
                rig.launch()
                XCTAssertEqual(F.titles(rig.sync()), titles[account])
                let before = rig.base.all()
                rig.launch()
                XCTAssertEqual(rig.base.all(), before)
                XCTAssertEqual(F.titles(rig.list()), titles[account])
            }
        }
    }

    /// The files of the classes, the state among them.
    private var left: [String] { rig.base.all().keys.sorted() }

    /// The app stops right after the pairing was ended, or once the wipe has deleted `deletes` things.
    private func stoppedUnpairing(_ deletes: Int?) throws {
        try synced()
        guard let deletes = deletes else { return unpairedWithoutAWipe() }
        wipe(.unpaired, deletes)
        rig.recover()
    }

    func testTheNextStartFinishesAnUnpairingStoppedAnywhereTheStateFirst() throws {
        for deletes in [nil, 0, 1, 2, 3, 4] as [Int?] {
            let what = "after \(deletes.map { String($0) } ?? "no wipe")"
            try stoppedUnpairing(deletes)
            let state = (deletes ?? 0) == 0
            XCTAssertEqual(left.contains("cursor"), state, what)
            // This start is stopped too, once the state is gone.
            if state {
                rig.deletesLeft = 1
                rig.launch()
                XCTAssertEqual(left.count, 3, what)
                XCTAssertFalse(left.contains("cursor"), what)
                rig.recover()
            }
            rig.launch()
            XCTAssertEqual(left, [], what)
            XCTAssertEqual(RiderFixtures.written(rig.list()), F.empty("unpaired"), what)
            XCTAssertEqual(rig.backend.requests.count, 0, what)
        }
    }

    func testAStartThatCannotReadItsPairingRemovesNothing() throws {
        // Paired, and the Keychain cannot be read: the next start has it all.
        try synced()
        let before = rig.base.all()
        rig.store.reads = false
        rig.launch()
        XCTAssertEqual(F.status(rig.list()), "unpaired")
        XCTAssertEqual(rig.base.all(), before)
        rig.store.reads = true
        rig.launch()
        XCTAssertEqual(F.titles(rig.list()), titles[Accounts.a])
        // Nothing found, and the app never said so.
        rig.store.text = nil
        rig.launch()
        XCTAssertEqual(rig.base.all(), before)
        // Ended, and the Keychain cannot say so now.
        try stoppedUnpairing(nil)
        let whole = rig.base.all()
        rig.store.reads = false
        rig.launch()
        XCTAssertEqual(rig.base.all(), whole)
        rig.store.reads = true
        rig.launch()
        XCTAssertEqual(left, [])
    }

    func testAPairingMadeAfterAStoppedUnpairingKeepsAllOfItsOwn() throws {
        for account in [Accounts.a, Accounts.b] {
            for relaunched in [true, false] {
                try stoppedUnpairing(nil)
                if relaunched { rig.launch() }
                pair(account)
                // Stopped before its first sync, and after it: no start wipes a thing of a pairing that is held.
                rig.launch()
                XCTAssertEqual(F.titles(rig.sync()), titles[account])
                let before = rig.base.all()
                rig.launch()
                XCTAssertEqual(rig.base.all(), before)
                XCTAssertEqual(F.titles(rig.list()), titles[account])
            }
        }
    }

    func testWhenTheStateFileCannotGoNothingGoesNothingIsServedAndTheWipeIsTriedAgain() throws {
        for account in [Accounts.a, Accounts.b] {
            try synced()
            let before = rig.base.all()
            XCTAssertEqual(before.count, 7)
            wipe(.unpaired, 0)
            XCTAssertEqual(rig.base.all(), before)
            pair(account)
            rig.backend.requests = []
            for answer in [rig.list(), rig.sync(), rig.list()] {
                XCTAssertEqual(F.titles(answer), [])
                XCTAssertEqual(F.status(answer), "unavailable")
            }
            XCTAssertEqual(RiderFixtures.written(rig.get(F.id(1))), F.notFound)
            XCTAssertEqual(rig.classCalls, [])
            XCTAssertEqual(rig.base.all(), before)
            rig.recover()
            XCTAssertEqual(F.titles(rig.sync()), titles[account])
            XCTAssertEqual(F.titles(rig.list()), titles[account])
        }
    }
}
