import XCTest
@testable import App

// The app's screen waits for the unlock (issue #1244): until the phone can be read nothing is made, so
// nothing is read, deleted, served or paired. The phone is a fake one; nothing waits for a real unlock.
final class UnlockWaitTests: XCTestCase {
    private let phone = FakePhone()
    private var runs = 0

    private func waiting() -> UnlockWait {
        let wait = UnlockWait(phone)
        wait.whenReadable { self.runs += 1 }
        return wait
    }

    func testAnUnlockedPhoneRunsAtOnceAndOnce() {
        phone.readable = true
        let wait = waiting()
        XCTAssertEqual(runs, 1)
        XCTAssertFalse(phone.watched)
        withExtendedLifetime(wait) {}
    }

    func testALockedPhoneRunsNothingUntilItIsUnlockedThenOnce() {
        let wait = waiting()
        // The app coming to the front, say, with the phone still not readable.
        phone.changed()
        XCTAssertEqual(runs, 0)
        phone.unlock()
        XCTAssertEqual(runs, 1)
        XCTAssertFalse(phone.watched)
        phone.unlock()
        XCTAssertEqual(runs, 1)
        withExtendedLifetime(wait) {}
    }

    func testAnUnlockWhileItStartsToWatchIsNotMissed() {
        phone.unlocksWhenWatched = true
        let wait = waiting()
        XCTAssertEqual(runs, 1)
        withExtendedLifetime(wait) {}
    }

    func testAWaitThatIsGoneRunsNothing() {
        var wait: UnlockWait? = waiting()
        XCTAssertNotNil(wait)
        wait = nil
        XCTAssertFalse(phone.watched)
        phone.unlock()
        XCTAssertEqual(runs, 0)
    }

    func testThePhoneTellsOfTheUnlockAndOfTheAppComingToTheFrontUntilUnwatched() {
        let center = NotificationCenter()
        let phone = SystemPhoneData(center)
        var heard = 0
        phone.watch { heard += 1 }
        let names = [
            UIApplication.protectedDataDidBecomeAvailableNotification,
            UIApplication.willEnterForegroundNotification,
            UIApplication.didBecomeActiveNotification,
        ]
        names.forEach { center.post(name: $0, object: nil) }
        XCTAssertEqual(heard, 3)
        phone.unwatch()
        names.forEach { center.post(name: $0, object: nil) }
        XCTAssertEqual(heard, 3)
    }

    /// The whole start: the pairing of a phone whose app was started before the first unlock is there after it.
    func testAPairedPhoneStartedBeforeItsFirstUnlockIsPairedAfterIt() throws {
        let base = try ClassCacheFolder.applicationSupport().appendingPathComponent("test-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: base) }
        let suite = "classbeat.test." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let keychain = FakeKeychain()
        let start = { () -> PairingRig in
            let launched = ClassCacheFolder.launch(
                base: { base },
                first: { FirstLaunch(base: $0, classesBefore: $1, defaults: defaults).run { KeychainSecretStore.deleteAll(keychain) } },
                store: { KeychainSecretStore(keychain: keychain) }
            )
            let rig = PairingRig(store: launched.store)
            rig.service.load()
            return rig
        }
        // The app was opened before, by an earlier version, and paired.
        defaults.set(true, forKey: FirstLaunch.markerKey)
        start().pair()
        keychain.log = []

        var rig: PairingRig?
        let wait = UnlockWait(phone)
        wait.whenReadable { rig = start() }
        XCTAssertNil(rig)
        XCTAssertEqual(keychain.log, [], "nothing asks the Keychain before the unlock")
        phone.unlock()
        XCTAssertEqual(rig?.service.paired, true)
        XCTAssertFalse(keychain.log.contains("delete"))
        XCTAssertEqual(rig?.ports.cacheForgets, 0)
    }
}

/// A phone unlocked by hand.
final class FakePhone: PhoneData {
    var readable = false
    var unlocksWhenWatched = false
    private(set) var changed: () -> Void = {}
    private(set) var watched = false

    func watch(_ changed: @escaping () -> Void) {
        self.changed = changed
        watched = true
        if unlocksWhenWatched { readable = true }
    }

    func unwatch() {
        changed = {}
        watched = false
    }

    func unlock() {
        readable = true
        changed()
    }
}
