import XCTest
@testable import App

// The order in which the class cache's files reach the disk (issue #1185). A power loss keeps what was
// flushed and may keep or lose the rest, so each step here must be flushed before the next one is made.
final class ClassFlushTests: XCTestCase {
    private typealias F = FakeClasses
    private struct Full: Error {}

    private let mine = Accounts.a
    private let doc = FakeClasses.doc("Alpha")
    private var base: CacheBase!
    /// Every flush and deletion in order, by the path under the folder: "+" is flushed, "-" is deleted.
    private var steps: [String] = []
    private var failing: String?
    /// For each temporary file flushed, whether its own name was taken by then.
    private var early: [Bool] = []

    override func setUpWithError() throws {
        try super.setUpWithError()
        base = try CacheBase()
    }

    override func tearDown() {
        base.remove()
        super.tearDown()
    }

    private func name(_ url: URL) -> String {
        url.path == base.folder.url.path ? "the folder" : String(url.path.dropFirst(base.folder.url.path.count + 1))
    }

    private func cache() -> FileClassCache {
        FileClassCache(folder: base.folder, flush: { [unowned self] url in
            if self.name(url) == self.failing { throw Full() }
            self.steps.append("+" + self.name(url))
            // A file is flushed before it has its own name.
            if url.pathExtension == "tmp" { self.early.append(FileManager.default.fileExists(atPath: url.deletingPathExtension().path)) }
            try DiskFlush.flush(url)
        }, delete: { [unowned self] url in
            self.steps.append("-" + self.name(url))
            try FileManager.default.removeItem(at: url)
        })
    }

    func testClassesAndTheirNamesAreOnTheDiskBeforeTheStateThatCountsThem() throws {
        let c = cache()
        _ = try c.claim(mine)
        steps = []
        for n in 1...2 { try c.put(mine, F.id(n), F.hash(doc), F.text(doc)) }
        try c.drop(mine, F.id(2))
        try c.commit(mine, 7, [])
        let files = [F.id(1) + ".json", F.id(1) + ".row", F.id(2) + ".json", F.id(2) + ".row"].map { "+documents/" + $0 + ".tmp" }
        XCTAssertEqual(steps, files + ["+documents", "+the folder", "+cursor.tmp", "+the folder"])
        // The first state written, the two classes with their rows, and the state written over the first.
        XCTAssertEqual(early, [false, false, false, false, false, true])
        XCTAssertEqual(Set(base.all().keys), ["cursor", "documents/" + F.id(1) + ".json", "documents/" + F.id(1) + ".row"])
    }

    func testAStateIsNotWrittenWhenTheClassesDidNotReachTheDisk() throws {
        let c = cache()
        _ = try c.claim(mine)
        try c.put(mine, F.id(1), F.hash(doc), F.text(doc))
        for part in ["documents", "the folder"] {
            failing = part
            XCTAssertThrowsError(try c.commit(mine, 7, []), part)
            XCTAssertEqual(try c.cursor(), 0, part)
        }
        failing = nil
        try c.commit(mine, 7, [])
        XCTAssertEqual(try c.cursor(), 7)
    }

    /// What was there before stays as it was, and nothing half-done is left.
    func testAFileWhoseFlushFailsTakesNoName() throws {
        let c = cache(), bravo = F.doc("Bravo")
        _ = try c.claim(mine)
        try c.put(mine, F.id(1), F.hash(doc), F.text(doc))
        try c.commit(mine, 7, [])
        let before = base.all()
        for n in 1...2 {
            failing = "documents/" + F.id(n) + ".json.tmp"
            XCTAssertThrowsError(try c.put(mine, F.id(n), F.hash(bravo), F.text(bravo)))
            XCTAssertEqual(base.all(), before)
        }
        failing = "cursor.tmp"
        XCTAssertThrowsError(try c.commit(mine, 8, [F.id(3)]))
        XCTAssertEqual(base.all(), before)
    }

    /// As when the app stopped between a write and its name.
    func testATemporaryFileLeftBehindIsNeverReadAndGoes() throws {
        let c = cache()
        _ = try c.claim(mine)
        try c.put(mine, F.id(1), F.hash(doc), F.text(doc))
        try c.commit(mine, 7, [])
        let clean = base.all()
        let left = base.file(F.id(2)).appendingPathExtension("tmp"), state = base.state.appendingPathExtension("tmp")
        let foreign = Array((Accounts.b + "\n9").utf8)
        try base.plant(left, F.text(doc))
        try base.plant(state, foreign)
        XCTAssertEqual(try c.held(), [F.id(1): F.hash(doc)])
        XCTAssertNil(try c.whole(F.id(2)))
        XCTAssertFalse(FileManager.default.fileExists(atPath: left.path))
        XCTAssertEqual(try cache().cursor(), 7)
        XCTAssertFalse(try c.claim(mine))
        try c.commit(mine, 7, [])
        XCTAssertEqual(base.all(), clean)
        try base.plant(left, F.text(doc))
        try base.plant(state, foreign)
        try c.clear()
        XCTAssertEqual(base.all(), [:])
        try base.plant(state, foreign)
        XCTAssertTrue(try c.claim(Accounts.b), "a state that never got its name is nobody's")
    }

