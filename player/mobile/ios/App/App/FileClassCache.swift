import Foundation

// ClassCache in files under ClassCacheFolder (issue #1133, ADR 0016 sections 3 and 4): one canonical JSON
// document per class, named by its id, and one state file with the account they belong to, the cursor and
// the ids of classes that could not be loaded. The Swift twin of Android's FileClassCache.kt. The folder
// is left out of backups. Each file is written whole or not at all, and is readable only while the phone
// is unlocked (complete file protection). A document is read back only when it is still canonical JSON.
// A class file that is not is damaged: it is never served, and stays as the mark that the class is to be
// fetched again, until that class is stored anew or removed (issue #1184).
//
// Classes are kept only under a state file that names their account, and a wipe deletes that file first:
// stopped anywhere after it, what is left is nobody's, with no cursor to go on from, so the next `claim`,
// of the same account too, wipes the rest and the next sync starts from the beginning. When that file
// cannot go, nothing else does. A file that is there and cannot be read is never taken for a missing one.
//
// What is written is flushed to the disk in the order that this rests on (issue #1185), so a system crash or a
// power loss does not turn it round (DiskFlush says how far that goes): a file before it takes its name, the
// classes and their names before the state that counts them, that state before a marked file is touched, and a
// wiped state's end before the first class goes.
final class FileClassCache: ClassCache {
    private static let suffix = ".json"

    private let folder: ClassCacheFolder
    private let files: FileManager
    private let stop: () -> Bool
    private let flush: (URL) throws -> Void
    private let delete: (URL) throws -> Void
    private let documents: URL
    private let stateFile: URL
    /// A wipe was asked for in this run and has not finished: until it has, nothing here is anyone's.
    private var wiping = false

    private struct Stored {
        let account: String
        let cursor: Int
        let skipped: Set<String>
    }

    /// `stop` says that a read of every class is to end at the next file. `flush` puts one file, or one
    /// folder's names, on the disk, and `delete` deletes one file, or one empty folder; a test stands in ones
    /// that fail, stop the app or keep the order.
    init(
        folder: ClassCacheFolder, files: FileManager = .default, stop: @escaping () -> Bool = { false },
        flush: @escaping (URL) throws -> Void = DiskFlush.flush, delete: ((URL) throws -> Void)? = nil
    ) {
        self.folder = folder
        self.files = files
        self.stop = stop
        self.flush = flush
        self.delete = delete ?? { try files.removeItem(at: $0) }
        documents = folder.url.appendingPathComponent("documents", isDirectory: true)
        stateFile = folder.url.appendingPathComponent("cursor", isDirectory: false)
    }

    private func exists(_ file: URL) -> Bool { files.fileExists(atPath: file.path) }

    /// The file's bytes, or nil when there is no such file. Throws when it is there and cannot be read.
    private func bytes(_ file: URL) throws -> [UInt8]? {
        if let data = files.contents(atPath: file.path) { return Array(data) }
        if exists(file) { throw ClassCacheError.unreadable }
        return nil
    }

    /// Writes beside `file` and flushes that before it takes the name (issue #1185): what stands under a
    /// file's own name is on the disk, and a flush that fails leaves what was there before. A temporary file
    /// left when the app stops here is never read: one of a class is deleted by the next `eachSaved`, the
    /// state's is written over by the next `save`, and a wipe takes both.
    private func write(_ file: URL, _ bytes: [UInt8]) throws {
        // Asked every time: nothing is ever stored in a folder that is backed up.
        try folder.prepare()
        let temporary = file.appendingPathExtension("tmp")
        do {
            try Data(bytes).write(to: temporary, options: [.atomic, .completeFileProtection])
            try flush(temporary)
            guard rename(temporary.path, file.path) == 0 else { throw ClassCacheError.notWritten }
        } catch let fault {
            try? files.removeItem(at: temporary)
            throw fault
        }
    }

    /// The state file: the account id, the cursor, then one skipped class id per line. One file, so one
    /// write commits all three. Nil when there is none, or when it is not exactly this, so that what it
    /// names is never adopted and the next `claim` wipes it; nil too while a wipe has not finished.
    private func stored() throws -> Stored? {
        guard !wiping, let bytes = try bytes(stateFile) else { return nil }
        let parts = String(decoding: bytes, as: UTF8.self).split(separator: "\n", omittingEmptySubsequences: false).map { String($0) }
        guard parts.count >= 2, PairingProtocol.isAccountId(parts[0]), WholeMatch.matches(parts[1], "[0-9]{1,16}"),
              let cursor = Int(parts[1]) else { return nil }
        let ids = parts.dropFirst(2)
        guard !ids.contains(where: { !Calls.isClassId($0) }) else { return nil }
        return Stored(account: parts[0], cursor: cursor, skipped: Set(ids))
    }

