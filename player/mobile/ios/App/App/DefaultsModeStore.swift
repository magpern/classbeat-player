import Foundation

// Where the mode is kept between launches (issue #895): the app's own UserDefaults, which the web
// view cannot read or write (its storage is WebKit's, apart from the app's defaults), and which no
// intent touches. Every write is read back, and a value that did not stick throws, so the holder
// stops rather than open a mode it could not record.
//
// The mark of a switch that has not finished is a file as well, kept as FirstLaunch keeps its own: UserDefaults
// may read as empty, with no error, in a process made before the phone's first unlock, while a file with no
// protection is there or is missing for certain. The switch counts as finished only when nothing speaks
// against it; any doubt has every part dropped again. That costs a rider the numbers "Remember on this phone"
// keeps in the web storage, never the pairing or a class.
final class DefaultsModeStore: ModeStore {
    static let modeKey = "classbeat.mode"
    static let wipeKey = "classbeat.modeWipePending"
    static let fileName = "switching"

    struct NotWritten: Error {}

    private let defaults: UserDefaults
    /// The app's Application Support folder, where the file lies; nil when the system does not give it.
    private let base: URL?
    private let look: (URL) throws -> Void
    private let flush: (URL) throws -> Void
    private let reread: () -> Void

    init(
        _ defaults: UserDefaults = .standard, base: URL?, look: @escaping (URL) throws -> Void = Presence.reach,
        flush: @escaping (URL) throws -> Void = DiskFlush.flush, reread: @escaping () -> Void = FirstLaunch.rereadDefaults
    ) {
        self.defaults = defaults
        self.base = base
        self.look = look
        self.flush = flush
        self.reread = reread
    }

    private var file: URL? { base?.appendingPathComponent(Self.fileName) }

    func read() -> String? {
        defaults.string(forKey: Self.modeKey)
    }

    func write(_ value: String) throws {
        defaults.set(value, forKey: Self.modeKey)
        guard defaults.string(forKey: Self.modeKey) == value else { throw NotWritten() }
    }

    func wipePending() -> Bool {
        guard let file = file, Presence.of(file, look) == .missing else { return true }
        // An app version without the file had the flag in UserDefaults alone.
        reread()
        if defaults.bool(forKey: Self.wipeKey) { return true }
        // Every start keeps a mode, and a first launch its mark. With neither, UserDefaults could not be read.
        return defaults.string(forKey: Self.modeKey) == nil && !defaults.bool(forKey: FirstLaunch.markerKey)
    }

    func setWipePending(_ pending: Bool) throws {
        defaults.set(pending, forKey: Self.wipeKey)
        guard defaults.bool(forKey: Self.wipeKey) == pending else { throw NotWritten() }
        if pending {
            // On a full disk the file may not be made. The flag alone then counts: a switch goes on, and the app
            // does not stop at every start until there is room.
            try? mark()
        } else if let file = file, Presence.of(file, look) != .missing {
            // A file that stays, or comes back after a power loss, only has every part dropped again.
            try FileManager.default.removeItem(at: file)
        }
    }

    /// Makes the file; it and its name are on the disk when this returns.
    private func mark() throws {
        guard let base = base, let file = file else { throw NotWritten() }
        try Data().write(to: file, options: [.noFileProtection])
        try flush(file)
        try flush(base)
    }
}
