import Foundation

// The class cache's work off the main thread (issue #1185): reading, parsing and hashing a whole library, and
// waiting for the disk, take long enough to freeze the screen. One piece of work runs at a time, in the order
// asked for, so a wipe asked for after a write comes after it. There is one queue for the whole app: the
// caches of two screens are the same files.
final class ClassQueue: ClassWork {
    static let shared = ClassQueue()

    private let queue = DispatchQueue(label: "org.classbeat.player.classes")
    private let lock = NSLock()
    /// How many calls of `now` wait for their turn. Guarded by `lock`: it is read and written on two threads.
    private var waiting = 0

    /// Whether the main thread waits for the work running now, which then ends at the next file.
    var stopping: Bool {
        lock.lock()
        defer { lock.unlock() }
        return waiting > 0
    }

    private func ask(_ more: Int) {
        lock.lock()
        defer { lock.unlock() }
        waiting += more
    }

    func run<Made>(_ job: @escaping () throws -> Made, _ then: @escaping (() throws -> Made) -> Void) {
        queue.async {
            let out: () throws -> Made
            do {
                let value = try job()
                out = { value }
            } catch let fault {
                out = { throw fault }
            }
            DispatchQueue.main.async { then(out) }
        }
    }

    func now(_ job: () -> Void) {
        ask(1)
        queue.sync {
            ask(-1)
            job()
        }
    }
}
