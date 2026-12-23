import XCTest
@testable import App

// The class cache's files (issue #1133), as Android's FileClassCacheTest: one account's classes, wiped for
// any other, whole or not at all, and never decided about when they cannot be read.
final class FileClassCacheTests: XCTestCase {
    private typealias F = FakeClasses
    private let mine = Accounts.a
    private let other = Accounts.b
    private let doc = FakeClasses.doc("Alpha")
    private var text: [UInt8] { F.text(doc) }
    private var digest: String { F.hash(doc) }
    private var base: CacheBase!

    override func setUpWithError() throws {
        try super.setUpWithError()
        base = try CacheBase()
    }

    override func tearDown() {
        base.remove()
        super.tearDown()
    }

    private func fresh() -> FileClassCache { FileClassCache(folder: base.folder) }

    private func claimed() throws -> FileClassCache {
        let c = fresh()
        _ = try c.claim(mine)
        return c
    }

    private func assertThrows(_ expected: ClassCacheError, _ step: () throws -> Void, line: UInt = #line) {
        XCTAssertThrowsError(try step(), line: line) { XCTAssertEqual($0 as? ClassCacheError, expected, line: line) }
    }

    func testKeepsAClassAndTheCursorAcrossInstances() throws {
        let c = try claimed()
        try c.put(mine, F.id(1), digest, text)
        try c.commit(mine, 42, [])
        let again = fresh()
        XCTAssertEqual(try again.held(), [F.id(1): digest])
        XCTAssertEqual(try again.whole(F.id(1))?.text, text)
        XCTAssertEqual(try again.cursor(), 42)
        XCTAssertEqual(Set(base.all().keys), ["cursor", "documents/" + F.id(1) + ".json", "documents/" + F.id(1) + ".row"], "nothing half-written is left")
        XCTAssertTrue(base.folder.excludedFromBackup())
    }

    func testRefusesATextThatIsNotTheClass() throws {
        let c = try claimed()
        assertThrows(.notValid) { try c.put(self.mine, F.id(1), F.hash(F.doc("Bravo")), self.text) }
        assertThrows(.notValid) { try c.put(self.mine, "../x", self.digest, self.text) }
        assertThrows(.notValid) { try c.commit(self.mine, 1, ["../x\n5"]) }
        assertThrows(.notValid) { try c.commit(self.mine, -1, []) }
        XCTAssertEqual(try c.held(), [:])
    }

    /// A damaged file is never read, and stays as the mark until its class is stored anew or removed.
    func testADamagedFileIsKeptAsTheMarkAndAStrayOneIsDeleted() throws {
        let stray = base.folder.url.appendingPathComponent("documents").appendingPathComponent("stray.txt")
        for bytes in [Array("{ \"class\": 1 }".utf8), [], [0, 0, 0, 0], Array(text.prefix(30))] {
            let c = try claimed()
            try c.put(mine, F.id(1), digest, text)
            try c.put(mine, F.id(2), digest, text)
            try base.plant(base.file(F.id(1)), bytes)
            try base.plant(stray, [1])
            for again in [c, fresh()] {
                XCTAssertNil(try again.whole(F.id(1)))
                XCTAssertEqual(try again.held(), [F.id(1): nil, F.id(2): digest])
            }
            XCTAssertTrue(base.holds(F.id(1)))
            XCTAssertFalse(FileManager.default.fileExists(atPath: stray.path))
            try c.put(mine, F.id(1), digest, text)
            XCTAssertEqual(try c.held(), [F.id(1): digest, F.id(2): digest])
            try base.plant(base.file(F.id(1)), bytes)
            try c.drop(mine, F.id(1))
            XCTAssertEqual(try c.held(), [F.id(2): digest])
        }
    }

    func testClearDeletesEveryClassTheCursorAndTheAccount() throws {
        let c = try claimed()
        try c.put(mine, F.id(1), digest, text)
        try c.commit(mine, 3, [F.id(2)])
        try c.clear()
        XCTAssertEqual(try c.held(), [:])
        XCTAssertEqual(try c.cursor(), 0)
        XCTAssertEqual(try c.skipped(), [])
        XCTAssertEqual(base.all(), [:])
        XCTAssertTrue(base.folder.excludedFromBackup(), "what is stored next is left out of backups too")
    }

