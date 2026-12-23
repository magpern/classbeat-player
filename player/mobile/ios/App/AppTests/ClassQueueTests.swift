import XCTest
@testable import App

// The phone's own queue for the class cache's work (issue #1185), and the file cache on it: off the main
// thread, one piece after the other, answered on the main thread, each file read once for a list, and ended
// at the next file by something that cannot wait. The times here only end a run that hangs.
final class ClassQueueTests: XCTestCase {
    private typealias F = FakeClasses
    private struct Fault: Error {}

    private let queue = ClassQueue()
    private var rig: ClassRig?

    override func tearDown() {
        rig?.base.remove()
        super.tearDown()
    }

    func testWorkRunsOffTheMainThreadInOrderAndIsAnsweredOnIt() {
        let done = expectation(description: "answers")
        done.expectedFulfillmentCount = 3
        var given: [String] = []
        let then: (() throws -> String) -> Void = { out in
            XCTAssertTrue(Thread.isMainThread)
            given.append((try? out()) ?? "a fault")
            done.fulfill()
        }
        for word in ["one", "two"] { queue.run({ Thread.isMainThread ? "the main thread" : word }, then) }
        queue.run({ throw Fault() }, then)
        XCTAssertEqual(given, [], "never answered from inside run")
        wait(for: [done], timeout: 60)
        XCTAssertEqual(given, ["one", "two", "a fault"])
    }

    /// `now` tells the work under way to stop, comes after all that was asked for, and is done when it returns.
    func testWhatCannotWaitEndsTheWorkUnderWayAndComesAfterIt() {
        let queue = self.queue, log = Log()
        let end = Date().addingTimeInterval(60)
        for name in ["first", "second"] {
            queue.run({
                while !queue.stopping, Date() < end {}
                log.add(name + (queue.stopping ? " stopped" : " never stopped"))
            }) { _ in }
        }
        queue.now { log.add(queue.stopping ? "still stopping" : "now") }
        XCTAssertEqual(log.words, ["first stopped", "second stopped", "now"])
        XCTAssertFalse(queue.stopping)
    }

    /// Words from two threads, read once both are done.
    private final class Log {
        private let lock = NSLock()
        private var kept: [String] = []

        func add(_ word: String) {
            lock.lock()
            defer { lock.unlock() }
            kept.append(word)
        }

        var words: [String] {
            lock.lock()
            defer { lock.unlock() }
            return kept
        }
    }

    /// The system's files, with a note of each class file read and of the thread it was read on.
    private final class NotedFiles: FileManager {
        let log = Log()

        override func contents(atPath path: String) -> Data? {
            if path.hasSuffix(".json") { log.add((Thread.isMainThread ? "main thread " : "") + String(path.suffix(41))) }
            return super.contents(atPath: path)
        }
    }

    private func made() throws -> ClassRig {
        let record = PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: "coach@example.test", accountId: Accounts.a)
        let rig = try ClassRig(FakeStore(record))
        self.rig = rig
        rig.launch()
        _ = try rig.cache.claim(Accounts.a)
        for n in 1...3 {
            let doc = F.doc("Class \(n)")
            try rig.cache.put(Accounts.a, F.id(n), F.hash(doc), F.text(doc))
        }
        return rig
    }

    func testAListReadsEachClassOnceAndOffTheMainThread() throws {
        let rig = try made(), files = NotedFiles()
        let cache = FileClassCache(folder: rig.base.folder, files: files)
        let intents = InstructorIntents(pairing: rig.pairing, cache: cache, transport: rig.backend, work: queue)
        let done = expectation(description: "the list")
        var list: [String: Any]?
        intents.listClasses {
            XCTAssertTrue(Thread.isMainThread)
            list = $0
            done.fulfill()
        }
        XCTAssertNil(list, "never answered from inside the call")
        wait(for: [done], timeout: 60)
        XCTAssertEqual(F.titles(list), ["Class 1", "Class 2", "Class 3"])
        XCTAssertEqual(files.log.words.sorted(), (1...3).map { F.id($0) + ".json" })
    }

    func testAReadToldToStopEndsAtTheNextFileAndDeletesNothing() throws {
        let rig = try made(), files = NotedFiles()
        var left = 2
        let cache = FileClassCache(folder: rig.base.folder, files: files, stop: {
            left -= 1
            return left < 0
        })
        XCTAssertThrowsError(try cache.held()) { XCTAssertEqual($0 as? ClassCacheError, .stopped) }
        XCTAssertEqual(files.log.words.count, 2)
        left = 100
        XCTAssertEqual(try cache.held().count, 3)
    }
}
