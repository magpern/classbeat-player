import XCTest
@testable import App

// The class sync's fakes (issue #1133), as Android's FakeClasses.kt: class documents and the player API's
// answers about them, a cache in memory, and the app's own objects over one folder and one store, so that a
// "launch" is a new set of them. No test reaches a network or a real backend.
enum FakeClasses {
    static func id(_ n: Int) -> String {
        let digits = String(n)
        return "00000000-0000-4000-8000-" + String(repeating: "0", count: 12 - digits.count) + digits
    }

    static func doc(_ title: String, lengthMs: Double = 2_700_000, songs: Int = 2, source: String = "none") -> [String: Any] {
        let list = (0..<songs).map { ["n": Double($0)] as [String: Any] }
        return ["class": ["title": title, "length_ms": lengthMs, "sport": "cycling"] as [String: Any], "music": ["source": source], "songs": list]
    }

    static func text(_ doc: [String: Any]) -> [UInt8] { (try? CanonicalJson.write(doc)) ?? [] }

    static func hash(_ doc: [String: Any]) -> String { CanonicalJson.hash(text(doc)) }

    /// A class at `position`, or its removal when there is no `doc`.
    static func change(_ id: String, _ position: Int, _ doc: [String: Any]? = nil) -> [String: Any] {
        [
            "class_id": id, "source": "classbeat", "source_class_id": "c\(position)", "publication_number": 1,
            "removed": doc == nil, "content_hash": doc.map { hash($0) } ?? NSNull(), "published_at": "2026-11-01T10:00:00Z",
            "position": position,
        ]
    }

    static func page(_ cursor: Int, _ more: Bool, _ changes: [String: Any]...) -> HttpAnswer {
        FakeBackend.answered(["changes": changes, "cursor": cursor, "more": more] as [String: Any])
    }

    /// `hash` other than the document's own is a class the phone cannot check.
    static func answer(_ id: String, _ doc: [String: Any], hash stated: String? = nil) -> HttpAnswer {
        let body: [String: Any] = [
            "class_id": id, "source": "classbeat", "source_class_id": "c", "publication_number": 1,
            "content_hash": stated ?? hash(doc), "position": 1, "document": doc,
        ]
        return FakeBackend.answered(body)
    }

    static let resync = HttpAnswer.http(status: 409, body: ["error": "resync_required", "cursor": 0] as [String: Any], retryAfterS: nil)

    /// The place a list request asks after; nil for any other call.
    static func after(_ r: BackendRequest) -> Int? {
        guard let from = r.path.range(of: "after=") else { return nil }
        return Int(r.path[from.upperBound...].prefix { $0 != "&" })
    }

    // What the page was given.

    static func rows(_ list: [String: Any]?) -> [[String: Any]] { list?["classes"] as? [[String: Any]] ?? [] }

    static func titles(_ list: [String: Any]?) -> [String] { rows(list).map { $0["title"] as? String ?? "?" } }

    static func status(_ list: [String: Any]?) -> String? { list?["status"] as? String }

    static func incomplete(_ list: [String: Any]?) -> Bool? { list?["incomplete"] as? Bool }

    static func document(_ answer: [String: Any]?) -> [UInt8]? { (answer?["document"] as? [String: Any]).map { text($0) } }

    static let notFound = #"{"error":"not_found"}"#

    static func empty(_ status: String) -> String { #"{"classes":[],"status":""# + status + #""}"# }
}

/// The class cache in memory; `fails` makes every write throw, as a full disk would.
final class MemoryCache: ClassCache {
    struct Full: Error {}