    /// Each class file was flushed before it took its name; the names, and what was removed, are flushed here,
    /// before the state goes on the disk and says that they are there.
    private func save(_ s: Stored) throws {
        let parts = [s.account, String(s.cursor)] + s.skipped.sorted()
        if exists(documents) { try flush(documents) }
        try flush(folder.url)
        try write(stateFile, Array(parts.joined(separator: "\n").utf8))
        try flush(folder.url)
    }

    /// Every write asks this first: the state is there, and it is `account`'s.
    private func mine(_ account: String) throws {
        guard try stored()?.account == account else { throw ClassCacheError.notThisAccount }
    }

    func claim(_ account: String) throws -> Bool {
        guard PairingProtocol.isAccountId(account) else { throw ClassCacheError.notValid }
        if try stored()?.account == account { return false }
        try clear()
        try save(Stored(account: account, cursor: 0, skipped: []))
        return true
    }

    func cursor() throws -> Int { try stored()?.cursor ?? 0 }

    func skipped() throws -> Set<String> { try stored()?.skipped ?? [] }

    private func file(_ id: String) throws -> URL {
        guard Calls.isClassId(id) else { throw ClassCacheError.notValid }
        return documents.appendingPathComponent(id + Self.suffix, isDirectory: false)
    }

    func eachSaved(_ visit: (String, SavedClass) -> Void) throws {
        for name in try names() {
            if stop() { throw ClassCacheError.stopped }
            guard let id = Self.id(name) else {
                try? files.removeItem(at: documents.appendingPathComponent(name))
                continue
            }
            visit(id, saved(id))
        }
    }

    func ids() throws -> Set<String> { Set(try names().compactMap { Self.id($0) }) }

    /// With no folder nothing was stored yet. One that is there and cannot be listed is not empty.
    private func names() throws -> [String] {
        guard exists(documents) else { return [] }
        return try files.contentsOfDirectory(atPath: documents.path)
    }

    /// The class a file is of, by its name; nil for a file that is no class's.
    private static func id(_ name: String) -> String? {
        let id = String(name.dropLast(suffix.count))
        return name.hasSuffix(suffix) && Calls.isClassId(id) ? id : nil
    }

    private func saved(_ id: String) -> SavedClass {
        do {
            guard let found = try whole(id) else { return .damaged }
            return .whole(found.text, found.document)
        } catch {
            return .unread
        }
    }

    func held() throws -> [String: String?] {
        var out: [String: String?] = [:]
        try eachSaved { id, saved in
            let hash: String?
            switch saved {
            case let .whole(text, _): hash = CanonicalJson.hash(text)
            // Still listed, with no hash.
            case .damaged: hash = nil
            case .unread: return
            }
            out[id] = hash
        }
        return out
    }

    func whole(_ id: String) throws -> (text: [UInt8], document: Any)? {
        guard let text = try bytes(try file(id)), let value = StrictJson.parse(text) else { return nil }
        guard let canonical = try? CanonicalJson.write(value), canonical == text else { return nil }
        return (text: text, document: value)
    }

    func put(_ account: String, _ id: String, _ hash: String, _ text: [UInt8]) throws {
        let file = try self.file(id)
        guard CanonicalJson.hash(text) == hash else { throw ClassCacheError.notValid }
        try mine(account)
        try files.createDirectory(at: documents, withIntermediateDirectories: true)
        try write(file, text)
    }

    func drop(_ account: String, _ id: String) throws {
        let file = try self.file(id)
        try mine(account)
        if exists(file) { try files.removeItem(at: file) }
    }

    func commit(_ account: String, _ cursor: Int, _ skipped: Set<String>) throws {
        guard cursor >= 0, !skipped.contains(where: { !Calls.isClassId($0) }) else { throw ClassCacheError.notValid }
        try mine(account)
        try save(Stored(account: account, cursor: cursor, skipped: skipped))
    }

    func clear() throws {
        wiping = true
        // First what makes the classes someone's, or nothing at all: a class gone while its account and
        // cursor stay would be missing for good.
        if exists(stateFile) { try delete(stateFile) }
        if exists(stateFile) { throw ClassCacheError.notCleared }
        if exists(folder.url) { try flush(folder.url) }
        if exists(documents) {
            for name in try files.contentsOfDirectory(atPath: documents.path) { try? delete(documents.appendingPathComponent(name)) }
            guard try files.contentsOfDirectory(atPath: documents.path).isEmpty else { throw ClassCacheError.notCleared }
            try delete(documents)
        }
        if exists(documents) { throw ClassCacheError.notCleared }
        // Whatever else is there goes too, and the folder is made afresh, still left out of backups.
        try folder.clear()
        wiping = false
    }
}