    /// Else a power loss could bring back the state of classes that are gone.
    func testAWipedStateIsOffTheDiskBeforeAClassGoes() throws {
        let c = cache()
        _ = try c.claim(mine)
        try c.put(mine, F.id(1), F.hash(doc), F.text(doc))
        try c.commit(mine, 7, [])
        steps = []
        failing = "the folder"
        XCTAssertThrowsError(try c.clear())
        XCTAssertTrue(base.holds(F.id(1)))
        XCTAssertThrowsError(try c.claim(mine), "nobody's until it is wiped")
        failing = nil
        try c.clear()
        let row = "-documents/" + F.id(1) + ".row", file = "-documents/" + F.id(1) + ".json"
        XCTAssertEqual(Array(steps.prefix(2)), ["-cursor", "+the folder"])
        XCTAssertEqual(Set(steps[2..<4]), [row, file])
        XCTAssertEqual(Array(steps.dropFirst(4)), ["-documents"])
    }

    /// A paired phone whose backend has two classes, whose flush fails for every file or folder named `bad`.
    private final class Phone {
        let rig: ClassRig
        var bad: String?
        private let whole: (URL) throws -> Void

        init(_ first: [String: Any], _ second: [String: Any]) throws {
            let record = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: "coach@example.test", accountId: Accounts.a)
            rig = try ClassRig(FakeStore(record))
            whole = rig.flush
            rig.route = { r in
                if r.path == "/api/player/device" { return FakeBackend.answered(FakeBackend.deviceBody()) }
                if let after = F.after(r) {
                    return after == 0 ? F.page(4, false, F.change(F.id(1), 2, first), F.change(F.id(2), 4, second)) : F.page(after, false)
                }
                return r.path.hasSuffix(F.id(1)) ? F.answer(F.id(1), first) : F.answer(F.id(2), second)
            }
            rig.flush = { [unowned self] url in
                if url.lastPathComponent == self.bad { throw Full() }
                try self.whole(url)
            }
            rig.launch()
        }

        /// Syncs with that fault, or none, and gives the status and which classes were fetched.
        func sync(_ bad: String?) -> (status: String?, fetched: [String]) {
            self.bad = bad
            rig.backend.requests = []
            let status = F.status(rig.sync())
            return (status: status, fetched: rig.classCalls.filter { $0.hasSuffix(F.id(1)) || $0.hasSuffix(F.id(2)) }.map { String($0.suffix(36)) })
        }
    }

    func testAClassWhoseFlushFailedIsFetchedAndWrittenAgainBeforeTheCursorMoves() throws {
        let bravo = F.doc("Bravo")
        let phone = try Phone(doc, bravo)
        defer { phone.rig.base.remove() }
        for _ in 0..<2 {
            XCTAssertEqual(phone.sync(F.id(2) + ".json.tmp").status, "waiting")
            XCTAssertEqual(try phone.rig.cache.cursor(), 0)
            XCTAssertEqual(try phone.rig.cache.held(), [F.id(1): F.hash(doc)], "the other is not counted")
        }
        let next = phone.sync(nil)
        XCTAssertEqual(next.status, "synced")
        XCTAssertEqual(next.fetched, [F.id(2)])
        XCTAssertEqual(try phone.rig.cache.cursor(), 4)
        XCTAssertEqual(try phone.rig.cache.held(), [F.id(1): F.hash(doc), F.id(2): F.hash(bravo)])
    }

    /// The damaged file stays as the mark until the class that takes its place is on the disk.
    func testADamagedClassWhoseFlushFailedIsFetchedAndWrittenAgain() throws {
        let bravo = F.doc("Bravo")
        let phone = try Phone(doc, bravo)
        defer { phone.rig.base.remove() }
        XCTAssertEqual(phone.sync(nil).status, "synced")
        try phone.rig.base.plant(phone.rig.base.file(F.id(1)), [0, 0])
        for _ in 0..<2 {
            let failed = phone.sync(F.id(1) + ".json.tmp")
            XCTAssertEqual(failed.status, "waiting")
            XCTAssertEqual(failed.fetched, [F.id(1)])
            XCTAssertEqual(try phone.rig.cache.held(), [F.id(1): nil, F.id(2): F.hash(bravo)])
        }
        let next = phone.sync(nil)
        XCTAssertEqual(next.status, "synced")
        XCTAssertEqual(next.fetched, [F.id(1)])
        XCTAssertEqual(try phone.rig.cache.held(), [F.id(1): F.hash(doc), F.id(2): F.hash(bravo)])
    }

    /// The classes are on the disk by then and only their names are not, which the next state's flush covers.
    func testNamesThatDidNotReachTheDiskAreFlushedAgainBeforeTheCursorMoves() throws {
        let phone = try Phone(doc, F.doc("Bravo"))
        defer { phone.rig.base.remove() }
        XCTAssertEqual(phone.sync("documents").status, "waiting")
        XCTAssertEqual(try phone.rig.cache.cursor(), 0)
        let next = phone.sync(nil)
        XCTAssertEqual(next.status, "synced")
        XCTAssertEqual(next.fetched, [])
        XCTAssertEqual(try phone.rig.cache.cursor(), 4)
    }

    func testWhatIsNotThereIsNotFlushed() throws {
        try base.folder.prepare()
        XCTAssertNoThrow(try DiskFlush.flush(base.folder.url))
        XCTAssertThrowsError(try DiskFlush.flush(base.state))
    }
}
