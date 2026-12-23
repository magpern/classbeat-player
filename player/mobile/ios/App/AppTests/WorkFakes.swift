import XCTest
@testable import App

// The class cache's work in the tests (issue #1185): done at once, on the test's own thread, or held until a
// test lets it go, so what comes in between is the test's to say and no test waits for a thread.
final class HeldWork: ClassWork {
    /// True: work waits for `begin`, and what it gave for `deliver`.
    var holds = false
    /// Whether a piece of work is being done now.
    private(set) var inside = false
    private var jobs: [() -> (() -> Void)] = []
    private var answers: [() -> Void] = []

    func run<Out>(_ job: @escaping () throws -> Out, _ then: @escaping (() throws -> Out) -> Void) {
        let piece: () -> (() -> Void) = {
            self.inside = true
            defer { self.inside = false }
            do {
                let value = try job()
                return { then { value } }
            } catch let fault {
                return { then { throw fault } }
            }
        }
        if holds { jobs.append(piece) } else { piece()() }
    }

    /// As the phone's queue: all that was asked for earlier is done first, and is answered later.
    func now(_ job: () -> Void) {
        begin()
        inside = true
        job()
        inside = false
    }

    /// Does the work asked for so far.
    func begin() {
        while !jobs.isEmpty { answers.append(jobs.removeFirst()()) }
    }

    /// Gives the answers of the work that is done.
    func deliver() {
        while !answers.isEmpty { answers.removeFirst()() }
    }

    /// Everything, with what comes of it, one piece after the other.
    func finish() {
        while !jobs.isEmpty || !answers.isEmpty {
            begin()
            deliver()
        }
    }
}

/// A cache that fails the test when it is used anywhere but in a piece of work.
final class WatchedCache: ClassCache {
    private let cache: ClassCache
    private let work: HeldWork

    init(_ cache: ClassCache, _ work: HeldWork) {
        self.cache = cache
        self.work = work
    }

    private func inner() -> ClassCache {
        XCTAssertTrue(work.inside, "the cache is used on the main thread")
        return cache
    }

    func claim(_ account: String) throws -> Bool { try inner().claim(account) }
    func cursor() throws -> Int { try inner().cursor() }
    func eachSaved(_ visit: (String, SavedClass) -> Void) throws { try inner().eachSaved(visit) }
    func held() throws -> [String: String?] { try inner().held() }
    func ids() throws -> Set<String> { try inner().ids() }
    func whole(_ id: String) throws -> (text: [UInt8], document: Any)? { try inner().whole(id) }
    func put(_ account: String, _ id: String, _ hash: String, _ text: [UInt8]) throws { try inner().put(account, id, hash, text) }
    func drop(_ account: String, _ id: String) throws { try inner().drop(account, id) }
    func skipped() throws -> Set<String> { try inner().skipped() }
    func commit(_ account: String, _ cursor: Int, _ skipped: Set<String>) throws { try inner().commit(account, cursor, skipped) }
    func clear() throws { try inner().clear() }
}
