import XCTest
@testable import App

// The rows kept beside the classes (issue #1215), as Android's ClassRowFileTest: a list from them is the list the
// classes themselves give, and one that is missing, old or damaged neither hides a class nor shows a wrong one.
final class ClassRowFileTests: XCTestCase {
    private typealias F = FakeClasses

    private let alpha = FakeClasses.doc("Alpha")
    private let bravo = FakeClasses.doc("Bravo")
    private var rig: ClassRig!
    /// Makes the flush of the file with this name fail.
    private var bad: String?

    override func setUpWithError() throws {
        try super.setUpWithError()
        let record = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: "coach@example.test", accountId: Accounts.a)
        rig = try ClassRig(FakeStore(record))
        let whole = rig.flush
        rig.flush = { [unowned self] url in
            if url.lastPathComponent == self.bad { throw ClassRig.Stopped() }
            try whole(url)
        }
        rig.launch()
        _ = try rig.cache.claim(Accounts.a)
    }

    override func tearDown() {
        rig.base.remove()
        super.tearDown()
    }

    private func hold(_ n: Int, _ doc: [String: Any]) throws { try rig.cache.put(Accounts.a, F.id(n), F.hash(doc), F.text(doc)) }

    private func rowFile(_ n: Int) -> URL { rig.base.file(F.id(n)).deletingPathExtension().appendingPathExtension("row") }

    private func bytes(_ file: URL) throws -> [UInt8] { Array(try XCTUnwrap(FileManager.default.contents(atPath: file.path))) }

    /// The files beside the state, by name.
    private var names: Set<String> { Set(rig.base.all().keys.filter { $0 != "cursor" }.map { String($0.dropFirst("documents/".count)) }) }

    private func both(_ n: Int) -> Set<String> { [F.id(n) + ".json", F.id(n) + ".row"] }

    private var titles: [String] { F.titles(rig.list()) }

    /// A row file that counts for the class file as it is, with another title: whoever shows it read no class.
    private func plant(_ n: Int, _ title: String) throws {
        let text = try bytes(rig.base.file(F.id(n)))
        let row = ClassRows.Row(id: F.id(n), title: title, minutes: 1, songs: 1, source: "none")
        try rig.base.plant(rowFile(n), try XCTUnwrap(ClassRowFile.text(CanonicalJson.hash(text), text.count, row)))
    }

    /// A row file of an earlier app would be read by this rule, so what it holds is pinned: a change raises the version.
    func testARowFileIsItsVersionTheClassFilesSizeAndHashTheRowAndAHashOfThem() throws {
        try hold(1, alpha)
        let start = "1\n\(F.text(alpha).count)\n" + F.hash(alpha) + "\n"
        let lines = start + #"{"minutes":45,"newer":false,"songs":2,"source":"none","title":"Alpha"}"# + "\n"
        let text = lines + CanonicalJson.hash(Array(lines.utf8))
        XCTAssertEqual(String(decoding: try bytes(rowFile(1)), as: UTF8.self), text)
    }

    func testAListFromTheKeptRowsIsTheOneTheClassesGive() throws {
        let newer: [String: Any] = ["format_version": "2.0", "class": ["title": "New", "length_ms": 60_000] as [String: Any]]
        // An accented letter and a bicycle, by their bytes, and what JSON writes in its own way.
        let title = String(decoding: [0xc3, 0x89, 0xf0, 0x9f, 0x9a, 0xb4], as: UTF8.self) + " \n\"\\"
        let docs: [[String: Any]] = [
            alpha, F.doc(title, lengthMs: 100_000.5, songs: 0), F.doc("Zulu", source: "tomorrow's source"), newer, ["n": 1.0],
        ]
        for (i, doc) in docs.enumerated() { try hold(i + 1, doc) }
        let kept = rig.list()
        XCTAssertEqual(F.titles(kept).count, 4)
        XCTAssertEqual(F.incomplete(kept), true)
        let before = names
        for n in 1...docs.count { try FileManager.default.removeItem(at: rowFile(n)) }
        for _ in 0..<2 {
            XCTAssertEqual(RiderFixtures.written(rig.list()), RiderFixtures.written(kept))
            XCTAssertEqual(names, before, "they are written again")
        }
        var hashes: [String: String?] = [:]
        for (i, doc) in docs.enumerated() { hashes[F.id(i + 1)] = F.hash(doc) }
        XCTAssertEqual(try rig.cache.held(), hashes)
    }

    func testAClassWhoseRowCountsIsNotParsedForAListAndIsReadInFullToBeOpened() throws {
        try hold(1, alpha)
        try plant(1, "Planted")
        XCTAssertEqual(titles, ["Planted"])
        XCTAssertEqual(F.document(rig.get(F.id(1))), F.text(alpha))
        // Nor does a row that counts for damaged bytes open them.
        try rig.base.plant(rig.base.file(F.id(1)), Array(#"{"class": 1}"#.utf8))
        try plant(1, "Planted")
        XCTAssertNil(try rig.cache.whole(F.id(1)))
        XCTAssertEqual(RiderFixtures.written(rig.get(F.id(1))), F.notFound)
    }

    func testARowFileDamagedAnywhereOrOfAnotherVersionOrClassIsAsGoodAsNone() throws {
        try hold(1, alpha)
        try hold(2, bravo)
        let good = try bytes(rowFile(1))
        let longer: [UInt8] = good + [10], later: [UInt8] = Array("2".utf8) + good.dropFirst()
        var bad: [[UInt8]] = [longer, later, try bytes(rowFile(2)), [UInt8](repeating: 255, count: 300)]
        for i in good.indices {
            var other = good
            other[i] ^= 1
            bad.append(other)
            bad.append(Array(good.prefix(i)))
        }
        for text in bad {
            try rig.base.plant(rowFile(1), text)
            XCTAssertEqual(titles, ["Alpha", "Bravo"])
            XCTAssertEqual(try bytes(rowFile(1)), good, "written again")
        }
        // Sealed as this version seals, but from a later one, or with a row that is not one.
        let lines = String(decoding: good.prefix(good.count - F.hash(alpha).utf8.count), as: UTF8.self)
        for (from, to) in [("1\n", "2\n"), (#""title":"Alpha""#, #""title":1"#), (#""songs":2,"#, ""), ("{", "[{")] {
            let at = try XCTUnwrap(lines.range(of: from))
            let other = Array(lines.replacingCharacters(in: at, with: to).utf8)
            try rig.base.plant(rowFile(1), other + Array(CanonicalJson.hash(other).utf8))
            XCTAssertEqual(titles, ["Alpha", "Bravo"], from)
            XCTAssertEqual(try bytes(rowFile(1)), good, from)
        }
    }

    func testAClassFileThatChangedOrWasDamagedIsNoticedWhateverItsRowFileSays() throws {
        try hold(1, alpha)
        try hold(2, bravo)
        // Another class of the same size, as an app version from before the row files would leave it.
        let other = F.doc("Alphb"), file = rig.base.file(F.id(1))
        try rig.base.plant(file, F.text(other))
        XCTAssertEqual(titles, ["Alphb", "Bravo"])
        XCTAssertEqual(try rig.cache.held(), [F.id(1): F.hash(other), F.id(2): F.hash(bravo)])
        let good = F.text(other)
        for i in good.indices {
            var text = good
            text[i] = 1
            try rig.base.plant(file, text)
            let list = rig.list()
            XCTAssertEqual(F.titles(list), ["Bravo"], "\(i)")
            XCTAssertEqual(F.incomplete(list), true, "\(i)")
            XCTAssertEqual(try rig.cache.held(), [F.id(1): nil, F.id(2): F.hash(bravo)], "\(i)")
        }
        try rig.base.plant(file, good)
        XCTAssertEqual(titles, ["Alphb", "Bravo"])
    }

    func testARemovalAWipeAndAnotherAccountTakeTheRowFilesAndOneWithNoClassGoes() throws {
        for n in 1...3 { try hold(n, alpha) }
        try rig.cache.drop(Accounts.a, F.id(3))
        XCTAssertEqual(names, both(1).union(both(2)))
        try FileManager.default.removeItem(at: rig.base.file(F.id(2)))
        try rig.base.plant(rowFile(1).appendingPathExtension("tmp"), [1])
        XCTAssertEqual(try rig.cache.held(), [F.id(1): F.hash(alpha)])
        XCTAssertEqual(names, both(1))
        XCTAssertTrue(try rig.cache.claim(Accounts.b))
        XCTAssertEqual(names, [])
        _ = try rig.cache.claim(Accounts.a)
        try hold(1, alpha)
        try rig.cache.clear()
        XCTAssertEqual(rig.base.all(), [:])
    }

    func testARowFileThatCannotBeWrittenOrReadIsNoFailure() throws {
        // Something else in its place: a folder.
        try rig.makeUnreadable(rowFile(1))
        try hold(1, alpha)
        for _ in 0..<2 { XCTAssertEqual(titles, ["Alpha"]) }
        XCTAssertEqual(try rig.cache.held(), [F.id(1): F.hash(alpha)])
    }

    /// The app stopped there, or the disk was full: the class has its name by then, and no row file or an older one.
    func testAStopAtARowFileLosesNoClassAndShowsNoOther() throws {
        let alpha = self.alpha, bravo = self.bravo
        try hold(2, F.doc("Older"))
        bad = F.id(2) + ".row.tmp"
        try hold(2, bravo)
        XCTAssertEqual(titles, ["Bravo"])
        rig.route = { r in
            if r.path == "/api/player/device" { return FakeBackend.answered(FakeBackend.deviceBody()) }
            if let after = F.after(r) { return after == 0 ? F.page(4, false, F.change(F.id(1), 2, alpha), F.change(F.id(2), 4, bravo)) : F.page(after, false) }
            return r.path.hasSuffix(F.id(1)) ? F.answer(F.id(1), alpha) : F.answer(F.id(2), bravo)
        }
        bad = F.id(1) + ".row.tmp"
        let list = rig.sync()
        XCTAssertEqual(F.status(list), "synced")
        XCTAssertEqual(F.titles(list), ["Alpha", "Bravo"])
        XCTAssertEqual(names, both(2).union([F.id(1) + ".json"]))
        bad = nil
        XCTAssertEqual(titles, ["Alpha", "Bravo"])
        XCTAssertEqual(names, both(1).union(both(2)))
    }
}