    func testTheSkippedIdsAndTheCursorAreOneWriteThatANewInstanceReadsBack() throws {
        try claimed().commit(mine, 7, [F.id(2), F.id(1)])
        let again = fresh()
        XCTAssertEqual(try again.cursor(), 7)
        XCTAssertEqual(try again.skipped(), [F.id(1), F.id(2)])
        try again.commit(mine, 9, [])
        XCTAssertEqual(try fresh().skipped(), [])
        XCTAssertEqual(try fresh().cursor(), 9)
    }

    /// A state file that is not exactly an account, a cursor and class ids is nobody's: nothing of it is used.
    func testAStateFileThatIsNotExactlyOneIsWiped() throws {
        let id2 = F.id(2)
        let key = String(repeating: "7b", count: 32)
        let bad = [
            // No account, or something made from an email.
            "12", "12\n" + id2, key + "\n12\n" + id2, "coach@example.test\n12",
            // Damaged, also when only an id after a valid cursor is.
            "", "junk\n" + id2, mine, mine + "\n-1", mine + "\njunk\n" + id2, mine + "\n12\n" + id2 + "\n../x",
            mine + "\n12\n" + String(id2.dropLast()), mine + "\n12\n", mine + "\n+12", mine + "\n99999999999999999999",
        ]
        for text in bad {
            let c = try claimed()
            try c.put(mine, F.id(1), digest, self.text)
            try c.commit(mine, 12, [id2])
            try base.plant(base.state, Array(text.utf8))
            let again = fresh()
            XCTAssertEqual(try again.cursor(), 0, text)
            XCTAssertEqual(try again.skipped(), [], text)
            XCTAssertTrue(try again.claim(mine), text)
            XCTAssertEqual(try again.held(), [:], text)
            XCTAssertNil(try again.whole(F.id(1)), text)
            XCTAssertEqual(try again.cursor(), 0, text)
        }
    }

    func testALostStateFileLeavesClassesOfNobodyWhichAreWiped() throws {
        try claimed().put(mine, F.id(1), digest, text)
        try FileManager.default.removeItem(at: base.state)
        let c = fresh()
        XCTAssertTrue(try c.claim(mine))
        XCTAssertEqual(try c.held(), [:])
    }

    func testTheSameAccountKeepsEverythingAnotherOneFindsNothing() throws {
        let first = try claimed()
        try first.put(mine, F.id(1), digest, text)
        try first.commit(mine, 12, [F.id(2)])
        let c = fresh()
        XCTAssertFalse(try c.claim(mine))
        XCTAssertEqual(try c.whole(F.id(1))?.text, text)
        XCTAssertEqual(try c.cursor(), 12)
        XCTAssertEqual(try c.skipped(), [F.id(2)])
        XCTAssertTrue(try c.claim(other))
        XCTAssertEqual(try c.held(), [:])
        XCTAssertEqual(try c.cursor(), 0)
        XCTAssertEqual(try c.skipped(), [])
        XCTAssertFalse(try fresh().claim(other))
    }

    func testNothingIsKeptBeforeTheCacheHasAnAccountAndOnlyAnIdNamesOne() throws {
        let c = fresh()
        assertThrows(.notThisAccount) { try c.put(self.mine, F.id(1), self.digest, self.text) }
        assertThrows(.notThisAccount) { try c.commit(self.mine, 1, []) }
        for key in ["coach@example.test", String(repeating: "a", count: 64), "", mine.uppercased(), mine + "\n"] {
            assertThrows(.notValid) { _ = try c.claim(key) }
        }
        XCTAssertEqual(base.all(), [:])
    }

