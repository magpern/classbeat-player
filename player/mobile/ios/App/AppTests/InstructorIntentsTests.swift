import XCTest
@testable import App

// Instructor mode's class intents (issue #1133), as Android's InstructorIntentsTest: the list's rows and
// words, one class, and the cues that go with no list the page could not use.
final class InstructorIntentsTests: XCTestCase {
    private typealias F = FakeClasses

    private let a = FakeClasses.doc("bravo", lengthMs: 2_730_000, songs: 3)
    private let b = FakeClasses.doc("Alpha", source: MarkedSource.name)
    private let cache = MemoryCache()
    private var rig: ClassRig!
    /// What a class call is answered instead, when a test says so.
    private var instead: HttpAnswer?

    override func setUpWithError() throws {
        try super.setUpWithError()
        let record = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: "coach@example.test", accountId: Accounts.a)
        rig = try ClassRig(FakeStore(record), cache: cache)
        rig.route = { [unowned self] r in
            switch r.path {
            case "/api/pairing/start": return FakeBackend.answered(FakeBackend.startBody())
            case "/api/pairing/token": return FakeBackend.answered(FakeBackend.tokenBody())
            case "/api/player/device": return FakeBackend.answered(FakeBackend.deviceBody())
            default: break
            }
            if let answer = self.instead { return answer }
            if let after = F.after(r) { return after == 0 ? F.page(4, false, F.change(F.id(1), 2, self.a), F.change(F.id(2), 3, self.b)) : F.page(after, false) }
            return r.path.hasSuffix(F.id(1)) ? F.answer(F.id(1), self.a) : F.answer(F.id(2), self.b)
        }
        rig.launch()
    }

    override func tearDown() {
        rig.base.remove()
        super.tearDown()
    }

    func testTheListHasTheRowsSortedByTitleWithMinutesAndSongsAndTheStatus() {
        // Only the one source the page marks is named; the other row has the four keys Android sends.
        let alpha = #"{"id":""# + F.id(2) + #"","minutes":45,"songs":2,"source":""# + MarkedSource.name + #"","title":"Alpha"}"#
        let bravo = #"{"id":""# + F.id(1) + #"","minutes":46,"songs":3,"title":"bravo"}"#
        XCTAssertEqual(RiderFixtures.written(rig.sync()), #"{"classes":["# + alpha + "," + bravo + #"],"status":"synced"}"#)
    }

    func testTitlesSortWithoutRegardToCaseOrAccentsEqualOnesById() {
        // An upper-case E with an acute accent.
        let accented = "\u{c9}cho"
        let titles = ["zulu", accented, "Echo", "alpha", "echo", "Delta"]
        let rows = titles.enumerated().map { ClassRows.Row(id: F.id(9 - $0.offset), title: $0.element, minutes: 1, songs: 0, source: nil) }
        XCTAssertEqual(ClassRows.ordered(rows).map { $0.title }, ["alpha", "Delta", "echo", "Echo", accented, "zulu"])
    }

    func testADocumentWithoutTheListsShapeHasNoRow() {
        XCTAssertNotNil(ClassRows.row(F.id(1), a))
        for key in ["class", "music", "songs"] {
            var less = a
            less[key] = nil
            XCTAssertNil(ClassRows.row(F.id(1), less), key)
        }
        for (key, value) in ["length_ms": -1, "sport": "rowing", "title": 7] as [String: Any] {
            var about = a["class"] as? [String: Any] ?? [:]
            about[key] = value
            var other = a
            other["class"] = about
            XCTAssertNil(ClassRows.row(F.id(1), other), key)
        }
        XCTAssertNil(ClassRows.row(F.id(1), nil))
    }

    func testOneClassComesFromTheCheckedCacheAnUnknownIdIsNotFoundABadIdRefused() {
        _ = rig.sync()
        XCTAssertEqual(F.document(rig.get(F.id(1))), F.text(a))
        XCTAssertEqual(RiderFixtures.written(rig.get(F.id(7))), F.notFound)
        XCTAssertNil(rig.get("../device"))
    }

    func testAnExpiredPairingSaysSoAndKeepsTheClasses() {
        _ = rig.sync()
        instead = FakeBackend.tokenExpired
        let list = rig.sync()
        XCTAssertEqual(F.status(list), "expired")
        XCTAssertEqual(F.rows(list).count, 2)
    }

    func testRevokedOnTheSiteEmptiesTheList() {
        _ = rig.sync()
        instead = FakeBackend.error(401, "token_revoked")
        XCTAssertEqual(RiderFixtures.written(rig.sync()), F.empty("unpaired"))
        XCTAssertNil(rig.store.text)
        XCTAssertEqual(cache.docs.count, 0)
    }

    func testTheLastSyncsWordGoesWithThePairing() {
        XCTAssertEqual(F.status(rig.sync()), "synced")
        rig.intents.unpair()
        XCTAssertEqual(RiderFixtures.written(rig.list()), F.empty("unpaired"))
    }

    func testOfflineAndWaitingKeepTheClassesAndSaySo() {
        _ = rig.sync()
        for (answer, word) in [(HttpAnswer.unreachable, "offline"), (FakeBackend.error(500, "x"), "waiting"), (FakeBackend.answered(nil), "waiting")] {
            instead = answer
            let list = rig.sync()
            XCTAssertEqual(F.status(list), word)
            XCTAssertEqual(F.rows(list).count, 2)
        }
    }

    /// The keys that carry a cue, anywhere in an answer: the list's and the rows'.
    private func cues(_ list: [String: Any]?) -> [String] {
        ((list ?? [:]).keys + F.rows(list).flatMap { $0.keys }).filter { $0 == "incomplete" || $0 == "notUpdated" }.sorted()
    }

    func testASyncThatCouldNotStoreIsWaitingAndKeepsTheRowsAndCuesItCouldRead() {
        _ = rig.sync()
        // One marker with a row, one without: both cues show while the list is usable.
        cache.skippedIds = [F.id(1), F.id(7)]
        XCTAssertEqual(cues(rig.list()), ["incomplete", "notUpdated"])
        cache.fails = true
        let list = rig.sync()
        XCTAssertEqual(F.status(list), "waiting")
        XCTAssertEqual(F.rows(list).count, 2)
        XCTAssertEqual(cues(list), ["incomplete", "notUpdated"])
    }

    func testWhileASyncRunsTheWordIsSyncingWhateverTheLastOneEndedWith() {
        XCTAssertEqual(F.status(rig.list()), "waiting", "none has settled yet")
        _ = rig.sync()
        let ends: [(String, HttpAnswer?, Bool)] = [
            ("synced", nil, false), ("offline", .unreachable, false), ("waiting", FakeBackend.error(500, "x"), false),
            ("waiting", nil, true), ("synced", nil, false),
        ]
        for (word, answer, full) in ends {
            instead = answer
            cache.fails = full
            var out: [String: Any]?
            rig.intents.syncNow { out = $0 }
            XCTAssertEqual(F.status(rig.list()), "syncing", word)
            rig.backend.flush()
            XCTAssertEqual(F.status(out), word)
            XCTAssertEqual(F.status(rig.list()), word)
        }
    }

    func testAnAccountThatIsNotKnownIsWaitingOrOfflineAfterASyncThatWas() throws {
        let record = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: "coach@example.test", accountId: nil)
        let unknown = try ClassRig(FakeStore(record), cache: MemoryCache())
        defer { unknown.base.remove() }
        unknown.launch()
        XCTAssertEqual(RiderFixtures.written(unknown.list()), F.empty("waiting"))
        unknown.intents.syncNow { _ in }
        XCTAssertEqual(RiderFixtures.written(unknown.list()), F.empty("syncing"))
        unknown.backend.flush()
        XCTAssertEqual(RiderFixtures.written(unknown.list()), F.empty("offline"))
        // An older server names no account.
        unknown.route = { _ in FakeBackend.answered(FakeBackend.deviceBody(nil)) }
        XCTAssertEqual(RiderFixtures.written(unknown.sync()), F.empty("waiting"))
    }

    func testNoCueGoesWithAListThatIsUnpairedAlsoWhenTheCacheCouldNotBeCleared() {
        _ = rig.sync()
        rig.forgets = false
        cache.skippedIds = [F.id(1), F.id(7)]
        instead = FakeBackend.error(401, "token_revoked")
        XCTAssertEqual(RiderFixtures.written(rig.sync()), F.empty("unpaired"))
        XCTAssertEqual(cache.docs.count, 2)
        // The same account paired again, before its first sync: a new pairing starts at "waiting", and its
        // account's classes and markers are the same account's.
        rig.pair(Secrets.token())
        let list = rig.list()
        XCTAssertEqual(F.status(list), "waiting")
        XCTAssertEqual(F.rows(list).count, 2)
        XCTAssertEqual(cues(list), ["incomplete", "notUpdated"])
    }
}