    /// Whose classes these are; nil for none on record.
    var account: String?
    var docs: [String: (hash: String, text: [UInt8])] = [:]
    /// The ids whose file is damaged.
    var damaged: Set<String> = []
    /// The ids of `docs` whose file cannot be read now: nothing but `ids` tells of them.
    var unread: Set<String> = []
    /// Makes removing this id's file throw: it is there and cannot go.
    var keeps: String?
    /// Makes the commit that stores this id's marker throw: the app stopping right before it.
    var failsMarking: String?
    var position = 0
    var skippedIds: Set<String> = []
    var fails = false
    /// Makes only the cursor commit throw: the app stopping after a class was kept, before the cursor moved.
    var failsCommit = false

    init(_ account: String? = nil) { self.account = account }

    private func mine(_ account: String) throws {
        if self.account != account { throw ClassCacheError.notThisAccount }
    }

    func claim(_ account: String) throws -> Bool {
        if self.account == account { return false }
        try clear()
        self.account = account
        return true
    }

    func cursor() throws -> Int { position }
    func eachSaved(_ visit: (String, SavedClass) -> Void) throws {
        for (id, doc) in docs { visit(id, unread.contains(id) ? .unread : .whole(doc.hash, ClassRows.row(id, StrictJson.parse(doc.text)))) }
        for id in damaged { visit(id, .damaged) }
    }
    func held() throws -> [String: String?] {
        var out: [String: String?] = [:]
        for (id, doc) in docs where !unread.contains(id) { out[id] = doc.hash }
        for id in damaged { out.updateValue(nil, forKey: id) }
        return out
    }
    func ids() throws -> Set<String> { damaged.union(docs.keys) }
    func whole(_ id: String) throws -> (text: [UInt8], document: Any)? { docs[id].map { (text: $0.text, document: StrictJson.parse($0.text) ?? NSNull()) } }
    func skipped() throws -> Set<String> { skippedIds }

    func put(_ account: String, _ id: String, _ hash: String, _ text: [UInt8]) throws {
        try mine(account)
        if fails { throw Full() }
        docs[id] = (hash, text)
        damaged.remove(id)
        unread.remove(id)
    }

    func drop(_ account: String, _ id: String) throws {
        try mine(account)
        if fails || id == keeps { throw Full() }
        docs[id] = nil
        damaged.remove(id)
        unread.remove(id)
    }

    func commit(_ account: String, _ cursor: Int, _ skipped: Set<String>) throws {
        try mine(account)
        if fails || failsCommit { throw Full() }
        if let id = failsMarking, skipped.contains(id) { throw Full() }
        position = cursor
        skippedIds = skipped
    }

    func clear() throws {
        account = nil
        docs = [:]
        damaged = []
        unread = []
        position = 0
        skippedIds = []
    }

    /// Holds `doc` as a class of the account's.
    func hold(_ id: String, _ doc: [String: Any]) { docs[id] = (FakeClasses.hash(doc), FakeClasses.text(doc)) }
}

/// A new folder for one test's classes, with its files read and written past the cache.
final class CacheBase {
    let folder: ClassCacheFolder
    private let base: URL
    private let files = FileManager.default

    init() throws {
        base = try ClassCacheFolder.applicationSupport().appendingPathComponent("test-" + UUID().uuidString, isDirectory: true)
        folder = ClassCacheFolder(base: base)
    }

    var state: URL { folder.url.appendingPathComponent("cursor") }

    func file(_ id: String) -> URL { folder.url.appendingPathComponent("documents").appendingPathComponent(id + ".json") }

    func holds(_ id: String) -> Bool { files.fileExists(atPath: file(id).path) }

    /// Writes a file past the cache, as an earlier version or a fault would have left it.
    func plant(_ file: URL, _ text: [UInt8]) throws {
        try files.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text).write(to: file)
    }

    /// Every file under the folder, with its bytes: what a write would change.
    func all() -> [String: Data] {
        var out: [String: Data] = [:]
        for name in (try? files.subpathsOfDirectory(atPath: folder.url.path)) ?? [] {
            if let data = files.contents(atPath: folder.url.appendingPathComponent(name).path) { out[name] = data }
        }
        return out
    }

    func remove() { try? files.removeItem(at: base) }
}

