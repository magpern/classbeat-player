// The phone's copy of one account's classes, in native storage the web view cannot reach (issue #1133):
// the Swift twin of Android's ClassCache.kt. It belongs to one account id (PairingRecord.accountId) at a
// time: `claim` says whose, and every write names the account it is for and is refused when the cache is
// another's. Each write is whole or not made, and throws if it could not be. Whoever uses it does so in a
// ClassWork, never on the main thread (issue #1185). Pure: no import at all.
protocol ClassCache: AnyObject {
    /// Makes the cache `account`'s. Called with the current pairing's account id before anything is
    /// read, served or synced. A cache of another account, or of none on record, is wiped first; true
    /// when it was. Throws when that could not be done: nothing may be read then.
    func claim(_ account: String) throws -> Bool

    /// The last place synced to; 0 for none.
    func cursor() throws -> Int

    /// Reads every class file once and gives `visit` its id and what it is. A whole one's row is of the bytes
    /// that are there now (issue #1215). Every one is given, so that the list can account for each.
    /// Throws when the files are there and cannot be listed, and when it was told to stop half-way.
    func eachSaved(_ visit: (String, SavedClass) -> Void) throws

    /// Every class held, by id, with the content hash of its stored document; nil for one whose file is
    /// damaged. That file stays, never served, until the class is fetched again or removed: it is the
    /// trace that a class is missing here (issue #1184). One whose file cannot be read is left out.
    func held() throws -> [String: String?]

    /// The id of every class there is a file of, whether it can be read or not. No file is read. Throws when
    /// they are there and cannot be listed.
    func ids() throws -> Set<String>

    /// The stored document and its text, read and parsed once; nil when there is none or it is damaged.
    func whole(_ id: String) throws -> (text: [UInt8], document: Any)?

    func put(_ account: String, _ id: String, _ hash: String, _ text: [UInt8]) throws

    func drop(_ account: String, _ id: String) throws

    /// The ids whose newer version could not be loaded and is not yet replaced or removed. Only ids:
    /// nothing of the rejected document is kept (docs/design/class-list.md, "What each client keeps").
    func skipped() throws -> Set<String>

    /// Stores the cursor and the skipped ids in one write, so a restart never has one without the other.
    func commit(_ account: String, _ cursor: Int, _ skipped: Set<String>) throws

    /// Deletes every class, the cursor, the skipped ids and the account they belonged to. Throws when
    /// something is left: then the cache is nobody's, and the next `claim`, of any account, wipes it. Only this
    /// object remembers that, so only until the app restarts or its screen is made anew. After that, classes
    /// whose state file is gone are still nobody's, and a state file that could not go names its account again.
    func clear() throws
}

/// What one class file was when it was read just now.
enum SavedClass {
    /// The class as it was stored: the content hash of its document, and its row in the list; nil when it has none.
    case whole(String, ClassRows.Row?)
    /// It was read, and it is not that any more.
    case damaged
    /// It could not be read, so nothing is known about it, stored for it or deleted (issue #1179).
    case unread
}

/// Why the cache did not do as asked. Nothing was written, and no text of it holds an id.
enum ClassCacheError: Error {
    /// A write named an account the cache is not claimed for.
    case notThisAccount
    /// Something is there and could not be read (a locked phone), so nothing is decided about it.
    case unreadable
    /// What was written did not get its name.
    case notWritten
    /// Files that had to go are still there.
    case notCleared
    /// An id, a cursor or a document that is not one.
    case notValid
    /// This launch has no cache: its folder could not be kept out of backup.
    case closed
    /// A read was ended before its last file, as something that cannot wait came after it.
    case stopped
}

/// Where the cache's work is done (issue #1185): one piece at a time, in the order asked for. Asked on the
/// main thread, and answered there. ClassQueue is the phone's.
protocol ClassWork: AnyObject {
    /// Does `job` off the main thread, then `then` on it with what `job` gave or threw. By then anything
    /// may have changed: `then` checks whose answer it is.
    func run<Out>(_ job: @escaping () throws -> Out, _ then: @escaping (() throws -> Out) -> Void)

    /// Does `job` before it returns, after all that was asked for earlier. A read running or waiting then
    /// ends at its next file, so this never waits for a whole library.
    func now(_ job: () -> Void)
}

/// The cache of a launch whose folder could not be kept out of backup. That launch holds no pairing
/// (ClassCacheFolder.launch), so nothing asks; if anything did, nothing would be served or stored.
final class ClosedClassCache: ClassCache {
    func claim(_ account: String) throws -> Bool { throw ClassCacheError.closed }
    func cursor() throws -> Int { throw ClassCacheError.closed }
    func eachSaved(_ visit: (String, SavedClass) -> Void) throws { throw ClassCacheError.closed }
    func held() throws -> [String: String?] { throw ClassCacheError.closed }
    func ids() throws -> Set<String> { throw ClassCacheError.closed }
    func whole(_ id: String) throws -> (text: [UInt8], document: Any)? { throw ClassCacheError.closed }
    func put(_ account: String, _ id: String, _ hash: String, _ text: [UInt8]) throws { throw ClassCacheError.closed }
    func drop(_ account: String, _ id: String) throws { throw ClassCacheError.closed }
    func skipped() throws -> Set<String> { throw ClassCacheError.closed }
    func commit(_ account: String, _ cursor: Int, _ skipped: Set<String>) throws { throw ClassCacheError.closed }
    func clear() throws { throw ClassCacheError.closed }
}
