import XCTest
@testable import App

// The instructor list when a class could not be loaded (issue #1133, docs/design/class-list.md), as
// Android's IncompleteListTest: on the real file cache, so a "restart" is a new set of objects over the
// same folder.
final class IncompleteListTests: XCTestCase {
    private typealias F = FakeClasses

    private let v1 = FakeClasses.doc("Alpha one")
    private let v2 = FakeClasses.doc("Alpha two SECRETTITLE")
    private let v3 = FakeClasses.doc("Alpha three")
    private let b = FakeClasses.doc("Bravo")
    private var rig: ClassRig!
    /// What the fake backend answers: pages by their `after`, classes by id.
    private var pages: [Int: HttpAnswer] = [:]
    private var classes: [String: HttpAnswer] = [:]

    override func setUpWithError() throws {
        try super.setUpWithError()
        let record = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: "coach@example.test", accountId: Accounts.a)
        rig = try ClassRig(FakeStore(record))
        rig.route = { [unowned self] r in
            if r.path == "/api/player/device" { return FakeBackend.answered(FakeBackend.deviceBody()) }
            if let after = F.after(r) { return self.pages[after] ?? .unreachable }
            return self.classes[String(r.path.suffix(36))] ?? .unreachable
        }
    }

    override func tearDown() {
        rig.base.remove()
        super.tearDown()
    }

    private func good(_ n: Int, _ doc: [String: Any]) { classes[F.id(n)] = F.answer(F.id(n), doc) }

    /// A class answer whose document does not match its stated hash: skipped as unusable.
    private func bad(_ n: Int, _ doc: [String: Any]) { classes[F.id(n)] = F.answer(F.id(n), doc, hash: F.hash(b)) }

    private func tags(_ list: [String: Any]?) -> [Bool?] { F.rows(list).map { $0["notUpdated"] as? Bool } }

    func testAVerifiedCopyStaysPlayableWithTheOlderCopyCueAlsoAfterARestart() {
        pages[0] = F.page(2, false, F.change(F.id(1), 2, v1))
        good(1, v1)
        rig.launch()
        _ = rig.sync()
        pages[2] = F.page(4, false, F.change(F.id(1), 4, v2))
        bad(1, v2)
        let list = rig.sync()
        XCTAssertEqual(F.status(list), "synced")
        XCTAssertEqual(tags(list), [true])
        XCTAssertNil(F.incomplete(list))
        XCTAssertEqual(F.document(rig.get(F.id(1))), F.text(v1))
        XCTAssertFalse(RiderFixtures.written(list).contains("SECRETTITLE"))

        rig.launch()
        pages[4] = F.page(4, false)
        let again = rig.sync()
        XCTAssertEqual(tags(again), [true])
        XCTAssertNil(F.incomplete(again))
        XCTAssertEqual(F.titles(again), ["Alpha one"])

        // A later verified replacement clears it.
        pages[4] = F.page(6, false, F.change(F.id(1), 6, v3))
        good(1, v3)
        XCTAssertEqual(tags(rig.sync()), [nil])
        rig.launch()
        pages[6] = F.page(6, false)
        XCTAssertEqual(tags(rig.sync()), [nil])
    }

    func testWithNoVerifiedCopyTheListSaysItIsIncompleteAndShowsNothingOfTheClass() {
        pages[0] = F.page(4, false, F.change(F.id(1), 4, v2))
        bad(1, v2)
        rig.launch()
        let list = rig.sync()
        XCTAssertEqual(RiderFixtures.written(list), #"{"classes":[],"incomplete":true,"status":"synced"}"#)

        rig.launch()
        pages[4] = F.page(4, false)
        let again = rig.sync()
        XCTAssertEqual(F.incomplete(again), true)
        XCTAssertEqual(F.titles(again), [])

        pages[4] = F.page(6, false, F.change(F.id(1), 6, v3))
        good(1, v3)
        let recovered = rig.sync()
        XCTAssertNil(F.incomplete(recovered))
        XCTAssertEqual(F.rows(recovered).count, 1)
        rig.launch()
        XCTAssertNil(F.incomplete(rig.list()))
    }

    /// A class over the answer limit could not be loaded: the list says it is not complete. One answered with
    /// no body is waited for: no cue, the sync's own word, and it is there after the next sync.
    func testAClassOverTheLimitMakesTheListIncomplete() {
        pages[0] = F.page(5, false, F.change(F.id(1), 3, v2), F.change(F.id(2), 5, b))
        classes[F.id(1)] = FakeBackend.answered(nil)
        good(2, b)
        rig.launch()
        let waiting = rig.sync()
        XCTAssertEqual(F.status(waiting), "waiting")
        XCTAssertNil(F.incomplete(waiting))
        classes[F.id(1)] = FakeBackend.answered(TooLong())
        let list = rig.sync()
        XCTAssertEqual(F.status(list), "synced")
        XCTAssertEqual(F.titles(list), ["Bravo"])
        XCTAssertEqual(F.incomplete(list), true)
    }

    func testAGenuinelyEmptyListIsNotIncompleteAndASkippedClassShowsBesideOthers() {
        pages[0] = F.page(2, false)
        rig.launch()
        XCTAssertNil(F.incomplete(rig.sync()))
        pages[2] = F.page(5, false, F.change(F.id(1), 3, v2), F.change(F.id(2), 5, b))
        bad(1, v2)
        good(2, b)
        let list = rig.sync()
        XCTAssertEqual(F.titles(list), ["Bravo"])
        XCTAssertEqual(F.incomplete(list), true)
        XCTAssertEqual(tags(list), [nil])
    }

    func testARemovalByTheServerClearsTheMarker() {
        pages[0] = F.page(4, false, F.change(F.id(1), 4, v2))
        bad(1, v2)
        rig.launch()
        XCTAssertEqual(F.incomplete(rig.sync()), true)
        pages[4] = F.page(6, false, F.change(F.id(1), 6))
        XCTAssertNil(F.incomplete(rig.sync()))
        rig.launch()
        pages[6] = F.page(6, false)
        XCTAssertNil(F.incomplete(rig.sync()))
    }

    func testACompletedResyncThatNoLongerListsTheClassClearsItOneCutShortClearsNothing() {
        pages[0] = F.page(4, false, F.change(F.id(1), 4, v2))
        bad(1, v2)
        rig.launch()
        XCTAssertEqual(F.incomplete(rig.sync()), true)

        pages[4] = F.resync
        pages[0] = F.page(3, true, F.change(F.id(2), 2, b))
        good(2, b)
        let cut = rig.sync()
        XCTAssertEqual(F.status(cut), "offline")
        XCTAssertEqual(F.incomplete(cut), true)
        rig.launch()
        XCTAssertEqual(F.incomplete(rig.list()), true)

        pages[3] = F.page(6, false)
        let done = rig.sync()
        XCTAssertNil(F.incomplete(done))
        XCTAssertEqual(F.rows(done).count, 1)
        rig.launch()
        XCTAssertNil(F.incomplete(rig.list()))
    }

    func testUnpairingLeavesNoMarkerBehind() {
        pages[0] = F.page(4, false, F.change(F.id(1), 4, v2))
        bad(1, v2)
        rig.launch()
        XCTAssertEqual(F.incomplete(rig.sync()), true)
        rig.intents.unpair()
        XCTAssertEqual(try rig.cache.skipped(), [])
        XCTAssertEqual(try rig.cache.cursor(), 0)
        rig.launch()
        XCTAssertNil(F.incomplete(rig.list()))
    }

    func testARejectedClassWithACachedCopyThatHasNoRowIsIncompleteNotTagged() throws {
        // A held document with no list shape has no row: the cue is the list's, not a row's.
        pages[0] = F.page(4, false, F.change(F.id(1), 4, v2))
        bad(1, v2)
        rig.launch()
        _ = try rig.cache.claim(Accounts.a)
        let odd: [String: Any] = ["class": 1]
        try rig.cache.put(Accounts.a, F.id(1), F.hash(odd), F.text(odd))
        let list = rig.sync()
        XCTAssertEqual(F.titles(list), [])
        XCTAssertEqual(F.incomplete(list), true)
    }
}