/// The app's objects for the classes, as the shell makes them: the real pairing, sync, intents and, unless a
/// test gives another, file cache, over a fake backend. `launch` makes them anew over the same folder and store.
final class ClassRig {
    struct Stopped: Error {}

    let base: CacheBase
    let store: FakeStore
    /// The memory cache a test gave, kept across launches; nil for the real one.
    private let given: ClassCache?
    var route: (BackendRequest) -> HttpAnswer = { _ in .unreachable }
    /// False: forgetting the classes does nothing, as when the app stops right before it.
    var forgets = true
    /// How many deletions still work; after them the app has stopped, so every later one fails too. Nil: all work.
    var deletesLeft: Int?
    private(set) var stopped = false

    private(set) var backend = FakeBackend()
    private(set) var ports = FakePorts()
    private(set) var cache: ClassCache!
    private(set) var pairing: PairingService!
    private(set) var intents: InstructorIntents!
    /// Kept across launches, as the phone's one queue is.
    let work = HeldWork()
    /// Stands in for the disk; the real one unless a test gives another.
    var flush: (URL) throws -> Void = DiskFlush.flush

    init(_ store: FakeStore, cache: ClassCache? = nil) throws {
        base = try CacheBase()
        self.store = store
        given = cache
    }

    /// Starts the app; `flush` false leaves the start's own device check unanswered.
    func launch(flush: Bool = true) {
        let made = given ?? FileClassCache(
            folder: base.folder, flush: { [unowned self] url in try self.flush(url) }, delete: { [unowned self] file in try self.delete(file) }
        )
        let backend = FakeBackend(), ports = FakePorts()
        backend.route = { [unowned self] request in self.route(request) }
        ports.forgets = { [unowned self] in if self.forgets { self.work.now { try? made.clear() } } }
        self.backend = backend
        self.ports = ports
        cache = made
        pairing = PairingService(
            origin: FakeBackend.origin, allowLoopbackHttp: false, version: "1.0.0", transport: backend, store: store, ports: ports
        )
        intents = InstructorIntents(pairing: pairing, cache: WatchedCache(made, work), transport: backend, work: work)
        pairing.load()
        if flush { backend.flush() }
    }

    private func delete(_ file: URL) throws {
        if let left = deletesLeft {
            if left == 0 {
                stopped = true
                throw Stopped()
            }
            deletesLeft = left - 1
        }
        try FileManager.default.removeItem(at: file)
    }

    /// Everything from here works again, as after a new start.
    func recover() {
        deletesLeft = nil
        stopped = false
    }

    func list() -> [String: Any]? {
        var out: [String: Any]?
        intents.listClasses { out = $0 }
        return out
    }

    func sync() -> [String: Any]? {
        var out: [String: Any]?
        intents.syncNow { out = $0 }
        backend.flush()
        return out
    }

    func get(_ id: String) -> [String: Any]? {
        var out: [String: Any]?
        intents.getClass(id) { out = $0 }
        return out
    }

    /// Pairs on the native screen's behalf: a code, one poll, a token.
    func pair(_ token: String, file: StaticString = #filePath, line: UInt = #line) {
        pairing.begin()
        backend.flush()
        ports.fireNext()
        backend.flush()
        XCTAssertEqual(pairing.credential()?.token, token, file: file, line: line)
    }

    /// Puts a folder in the file's place: it is there, and cannot be read as a file.
    func makeUnreadable(_ file: URL) throws {
        try? FileManager.default.removeItem(at: file)
        try FileManager.default.createDirectory(at: file, withIntermediateDirectories: true)
    }

    var storedId: String? { store.text.flatMap { PairingRecord.parse($0, allowLoopbackHttp: false) }?.accountId }

    /// The class calls made since the start, or since `backend.requests` was last emptied.
    var classCalls: [String] { backend.requests.map { $0.path }.filter { $0 != "/api/player/device" } }
}
