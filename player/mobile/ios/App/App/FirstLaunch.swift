import Foundation

// The first launch after an install (issue #896, ADR 0016 section 4). Keychain items outlive an
// uninstall, so a token from an earlier install would pair a phone nobody paired. Before anything
// reads the Keychain: with no mark of an earlier launch, every Keychain item of the app is deleted,
// then the mark is made. The app then starts unpaired, in rider mode.
//
// "No mark" must be certain (issue #1244): a mark that only cannot be read must never cost a pairing.
// - The mark is an empty file that an uninstall deletes, with no file protection, so it can be read before
//   the phone's first unlock too, and a file that is missing is told from one that cannot be read.
// - Versions before #1244 kept it in UserDefaults alone. Before the first unlock those read as empty, with
//   no error, and may go on doing so until the app ends. So in an app started while the phone was locked, a
//   mark missing there counts only when the class folder, which every such version made before its mark, is
//   missing too. Otherwise nothing is deleted and nothing pairs until the app's next start.

/// Whether something is on the disk, as far as the system can say.
enum Presence {
    case there, missing, unknown

    static func of(_ url: URL, _ look: (URL) throws -> Void = Presence.reach) -> Presence {
        do {
            try look(url)
            return .there
        } catch let fault as CocoaError where fault.code == .fileReadNoSuchFile {
            return .missing
        } catch {
            return .unknown
        }
    }

    /// Asks the disk each time, and reads nothing of the file itself. Throws when it is not reached.
    static func reach(_ url: URL) throws {
        guard try url.checkResourceIsReachable() else { throw CocoaError(.fileReadUnknown) }
    }
}

struct FirstLaunch {
    /// The mark in UserDefaults of the versions before #1244; still made, for a phone that goes back to one.
    static let markerKey = "classbeat.firstLaunchDone"
    static let fileName = "opened"

    /// The app's Application Support folder: the mark lies beside the class folder, which is wiped.
    let base: URL
    /// The class folder as it was before this launch made it.
    let classesBefore: Presence
    /// The phone was locked when the app started: UserDefaults may be empty only because they could not be read.
    let startedLocked: Bool
    var defaults: UserDefaults = .standard
    var look: (URL) throws -> Void = Presence.reach
    /// Has UserDefaults read from the disk again, as far as the system does so.
    var reread: () -> Void = { _ = CFPreferencesAppSynchronize(kCFPreferencesCurrentApplication) }

    private var mark: URL { base.appendingPathComponent(Self.fileName) }

    /// True when the Keychain may be read: the app was opened before, or the wipe and the mark both
    /// held. On false nothing is marked, so the next launch tries again.
    func run(wipe: () -> Bool) -> Bool {
        switch Presence.of(mark, look) {
        case .there: return true
        case .unknown: return false
        case .missing: break
        }
        if startedLocked { reread() }
        if defaults.bool(forKey: Self.markerKey) {
            // Of an earlier version. When the file cannot be made now, the next launch does it.
            _ = keep()
            return true
        }
        if startedLocked && classesBefore != .missing { return false }
        guard wipe(), keep() else { return false }
        defaults.set(true, forKey: Self.markerKey)
        return true
    }

    /// Makes the mark, on the disk when this returns true: no pairing is kept before that, so none is
    /// taken for an earlier install's when the phone then goes down.
    private func keep() -> Bool {
        do {
            try Data().write(to: mark, options: [.noFileProtection])
            try DiskFlush.flush(mark)
            try DiskFlush.flush(base)
            return true
        } catch {
            return false
        }
    }

    /// The pairing store for this launch: the Keychain after the first-launch check, or a closed
    /// store (unpaired, cannot pair) when the check could not tell or the wipe did not hold.
    func store(_ keychain: KeychainCalls) -> SecretStore {
        let ready = run { KeychainSecretStore.deleteAll(keychain) }
        return ready ? KeychainSecretStore(keychain: keychain) : ClosedSecretStore()
    }
}
