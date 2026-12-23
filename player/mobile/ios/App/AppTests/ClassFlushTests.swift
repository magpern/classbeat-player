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
        let file = "+documents/" + F.id(1) + ".json", other = "+documents/" + F.id(2) + ".json"
        XCTAssertEqual(steps, [file, other, "+documents", "+the folder", "+cursor", "+the folder"])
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
        failing = "documents/" + F.id(2) + ".json"
        XCTAssertThrowsError(try c.put(mine, F.id(2), F.hash(doc), F.text(doc)))
        failing = nil
        try c.commit(mine, 7, [])
        XCTAssertEqual(try c.cursor(), 7)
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
        XCTAssertEqual(steps, ["-cursor", "+the folder", "-documents/" + F.id(1) + ".json", "-documents"])
    }

    func testAFlushThatFailsIsASyncThatWaits() throws {
        let record = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: "coach@example.test", accountId: mine)
        let rig = try ClassRig(FakeStore(record))
        defer { rig.base.remove() }
        let doc = self.doc
        rig.route = { r in
            if r.path == "/api/player/device" { return FakeBackend.answered(FakeBackend.deviceBody()) }
            if let after = F.after(r) { return after == 0 ? F.page(4, false, F.change(F.id(1), 2, doc)) : F.page(after, false) }
            return F.answer(F.id(1), doc)
        }
        rig.launch()
        let whole = rig.flush
        rig.flush = { url in
            if url.lastPathComponent == "documents" { throw Full() }
            try whole(url)
        }
        XCTAssertEqual(F.status(rig.sync()), "waiting")
        XCTAssertEqual(try rig.cache.cursor(), 0, "the class is asked for again")
        rig.flush = whole
        XCTAssertEqual(F.status(rig.sync()), "synced")
        XCTAssertEqual(try rig.cache.cursor(), 4)
    }

    func testWhatIsNotThereIsNotFlushed() throws {
        try base.folder.prepare()
        XCTAssertNoThrow(try DiskFlush.flush(base.folder.url))
        XCTAssertThrowsError(try DiskFlush.flush(base.state))
    }
}
