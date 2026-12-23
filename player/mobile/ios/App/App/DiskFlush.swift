import Foundation

// Puts what was written on the disk (issue #1185). The system keeps a write in memory for a while and decides
// the order in which writes reach the disk, so after a system crash or a power loss a later one can be there
// and an earlier one not. FileClassCache flushes the classes before it writes the state that counts them.
//
// This is the system's plain flush, as on Android: everything has left the phone's memory when it returns. A
// disk may still hold it in a memory of its own; the call that empties that too is one the app's rules keep out
// (test/ios-rules.test.ts, "Files in C").
enum DiskFlush {
    struct NotFlushed: Error {}

    /// Returns once `url` is written out: a file's bytes, or for a folder the names in it. Throws when it is not.
    static func flush(_ url: URL) throws {
        let fd = open(url.path, O_RDONLY)
        guard fd >= 0 else { throw NotFlushed() }
        defer { _ = close(fd) }
        guard fsync(fd) == 0 else { throw NotFlushed() }
    }
}
