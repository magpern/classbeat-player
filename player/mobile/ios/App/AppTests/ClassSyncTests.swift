import XCTest
@testable import App

// The class sync over a fake backend and a cache in memory (issue #1133), as Android's ClassSyncTest and
// SyncInFlightTest: what is fetched, kept, removed and skipped, when the cursor moves, and what a sync still
// running does when its pairing is no longer the one held.
final class ClassSyncTests: XCTestCase {
    private typealias F = FakeClasses
    private typealias Outcome = ClassSync.Outcome

    private let backend = FakeBackend()
    private let work = HeldWork()
    private let first = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: "first@example.test", accountId: Accounts.a)
    private let second = PairingRecord(origin: FakeBackend.origin, token: Secrets.token("C"), email: "second@example.test", accountId: Accounts.b)
    private var record: PairingRecord?
    /// Already the paired account's, so what a test puts in it before a sync is kept.
    private let cache = MemoryCache(Accounts.a)
    private var refusals: [PairingProtocol.Refusal] = []
    private var outs: [Outcome] = []
    private var sync: ClassSync!

    private let a = FakeClasses.doc("Alpha")
    private let b = FakeClasses.doc("Bravo")

    override func setUp() {
        super.setUp()
        record = first
        sync = ClassSync(
            transport: backend, cache: WatchedCache(cache, work), work: work, credential: { [unowned self] in self.record },
            refused: { [unowned self] in self.refusals.append($0) }, checked: { _, _ in XCTFail("the account is known") }
        )
    }

    /// Answers by path: the changes after a cursor, and each class.
    private func serve(_ pages: [Int: HttpAnswer], _ classes: [String: HttpAnswer] = [:]) {
        backend.route = { r in
            if let after = F.after(r) { return pages[after] ?? .unreachable }
            return classes[String(r.path.suffix(36))] ?? .unreachable
        }
    }

    private func start() { sync.run { [unowned self] in self.outs.append($0) } }

    private func outcome() -> Outcome? {
        outs = []
        start()
        backend.flush()
        XCTAssertEqual(outs.count, 1)
        return outs.last
    }

    private var sent: [String] { backend.requests.map { $0.path } }

    func testFetchesNewClassesPageByPageAndMovesTheCursorAfterEach() throws {
        serve(
            [0: F.page(5, true, F.change(F.id(1), 3, a)), 5: F.page(9, false, F.change(F.id(2), 7, b))],
            [F.id(1): F.answer(F.id(1), a), F.id(2): F.answer(F.id(2), b)]
        )
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.position, 9)
        XCTAssertEqual(try cache.whole(F.id(1))?.text, F.text(a))
        XCTAssertEqual(Set(cache.docs.keys), [F.id(1), F.id(2)])
        XCTAssertTrue(backend.requests.allSatisfy { $0.token == Secrets.token() })
    }

    func testAClassWhoseHashIsUnchangedIsNotFetchedARemovalRemoves() {
        cache.hold(F.id(1), a)
        cache.hold(F.id(2), b)
        serve([0: F.page(4, false, F.change(F.id(1), 2, a), F.change(F.id(2), 3))])
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(Array(cache.docs.keys), [F.id(1)])
        XCTAssertEqual(sent.count, 1)
    }

    func testAClassWhoseContentDoesNotMatchItsHashNeverReachesTheCache() {
        serve([0: F.page(4, false, F.change(F.id(1), 2, a))], [F.id(1): F.answer(F.id(1), b, hash: F.hash(a))])
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.docs.count, 0)
    }

    /// The transport says when an answer was over its limit: that class is one that could not be loaded, and the ones after it still are. A page that long is no answer to go on.
    func testAClassOverTheLimitIsSkippedAndTheRestSynced() {
        cache.hold(F.id(1), a)
        serve(
            [0: F.page(6, false, F.change(F.id(1), 2, b), F.change(F.id(2), 3, b), F.change(F.id(3), 5, a))],
            [F.id(1): FakeBackend.answered(TooLong()), F.id(2): FakeBackend.answered(TooLong()), F.id(3): F.answer(F.id(3), a)]
        )
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.skippedIds, [F.id(1), F.id(2)])
        XCTAssertEqual(cache.docs[F.id(1)]?.text, F.text(a), "the older copy stays")
        XCTAssertEqual(Set(cache.docs.keys), [F.id(1), F.id(3)])
        XCTAssertEqual(cache.position, 6)
        serve([6: FakeBackend.answered(TooLong())])
        XCTAssertEqual(outcome(), .unexpected)
        XCTAssertEqual(cache.position, 6)
        XCTAssertEqual(cache.docs.count, 2)
    }

    /// Damaged classes are fetched again after the last page, each once, by what the server says of them now.
    func testDamagedClassesAreFetchedAgainEachOnce() {
        cache.position = 9
        cache.damaged = Set((1...7).map { F.id($0) })
        cache.skippedIds = [F.id(1), F.id(2)]
        serve(
            [9: F.page(12, true, F.change(F.id(6), 11, b)), 12: F.page(14, false, F.change(F.id(4), 13, b), F.change(F.id(5), 14))],
            [
                F.id(1): F.answer(F.id(1), a), F.id(2): FakeBackend.error(404, "not_found"), F.id(3): FakeBackend.answered(TooLong()),
                F.id(4): F.answer(F.id(4), b), F.id(6): F.answer(F.id(6), b), F.id(7): F.answer(F.id(7), a),
            ]
        )
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(sent.count, 8, "two pages and six classes")
        XCTAssertEqual(Set(cache.docs.keys), [F.id(1), F.id(4), F.id(6), F.id(7)])
        XCTAssertEqual(cache.damaged, [])
        XCTAssertEqual(cache.skippedIds, [F.id(3)], "over the limit now: a skipped class like any other")
        XCTAssertEqual(cache.position, 14)
    }

    func testADamagedClassThatCouldNotBeFetchedStaysMarkedAndIsAskedForAgain() {
        cache.position = 9
        cache.damaged = [F.id(1)]
        let pages = [9: F.page(12, false), 12: F.page(12, false)]
        serve(pages, [F.id(1): .unreachable])
        XCTAssertEqual(outcome(), .offline)
        XCTAssertEqual(cache.position, 12, "what the page brought is kept")
        serve(pages, [F.id(1): F.answer(F.id(1), a)])
        cache.failsCommit = true
        XCTAssertEqual(outcome(), .storage)
        XCTAssertEqual(cache.damaged, [F.id(1)])
        cache.failsCommit = false
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.damaged, [])
        XCTAssertEqual(cache.docs[F.id(1)]?.text, F.text(a))
    }

    func testAResyncThatNoLongerListsADamagedClassRemovesItAndAsksForNothing() {
        cache.position = 50
        cache.damaged = [F.id(1)]
        serve([50: F.resync, 0: F.page(6, false)])
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.damaged, [])
        XCTAssertEqual(sent.count, 2)
    }

    /// Over the limit now, only the marker is left of a damaged class, so it is stored before the file goes:
    /// the app stopping between the two loses neither.
    func testTheAppStoppingBetweenTheMarkerAndTheDamagedFileLosesNeither() {
        cache.damaged = [F.id(1)]
        cache.failsMarking = F.id(1)
        serve([0: F.page(4, false), 4: F.page(4, false)], [F.id(1): FakeBackend.answered(TooLong())])
        XCTAssertEqual(outcome(), .storage)
        XCTAssertEqual(cache.position, 4, "the page's own commit worked")
        XCTAssertEqual(cache.damaged, [F.id(1)], "still the mark")
        cache.failsMarking = nil
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.damaged, [])
        XCTAssertEqual(cache.skippedIds, [F.id(1)])
    }

    /// Answers that say nothing of the class, for ever.
    private let never: [(HttpAnswer, Outcome)] = [(FakeBackend.answered(nil), .unexpected), (FakeBackend.error(500, "x"), .retry)]

    func testADamagedClassThatIsNeverAnsweredHoldsUpNoOtherDamagedOne() {
        for (answer, end) in never {
            for stuck in 1...3 {
                cache.docs = [:]
                cache.damaged = Set((1...3).map { F.id($0) })
                cache.position = 9
                var classes = [F.id(1): F.answer(F.id(1), a), F.id(2): F.answer(F.id(2), a), F.id(3): F.answer(F.id(3), a)]
                classes[F.id(stuck)] = answer
                serve([9: F.page(9, false)], classes)
                for _ in 0..<2 {
                    XCTAssertEqual(outcome(), end)
                    XCTAssertEqual(cache.damaged, [F.id(stuck)])
                    XCTAssertEqual(cache.docs.count, 2)
                    XCTAssertEqual(cache.position, 9)
                }
            }
        }
    }

    /// As on Android: a listed class that is never answered holds up no other. It is noted as missing, its
    /// older copy stays, and the cursor stays before its page, so each sync asks for it until it is answered.
    func testAListedClassThatIsNeverAnsweredHoldsUpNoOtherAndIsAskedForAgain() {
        let pages = [
            0: F.page(3, true, F.change(F.id(1), 2, a), F.change(F.id(9), 3, a)),
            3: F.page(7, true, F.change(F.id(2), 4, a), F.change(F.id(4), 5, b), F.change(F.id(3), 6, b)),
            7: F.page(9, false, F.change(F.id(9), 9)),
        ]
        for (answer, end) in never {
            try? cache.clear()
            cache.account = Accounts.a
            cache.hold(F.id(4), a)
            cache.damaged = [F.id(5)]
            var classes = [
                F.id(1): F.answer(F.id(1), a), F.id(3): F.answer(F.id(3), b), F.id(5): F.answer(F.id(5), b), F.id(9): F.answer(F.id(9), a),
                F.id(2): answer, F.id(4): answer,
            ]
            serve(pages, classes)
            for _ in 0..<2 {
                XCTAssertEqual(outcome(), end)
                XCTAssertEqual(Set(cache.docs.keys), [F.id(1), F.id(3), F.id(4), F.id(5)], "the later page and the damaged class are done")
                XCTAssertEqual(cache.skippedIds, [F.id(2), F.id(4)])
                XCTAssertEqual(cache.position, 3)
                XCTAssertEqual(cache.docs[F.id(4)]?.text, F.text(a), "the older copy stays")
            }
            classes[F.id(2)] = F.answer(F.id(2), a)
            classes[F.id(4)] = F.answer(F.id(4), b)
            serve(pages, classes)
            XCTAssertEqual(outcome(), .upToDate)
            XCTAssertEqual(cache.docs[F.id(4)]?.text, F.text(b))
            XCTAssertEqual(cache.skippedIds, [])
            XCTAssertEqual(cache.position, 9)
        }
    }

    func testAResyncWithAClassThatIsNeverAnsweredStillRemovesWhatIsGone() {
        cache.position = 50
        cache.hold(F.id(8), b)
        let pages = [50: F.resync, 0: F.page(3, true, F.change(F.id(1), 2, a)), 3: F.page(6, false, F.change(F.id(2), 5, b))]
        serve(pages, [F.id(1): FakeBackend.error(500, "x"), F.id(2): F.answer(F.id(2), b)])
        XCTAssertEqual(outcome(), .retry)
        XCTAssertEqual(Array(cache.docs.keys), [F.id(2)])
        XCTAssertEqual(cache.skippedIds, [F.id(1)])
        XCTAssertEqual(cache.position, 0)
        serve(pages, [F.id(1): F.answer(F.id(1), a)])
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(Set(cache.docs.keys), [F.id(1), F.id(2)])
        XCTAssertEqual(cache.position, 6)
    }

    /// The cursor kept for a class that was not answered before a full sync is of the history that is gone.
    func testAFullSyncThatStartsAfterAClassWasNotAnsweredKeepsNoCursorFromBeforeIt() {
        let before = F.page(60, true, F.change(F.id(1), 55, a))
        let answered = [F.id(1): F.answer(F.id(1), a), F.id(2): F.answer(F.id(2), b)]
        // The new history may have fewer places than the old one, or more.
        for last in [6, 90] {
            let pages = [50: before, 60: F.resync, 0: F.page(3, true, F.change(F.id(2), 2, b)), 3: F.page(last, false, F.change(F.id(1), last, a))]
            for (answer, end) in never {
                // Not answered before the full sync, answered in it.
                try? cache.clear()
                cache.account = Accounts.a
                cache.position = 50
                var asked = 0
                backend.route = { r in
                    if let after = F.after(r) { return pages[after] ?? .unreachable }
                    let id = String(r.path.suffix(36))
                    if id == F.id(1) { asked += 1 }
                    if id == F.id(1), asked == 1 { return answer }
                    return answered[id] ?? .unreachable
                }
                XCTAssertEqual(outcome(), .upToDate)
                XCTAssertEqual(cache.position, last)
                XCTAssertEqual(Set(cache.docs.keys), [F.id(1), F.id(2)])
                XCTAssertEqual(cache.skippedIds, [])
                // Nor answered in the full sync: before the page of the full sync that lists it, and still marked.
                try? cache.clear()
                cache.account = Accounts.a
                cache.position = 50
                var classes = answered
                classes[F.id(1)] = answer
                serve(pages, classes)
                XCTAssertEqual(outcome(), end)
                XCTAssertEqual(cache.position, 3)
                XCTAssertEqual(cache.skippedIds, [F.id(1)])
                XCTAssertEqual(Set(cache.docs.keys), [F.id(2)])
            }
        }
    }

    func testAFullSyncCutShortAfterAClassWasNotAnsweredLeavesTheCursorBeforeThatClass() {
        cache.position = 50
        serve([50: F.page(60, true, F.change(F.id(1), 55, a)), 60: F.resync], [F.id(1): FakeBackend.error(500, "x")])
        XCTAssertEqual(outcome(), .offline)
        XCTAssertEqual(cache.position, 50)
        XCTAssertEqual(cache.skippedIds, [F.id(1)])
    }

    func testAClassTheFullSyncDidNotListGoesAlsoWhenItsFileCannotBeReadOrTheCursorStays() {
        for n in 1...3 { cache.hold(F.id(n), a) }
        cache.unread = [F.id(1), F.id(2)]
        cache.position = 50
        var pages = [50: F.resync, 0: F.page(3, true, F.change(F.id(3), 2, a))]
        // Cut short, it removes nothing.
        serve(pages)
        XCTAssertEqual(outcome(), .offline)
        XCTAssertEqual(Set(cache.docs.keys), [F.id(1), F.id(2), F.id(3)])
        // One is listed and is fetched; the other's file cannot go now.
        cache.keeps = F.id(1)
        pages[3] = F.page(6, false, F.change(F.id(2), 5, b))
        serve(pages, [F.id(2): F.answer(F.id(2), b)])
        XCTAssertEqual(outcome(), .storage)
        XCTAssertEqual(cache.position, 50, "never past it")
        // Readable again and still not listed: it goes with the next full sync, which the kept cursor asks for.
        cache.keeps = nil
        cache.unread = []
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(Set(cache.docs.keys), [F.id(2), F.id(3)])
        XCTAssertEqual(cache.position, 6)
    }

    /// An answer about the token, the rate or the connection is not one class's: nothing more is asked for.
    func testAnAnswerThatIsNotAboutTheClassStopsTheSync() {
        for answer in [.unreachable, FakeBackend.error(429, "x"), FakeBackend.error(403, "x"), FakeBackend.tokenExpired] as [HttpAnswer] {
            for page in [F.page(9, false, F.change(F.id(1), 2, a), F.change(F.id(2), 3, a)), F.page(9, false)] {
                cache.damaged = [F.id(3), F.id(4)]
                cache.position = 0
                backend.requests = []
                serve([0: page], [F.id(1): answer, F.id(2): answer, F.id(3): answer, F.id(4): answer])
                XCTAssertNotEqual(outcome(), .upToDate)
                XCTAssertEqual(sent.count, 2, "the page and one class")
            }
        }
    }

    func testRevokedForgetsThroughThePairingExpiredKeepsTheCache() {
        cache.hold(F.id(1), a)
        serve([0: FakeBackend.tokenExpired])
        XCTAssertEqual(outcome(), .expired)
        XCTAssertEqual(refusals, [.expired])
        XCTAssertEqual(cache.docs.count, 1)
        serve([0: FakeBackend.error(401, "token_revoked")])
        XCTAssertEqual(outcome(), .gone)
        XCTAssertEqual(refusals, [.expired, .gone])
    }

    func testOfflineAndServerFaultsChangeNothing() {
        serve([0: .unreachable])
        XCTAssertEqual(outcome(), .offline)
        serve([0: FakeBackend.error(503, "x")])
        XCTAssertEqual(outcome(), .retry)
        XCTAssertEqual(refusals, [])
        XCTAssertEqual(cache.position, 0)
    }

    func testAResyncWalksFromTheStartAndThenRemovesWhatItDidNotSee() {
        cache.hold(F.id(9), b)
        cache.position = 50
        serve([50: F.resync, 0: F.page(3, true, F.change(F.id(1), 2, a)), 3: F.page(6, false)], [F.id(1): F.answer(F.id(1), a)])
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(Array(cache.docs.keys), [F.id(1)])
        XCTAssertEqual(cache.position, 6)
        // One that asks for a resync again is not an answer to trust.
        serve([6: F.resync, 0: F.resync])
        XCTAssertEqual(outcome(), .unexpected)
        XCTAssertEqual(cache.docs.count, 1)
    }

    func testUnpairedDuringASyncWritesNothingMore() {
        serve([0: F.page(4, false, F.change(F.id(1), 2, a))], [F.id(1): F.answer(F.id(1), a)])
        start()
        record = nil
        backend.flush()
        XCTAssertEqual(outs, [.superseded])
        XCTAssertEqual(cache.docs.count, 0)
        XCTAssertEqual(cache.position, 0)
    }

    func testASecondCallerJoinsTheRunningSyncAndAFullDiskIsStorage() {
        serve([0: F.page(4, false, F.change(F.id(1), 2, a))], [F.id(1): F.answer(F.id(1), a)])
        cache.fails = true
        start()
        start()
        backend.flush()
        XCTAssertEqual(outs, [.storage, .storage])
        XCTAssertEqual(sent.count, 2)
    }

    func testAStoppedSyncAsksWritesAndAnswersNothingMore() {
        serve([0: F.page(4, false, F.change(F.id(1), 2, a))], [F.id(1): F.answer(F.id(1), a)])
        start()
        sync.stop()
        backend.flush()
        start()
        backend.flush()
        XCTAssertEqual(outs, [])
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(cache.docs.count, 0)
        XCTAssertEqual(cache.position, 0)
    }

    func testNoCredentialNoCall() {
        record = nil
        XCTAssertEqual(outcome(), .notPaired)
        XCTAssertEqual(sent, [])
    }

    // The markers of classes that could not be loaded.

    func testAnUnusableClassIsNotedByIdWithThePagesCursorAndAHeldCopyIsKept() {
        cache.hold(F.id(1), a)
        serve([0: F.page(4, false, F.change(F.id(1), 2, b))], [F.id(1): F.answer(F.id(1), a, hash: F.hash(b))])
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.skippedIds, [F.id(1)])
        XCTAssertEqual(cache.position, 4)
        XCTAssertEqual(cache.docs[F.id(1)]?.text, F.text(a))
    }

    func testAnEmptyPageAndAPageOfOtherIdsClearNothing() {
        cache.skippedIds = [F.id(1)]
        serve([0: F.page(3, true), 3: F.page(5, false, F.change(F.id(2), 4, b))], [F.id(2): F.answer(F.id(2), b)])
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.skippedIds, [F.id(1)])
    }

    func testAVerifiedCopyARemovalOrANotFoundClearsTheMarkerInThePagesCommit() {
        cache.skippedIds = [F.id(1), F.id(2), F.id(3)]
        serve(
            [0: F.page(6, false, F.change(F.id(1), 2, a), F.change(F.id(2), 3), F.change(F.id(3), 5, b))],
            [F.id(1): F.answer(F.id(1), a), F.id(3): FakeBackend.error(404, "not_found")]
        )
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.skippedIds, [])
    }

    func testAClassAlreadyHeldAtTheSameHashClearsItsMarker() {
        cache.hold(F.id(1), a)
        cache.skippedIds = [F.id(1)]
        serve([0: F.page(4, false, F.change(F.id(1), 2, a))])
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.skippedIds, [])
        XCTAssertEqual(sent.count, 1)
    }

    func testACrashAfterACopyWasKeptLeavesTheNextSyncToClearTheMarker() {
        cache.hold(F.id(1), a)
        cache.skippedIds = [F.id(1)]
        serve([0: F.page(4, false, F.change(F.id(1), 2, b))], [F.id(1): F.answer(F.id(1), b)])
        cache.failsCommit = true
        XCTAssertEqual(outcome(), .storage)
        // The copy was kept, the cursor and the marker were not touched.
        XCTAssertEqual(cache.docs[F.id(1)]?.hash, F.hash(b))
        XCTAssertEqual(cache.position, 0)
        XCTAssertEqual(cache.skippedIds, [F.id(1)])
        cache.failsCommit = false
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.skippedIds, [])
        XCTAssertEqual(cache.position, 4)
    }

    func testACrashAfterAnUnusableClassDoesNotMoveTheCursorSoThePageComesAgain() {
        serve([0: F.page(4, false, F.change(F.id(1), 2, a))], [F.id(1): F.answer(F.id(1), a, hash: F.hash(b))])
        cache.failsCommit = true
        XCTAssertEqual(outcome(), .storage)
        XCTAssertEqual(cache.position, 0)
        cache.failsCommit = false
        XCTAssertEqual(outcome(), .upToDate)
        XCTAssertEqual(cache.skippedIds, [F.id(1)])
    }

    func testACompletedResyncClearsTheMarkersOfIdsItDidNotListOneCutShortClearsNone() {
        cache.hold(F.id(2), b)
        cache.skippedIds = [F.id(1), F.id(2), F.id(3)]
        cache.position = 50
        var pages = [50: F.resync, 0: F.page(3, true, F.change(F.id(3), 2, a)), 3: HttpAnswer.unreachable]
        let classes = [F.id(3): F.answer(F.id(3), a, hash: F.hash(b))]
        serve(pages, classes)
        XCTAssertEqual(outcome(), .offline)
        XCTAssertEqual(cache.skippedIds, [F.id(1), F.id(2), F.id(3)])
        XCTAssertEqual(cache.position, 50)
        XCTAssertEqual(cache.docs.count, 1)
        pages[3] = F.page(6, false)
        serve(pages, classes)
        XCTAssertEqual(outcome(), .upToDate)
        // The third was listed and is still unusable: it stays. The others were not listed: gone.
        XCTAssertEqual(cache.skippedIds, [F.id(3)])
        XCTAssertEqual(cache.docs.count, 0)
    }

    // A sync still running when the phone is paired again.

    func testASyncAskedForAfterPairingAgainDoesNotTakeTheOldPairingsOutcome() {
        // The first pairing's token is the one the backend now calls expired; the second is valid.
        backend.route = { r in r.token == Secrets.token() ? FakeBackend.tokenExpired : F.page(3, false) }
        start()
        record = second
        start()
        backend.flush()
        XCTAssertEqual(outs, [.superseded, .upToDate])
        XCTAssertEqual(refusals, [])
        XCTAssertEqual(cache.position, 3)
        XCTAssertEqual(cache.account, Accounts.b)
    }

    func testAnAccountChangeDuringTheListRequestStoresNothingOfTheOldSync() {
        let a = self.a
        backend.route = { r in r.token == Secrets.token() ? F.page(4, false, F.change(F.id(1), 2, a)) : F.page(1, false) }
        start()
        record = second
        start()
        backend.flush()
        XCTAssertEqual(outs, [.superseded, .upToDate])
        XCTAssertEqual(cache.docs.count, 0)
        XCTAssertEqual(cache.position, 1)
        XCTAssertFalse(backend.requests.contains { $0.token == Secrets.token() && F.after($0) == nil }, "no class of the old one is asked for")
    }

    func testAnAccountChangeDuringAClassRequestStoresNothingOfTheOldSync() {
        backend.route = { [unowned self] r in
            if r.token == self.second.token { return F.page(1, false) }
            if F.after(r) != nil { return F.page(4, false, F.change(F.id(1), 2, self.a)) }
            // The phone is paired to another account while the class is being asked for.
            self.record = self.second
            self.start()
            return F.answer(F.id(1), self.a)
        }
        start()
        backend.flush()
        XCTAssertEqual(outs, [.superseded, .upToDate])
        XCTAssertEqual(cache.docs.count, 0)
        XCTAssertEqual(cache.position, 1)
        XCTAssertEqual(cache.account, Accounts.b)
    }

    func testAnotherAccountIdForTheSameTokenEndsTheRunningSyncAndIsNotJoined() {
        let a = self.a
        backend.route = { _ in F.page(4, false, F.change(F.id(1), 2, a)) }
        start()
        record = first.withAccount(Accounts.b)
        backend.flush()
        XCTAssertEqual(outs, [.superseded])
        XCTAssertEqual(sent.count, 1)

        record = first
        start()
        record = first.withAccount(Accounts.b)
        backend.route = { _ in F.page(1, false) }
        start()
        backend.flush()
        XCTAssertEqual(outs, [.superseded, .superseded, .upToDate])
        XCTAssertEqual(cache.account, Accounts.b)
    }

    func testAWaiterThatAsksAgainFromItsAnswerIsJoinedToTheNewSyncAndAnswered() {
        backend.route = { _ in F.page(3, false) }
        var said: [String] = []
        sync.run { [unowned self] old in
            said.append("old \(old)")
            self.sync.run { said.append("again \($0)") }
        }
        record = second
        sync.run { said.append("new \($0)") }
        backend.flush()
        XCTAssertEqual(said, ["old superseded", "new upToDate", "again upToDate"])
    }

    /// The second line of defence: the cache is another account's by the time an answer comes.
    func testAWriteForAnAccountTheCacheIsNotClaimedForIsRefusedAndTheSyncEnds() throws {
        serve([0: F.page(4, false, F.change(F.id(1), 2, a))], [F.id(1): F.answer(F.id(1), a)])
        start()
        _ = try cache.claim(Accounts.b)
        backend.flush()
        XCTAssertEqual(outs, [.superseded])
        XCTAssertEqual(cache.docs.count, 0)
        XCTAssertEqual(cache.position, 0)
        XCTAssertEqual(cache.account, Accounts.b)
    }
}
