import XCTest
@testable import App

// Every class this phone holds has a row, or the list says that it is incomplete (issue #1197), and a file
// that cannot be read is never left out silently (issue #1179), as Android's EveryClassTest: on the real file
// cache, through `listClasses`. A folder in a file's place stands for one that is there and cannot be read.
final class EveryClassTests: XCTestCase {
    private typealias F = FakeClasses

    private let bravo = FakeClasses.doc("Bravo")
    private var full: [String: Any] { F.doc("Alpha").merging(["format_version": "1.4"]) { $1 } }
    private var rig: ClassRig!

    override func setUpWithError() throws {
        try super.setUpWithError()
        let record = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: "coach@example.test", accountId: Accounts.a)
        rig = try ClassRig(FakeStore(record))
        rig.launch()
        _ = try rig.cache.claim(Accounts.a)
    }

    override func tearDown() {
        rig.base.remove()
        super.tearDown()
    }

    private func hold(_ n: Int, _ doc: [String: Any]) throws { try rig.cache.put(Accounts.a, F.id(n), F.hash(doc), F.text(doc)) }

    private func ids(_ list: [String: Any]?) -> [String] { F.rows(list).map { $0["id"] as? String ?? "?" } }

    /// The rule: the class has a row the page takes, or the list is incomplete.
    private func accounted(_ label: String, _ n: Int, _ list: [String: Any]?, line: UInt = #line) {
        guard let row = F.rows(list).first(where: { $0["id"] as? String == F.id(n) }) else {
            XCTAssertEqual(F.incomplete(list), true, label, line: line)
            return
        }
        XCTAssertNil(F.incomplete(list), label, line: line)
        // What the page's strict reader asks of a row (modes/classes.ts): one that breaks it drops the whole list.
        XCTAssertNotEqual(row["title"] as? String, "", label, line: line)
        XCTAssertGreaterThanOrEqual(row["minutes"] as? Int ?? -1, 0, label, line: line)
    }

    /// `object` with every value in it, one at a time, left out or made something else, with where that was.
    private func changed(_ object: [String: Any], _ at: String = "") -> [(String, [String: Any])] {
        let wrong: [Any] = [NSNull(), true, "", "rowing", -1, 1e300, 1e12, [Any](), [String: Any](), "2.0"]
        var out: [(String, [String: Any])] = []
        for (key, value) in object {
            var other = object
            other[key] = nil
            out.append(("\(at)/\(key) left out", other))
            for bad in wrong {
                other[key] = bad
                out.append(("\(at)/\(key) = \(bad)", other))
            }
            guard let within = value as? [String: Any] else { continue }
            for (label, inner) in changed(within, at + "/" + key) {
                other[key] = inner
                out.append((label, other))
            }
        }
        return out
    }

    func testWhateverAStoredDocumentLacksOrHasWrongItsClassHasARowOrTheListTheCue() throws {
        try hold(2, bravo)
        var without = 0
        let others: [(String, [String: Any])] = [("not a class", ["n": 1]), ("empty", [:])]
        for (label, document) in changed(full) + others {
            try hold(1, document)
            let list = rig.list()
            XCTAssertTrue(ids(list).contains(F.id(2)), label)
            accounted(label, 1, list)
            if F.incomplete(list) == true { without += 1 }
        }
        XCTAssertGreaterThan(without, 20, "the table reaches documents with no row")
    }

    func testAClassOfAFormatThisAppDoesNotKnowIsListedAsNeedingANewerPlayer() throws {
        let told: [String: Any] = ["format_version": "2.0", "class": ["title": "Alpha", "length_ms": 2_700_000, "sport": "rowing"] as [String: Any]]
        let bare: [String: Any] = ["format_version": "11.3", "class": ["title": "", "length_ms": -1] as [String: Any]]
        let nothing: [String: Any] = ["format_version": "0.9"]
        for (document, title, minutes) in [(told, "Alpha", 45), (bare, "Untitled class", 0), (nothing, "Untitled class", 0)] {
            try hold(1, document)
            let row = #"{"id":""# + F.id(1) + #"","minutes":\#(minutes),"needsNewer":true,"songs":0,"title":"\#(title)"}"#
            XCTAssertEqual(RiderFixtures.written(rig.list()), #"{"classes":["# + row + #"],"status":"waiting"}"#)
        }
        // Major 1 is known, whatever its minor, and what is not a version says nothing.
        for version in ["1.99", "01.0", "2", "two.0", "2.0\n"] {
            var document = full
            document["format_version"] = version
            try hold(1, document)
            XCTAssertEqual(F.rows(rig.list()).count, 1, version)
            XCTAssertNil(F.rows(rig.list()).first?["needsNewer"], version)
        }
    }

    /// One case for each kind of class file there is: a new kind does not compile until it is given one here.
    private func make(_ kind: SavedClass) throws {
        switch kind {
        case .whole: try hold(1, full)
        case .damaged: try rig.base.plant(rig.base.file(F.id(1)), Array(#"{"class":"#.utf8))
        case .unread: try rig.makeUnreadable(rig.base.file(F.id(1)))
        }
    }

    func testEveryKindOfClassFileWithAMarkerOrWithoutHasARowOrTheCueAndSoHasAMarkerAlone() throws {
        try hold(2, bravo)
        let kinds: [(SavedClass, Bool)] = [(.whole([], NSNull()), true), (.damaged, false), (.unread, false)]
        for (kind, listed) in kinds {
            for marked in [false, true] {
                try make(kind)
                try rig.cache.commit(Accounts.a, 5, marked ? [F.id(1)] : [])
                let list = rig.list()
                accounted("\(kind) marked=\(marked)", 1, list)
                XCTAssertEqual(ids(list), listed ? [F.id(1), F.id(2)] : [F.id(2)])
                XCTAssertEqual(F.rows(list).first?["notUpdated"] as? Bool, marked && listed ? true : nil)
                try rig.cache.drop(Accounts.a, F.id(1))
            }
        }
        try rig.cache.commit(Accounts.a, 5, [F.id(1)])
        accounted("a marker with no file", 1, rig.list())
    }

    func testWhateverTheServerAnswersForAListedClassItHasARowOrTheCue() throws {
        let id = F.id(1), full = self.full, bravo = self.bravo
        let answers: [(HttpAnswer, String)] = [
            (F.answer(id, full), "synced"), (F.answer(id, full, hash: F.hash(bravo)), "synced"), (F.answer(id, ["n": 1]), "synced"),
            (FakeBackend.answered(TooLong()), "synced"), (FakeBackend.answered(nil), "waiting"), (FakeBackend.answered("text"), "waiting"),
            (FakeBackend.error(500, "x"), "waiting"), (FakeBackend.error(400, "x"), "waiting"), (FakeBackend.error(404, "other"), "waiting"),
        ]
        for older in [false, true] {
            for (answer, word) in answers {
                try rig.cache.clear()
                _ = try rig.cache.claim(Accounts.a)
                if older { try hold(1, F.doc("Older")) }
                rig.route = { r in
                    if F.after(r) != nil { return F.page(5, false, F.change(id, 3, full), F.change(F.id(2), 5, bravo)) }
                    return r.path.hasSuffix(id) ? answer : F.answer(F.id(2), bravo)
                }
                let label = "\(answer) older=\(older)"
                let list = rig.sync()
                accounted(label, 1, list)
                XCTAssertTrue(ids(list).contains(F.id(2)), label)
                XCTAssertEqual(F.status(list), word, label)
            }
        }
    }

    func testSomeFilesThatCannotBeReadLeaveTheOtherRowsAllOfThemAreThePlateAndNothingIsDeleted() throws {
        try hold(1, full)
        try hold(2, bravo)
        try rig.makeUnreadable(rig.base.file(F.id(1)))
        XCTAssertEqual(ids(rig.list()), [F.id(2)])
        XCTAssertEqual(F.incomplete(rig.list()), true)
        XCTAssertEqual(F.status(rig.list()), "waiting")
        try rig.makeUnreadable(rig.base.file(F.id(2)))
        // Markers or none: the plate stands alone.
        for skipped in [[], [F.id(1), F.id(7)]] as [Set<String>] {
            try rig.cache.commit(Accounts.a, 5, skipped)
            XCTAssertEqual(RiderFixtures.written(rig.list()), F.empty("unavailable"))
        }
        XCTAssertTrue(rig.base.holds(F.id(1)) && rig.base.holds(F.id(2)))
        // A read that works, also after a failed one, shows the list and the status it has by then.
        try FileManager.default.removeItem(at: rig.base.file(F.id(1)))
        try hold(1, full)
        XCTAssertEqual(ids(rig.list()), [F.id(1)])
        XCTAssertEqual(F.status(rig.list()), "waiting")
    }

    func testADamagedFileWasReadSoWithNoneToListItIsTheCueAndNotThePlate() throws {
        let cue = #"{"classes":[],"incomplete":true,"status":"waiting"}"#
        try make(.damaged)
        XCTAssertEqual(RiderFixtures.written(rig.list()), cue)
        try rig.makeUnreadable(rig.base.file(F.id(2)))
        XCTAssertEqual(RiderFixtures.written(rig.list()), cue)
        XCTAssertEqual(try rig.cache.held(), [F.id(1): nil], "the other is not damaged, so not asked for")
    }

    /// As on a locked phone: the state file gives nothing, and the list comes back by itself with the next read.
    func testAStateFileOrAFolderThatCannotBeReadIsThePlateUntilItCan() throws {
        XCTAssertEqual(RiderFixtures.written(rig.list()), F.empty("waiting"), "no folder is an empty list")
        try hold(1, full)
        let state = try XCTUnwrap(FileManager.default.contents(atPath: rig.base.state.path))
        try rig.makeUnreadable(rig.base.state)
        XCTAssertEqual(RiderFixtures.written(rig.list()), F.empty("unavailable"))
        try FileManager.default.removeItem(at: rig.base.state)
        try state.write(to: rig.base.state)
        XCTAssertEqual(ids(rig.list()), [F.id(1)])
        let folder = rig.base.file(F.id(1)).deletingLastPathComponent()
        try FileManager.default.removeItem(at: folder)
        try rig.base.plant(folder, [1])
        XCTAssertEqual(RiderFixtures.written(rig.list()), F.empty("unavailable"))
    }

    func testAFileThatCannotBeReadIsNotAskedForAndNotMarkedAndItsCueGoesWhenItCanBeRead() throws {
        try hold(1, full)
        try hold(2, bravo)
        let file = rig.base.file(F.id(1))
        try rig.makeUnreadable(file)
        rig.route = { _ in F.page(5, false) }
        rig.backend.requests = []
        let list = rig.sync()
        XCTAssertEqual(F.status(list), "synced")
        XCTAssertEqual(F.incomplete(list), true)
        XCTAssertEqual(rig.classCalls.count, 1)
        XCTAssertEqual(try rig.cache.skipped(), [])
        try FileManager.default.removeItem(at: file)
        try rig.base.plant(file, F.text(full))
        XCTAssertNil(F.incomplete(rig.list()))
        XCTAssertEqual(F.rows(rig.list()).count, 2)
    }

    /// By a full sync that does not list it, or by its removal; with a marker or without; beside another class or
    /// alone.
    func testAClassTheServerNoLongerListsGoesAlsoWhenItsFileCannotBeReadThenAndNeverComesBack() throws {
        let bravo = self.bravo
        for bySync in [true, false] {
            for marked in [false, true] {
                for alone in [false, true] {
                    try rig.cache.clear()
                    _ = try rig.cache.claim(Accounts.a)
                    try hold(1, full)
                    if !alone { try hold(2, bravo) }
                    try rig.makeUnreadable(rig.base.file(F.id(1)))
                    try rig.cache.commit(Accounts.a, 9, marked ? [F.id(1)] : [])
                    rig.route = { r in
                        let after = F.after(r) ?? 0
                        if after == 9 { return bySync ? F.resync : F.page(10, false, F.change(F.id(1), 10)) }
                        if after > 0 { return F.page(after, false) }
                        return alone ? F.page(5, false) : F.page(5, false, F.change(F.id(2), 3, bravo))
                    }
                    let label = "bySync=\(bySync) marked=\(marked) alone=\(alone)"
                    let left: [String] = alone ? [] : [F.id(2)]
                    let list = rig.sync()
                    XCTAssertEqual(F.status(list), "synced", label)
                    XCTAssertNil(F.incomplete(list), label)
                    XCTAssertEqual(ids(list), left, label)
                    XCTAssertFalse(rig.base.holds(F.id(1)), label)
                    XCTAssertEqual(ids(rig.sync()), left, label)
                }
            }
        }
    }

    func testARowNamesTheClasssSourceAlsoOneThisAppDoesNotKnowAndANewerFormatsNone() throws {
        for source in ["none", "local", "tomorrow's source"] {
            try hold(1, F.doc("Alpha", source: source))
            XCTAssertEqual(F.rows(rig.list()).first?["source"] as? String, source)
            XCTAssertNil(F.rows(rig.list()).first?["needsNewer"], source)
        }
        try hold(1, F.doc("Alpha", source: "local").merging(["format_version": "2.0"]) { $1 })
        XCTAssertEqual(F.rows(rig.list()).count, 1)
        XCTAssertNil(F.rows(rig.list()).first?["source"])
    }
}