    /// As on a locked phone: the file is there and gives nothing. It is not taken for a missing one.
    func testAFileThatIsThereButCannotBeReadDecidesNothing() throws {
        try claimed().put(mine, F.id(1), digest, text)
        // A folder in its place: there, and not readable as a file.
        try FileManager.default.removeItem(at: base.state)
        try FileManager.default.createDirectory(at: base.state, withIntermediateDirectories: true)
        assertThrows(.unreadable) { _ = try self.fresh().claim(self.mine) }
        XCTAssertTrue(base.holds(F.id(1)))

        try FileManager.default.removeItem(at: base.file(F.id(1)))
        try FileManager.default.createDirectory(at: base.file(F.id(1)), withIntermediateDirectories: true)
        // One class file: left out of what is held, given as unread, and not deleted.
        XCTAssertEqual(try fresh().held(), [:])
        var given: [String] = []
        try fresh().eachSaved { id, saved in
            if case .unread = saved { given.append(id) }
        }
        XCTAssertEqual(given, [F.id(1)])
        assertThrows(.unreadable) { _ = try self.fresh().whole(F.id(1)) }
        XCTAssertTrue(base.holds(F.id(1)), "not deleted")
        // The folder itself, with a file in its place: there, and not listed.
        let folder = base.file(F.id(1)).deletingLastPathComponent()
        try FileManager.default.removeItem(at: folder)
        try base.plant(folder, [1])
        XCTAssertThrowsError(try fresh().held())
        XCTAssertThrowsError(try fresh().eachSaved { _, _ in XCTFail("nothing was listed") })
        XCTAssertTrue(FileManager.default.fileExists(atPath: folder.path), "not deleted")
    }

    /// A wipe that fails at any step leaves nobody's cache: of the same account too, until one has finished.
    /// The steps: the state, two classes with their rows, and their folder.
    func testAFailedWipeLeavesNobodysCacheUntilItIsDone() throws {
        for works in 0..<6 {
            var left = works
            let c = FileClassCache(folder: base.folder, delete: { file in
                if left == 0 { throw ClassRig.Stopped() }
                left -= 1
                try FileManager.default.removeItem(at: file)
            })
            XCTAssertTrue(try c.claim(mine))
            try c.put(mine, F.id(1), digest, text)
            try c.put(mine, F.id(2), digest, text)
            try c.commit(mine, 12, [F.id(3)])
            left = works
            let before = base.all()
            XCTAssertThrowsError(try c.clear())
            if works == 0 { XCTAssertEqual(base.all(), before) } else { XCTAssertNil(base.all()["cursor"]) }
            for _ in 0..<2 { XCTAssertThrowsError(try c.claim(self.mine)) }
            XCTAssertEqual(try c.cursor(), 0)
            XCTAssertEqual(try c.skipped(), [])
            assertThrows(.notThisAccount) { try c.put(self.mine, F.id(1), self.digest, self.text) }
            assertThrows(.notThisAccount) { try c.commit(self.mine, 13, []) }
            left = 10
            XCTAssertTrue(try c.claim(mine))
            XCTAssertEqual(try c.held(), [:])
            XCTAssertFalse(try c.claim(mine))
            try c.clear()
        }
    }

    func testEveryWriteForAnotherAccountIsRefusedAndChangesNothing() throws {
        let c = try claimed()
        try c.put(mine, F.id(1), digest, text)
        try c.commit(mine, 12, [F.id(2)])
        let before = base.all()
        assertThrows(.notThisAccount) { try c.put(self.other, F.id(3), self.digest, self.text) }
        assertThrows(.notThisAccount) { try c.drop(self.other, F.id(1)) }
        assertThrows(.notThisAccount) { try c.commit(self.other, 20, []) }
        XCTAssertEqual(base.all(), before)
        // After a wipe it is nobody's, and nobody's writes are kept.
        try c.clear()
        assertThrows(.notThisAccount) { try c.put(self.mine, F.id(1), self.digest, self.text) }
        assertThrows(.notThisAccount) { try c.drop(self.mine, F.id(1)) }
        assertThrows(.notThisAccount) { try c.commit(self.mine, 1, []) }
        XCTAssertFalse("\(ClassCacheError.notThisAccount)".contains(mine))
    }

    /// A launch whose folder could not be kept out of backup has no cache: everything is refused.
    func testAClosedCacheServesAndKeepsNothing() {
        let c = ClosedClassCache()
        assertThrows(.closed) { _ = try c.claim(self.mine) }
        assertThrows(.closed) { _ = try c.cursor() }
        assertThrows(.closed) { _ = try c.held() }
        assertThrows(.closed) { try c.eachSaved { _, _ in } }
        assertThrows(.closed) { _ = try c.whole(F.id(1)) }
        assertThrows(.closed) { _ = try c.skipped() }
        assertThrows(.closed) { try c.put(self.mine, F.id(1), self.digest, self.text) }
        assertThrows(.closed) { try c.drop(self.mine, F.id(1)) }
        assertThrows(.closed) { try c.commit(self.mine, 1, []) }
        assertThrows(.closed) { try c.clear() }
    }
}
