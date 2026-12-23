import XCTest
import Security
@testable import App

// The first launch after an install (issue #896): with no mark of an earlier launch, every Keychain item is
// deleted before anything reads the Keychain, the mark is made, and the app starts unpaired in rider mode. A
// token an earlier install left behind never pairs this one. A mark that only cannot be read deletes nothing
// (issue #1244).
final class FirstLaunchTests: XCTestCase {
    private var suite = ""
    private var defaults: UserDefaults!
    private var base: URL!
    private var keychain: FakeKeychain!

    override func setUpWithError() throws {
        try super.setUpWithError()
        suite = "classbeat.test." + UUID().uuidString
        defaults = UserDefaults(suiteName: suite)
        base = try ClassCacheFolder.applicationSupport().appendingPathComponent("test-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        // A pairing in the Keychain, of this install or of one before it.
        keychain = FakeKeychain()
        let text = try XCTUnwrap(PairingRecord(origin: FakeBackend.origin, token: Secrets.token(), email: nil, accountId: Accounts.a).text())
        keychain.items = [KeychainSecretStore.account: Data(text.utf8)]
    }

    override func tearDownWithError() throws {
        defaults.removePersistentDomain(forName: suite)
        defaults = nil
        if let base = base { try FileManager.default.removeItem(at: base) }
        try super.tearDownWithError()
    }

    private var mark: URL { base.appendingPathComponent(FirstLaunch.fileName) }

    private func launch(classes: Presence = .missing, locked: Bool = false, reread: @escaping () -> Void = {}) -> FirstLaunch {
        FirstLaunch(base: base, classesBefore: classes, startedLocked: locked, defaults: defaults, reread: reread)
    }

    /// Nothing was deleted or marked, and nothing can pair or be read.
    private func nothingDone(_ store: SecretStore, _ what: String) {
        XCTAssertTrue(store is ClosedSecretStore, what)
        XCTAssertFalse(store.available(), what)
        XCTAssertFalse(store.unpaired(), what)
        XCTAssertEqual(keychain.log, [], what)
        XCTAssertEqual(keychain.items.count, 1, what)
        XCTAssertEqual(Presence.of(mark), .missing, what)
        XCTAssertFalse(defaults.bool(forKey: FirstLaunch.markerKey), what)
    }

    func testAStoredTokenWithNoMarkIsGoneAfterLaunch() {
        // A reinstall: the uninstall took the files and the defaults, and left the Keychain.
        let starts: [(Presence, Bool)] = [(.missing, false), (.missing, true), (.there, false), (.unknown, false)]
        for (classes, locked) in starts {
            try? FileManager.default.removeItem(at: mark)
            defaults.removeObject(forKey: FirstLaunch.markerKey)
            keychain.items = [KeychainSecretStore.account: Data("left".utf8)]
            let store = launch(classes: classes, locked: locked).store(keychain)
            XCTAssertTrue(keychain.items.isEmpty)
            XCTAssertNil(store.load())
            XCTAssertTrue(store is KeychainSecretStore)
            XCTAssertEqual(Presence.of(mark), .there)
            XCTAssertTrue(defaults.bool(forKey: FirstLaunch.markerKey))
        }
    }

    func testTheWipeRunsBeforeAnythingReadsTheKeychain() {
        let rig = PairingRig(store: launch().store(keychain))
        rig.service.load()
        XCTAssertEqual(Array(keychain.log.prefix(5)), Array(repeating: "delete", count: 5))
        XCTAssertEqual(keychain.log.firstIndex(of: "copy"), 5)
        XCTAssertFalse(rig.service.paired)
        XCTAssertEqual(rig.backend.requests.count, 0)
    }

    func testTheAppStartsUnpairedInRiderMode() {
        let rig = PairingRig(store: launch().store(keychain))
        rig.service.load()
        XCTAssertEqual(ModePolicy.startMode(Mode.instructor.stored, paired: rig.service.paired, secureLock: true), .rider)
    }

    func testWithTheMarkNothingIsWipedWhateverTheDefaultsSay() {
        XCTAssertTrue(launch().run { true })
        defaults.removeObject(forKey: FirstLaunch.markerKey)
        for locked in [false, true] {
            let store = launch(classes: .there, locked: locked, reread: { XCTFail("the file is enough") }).store(keychain)
            XCTAssertFalse(keychain.log.contains("delete"))
            XCTAssertNotNil(store.load())
        }
    }

    func testAnUpdateFromAnEarlierVersionKeepsThePairingAndMakesTheFile() {
        for locked in [false, true] {
            try? FileManager.default.removeItem(at: mark)
            defaults.set(true, forKey: FirstLaunch.markerKey)
            let store = launch(classes: .there, locked: locked).store(keychain)
            XCTAssertFalse(keychain.log.contains("delete"))
            XCTAssertNotNil(store.load())
            XCTAssertEqual(Presence.of(mark), .there)
        }
    }

    func testAMarkThatCannotBeReadDeletesNothingAndIsLookedForAgain() throws {
        let faults: [Error] = [CocoaError(.fileReadNoPermission), CocoaError(.fileReadUnknown), DiskFlush.NotFlushed()]
        for fault in faults {
            var first = launch()
            first.look = { _ in throw fault }
            nothingDone(first.store(keychain), "\(fault)")
        }
        XCTAssertTrue(launch().run { true })
        XCTAssertNotNil(launch().store(keychain).load())
    }

    func testAnUpdateStartedWhileLockedWhoseOldMarkReadsAsEmptyDeletesNothing() {
        for classes in [Presence.there, .unknown] {
            nothingDone(launch(classes: classes, locked: true).store(keychain), "\(classes)")
        }
        // Read again it is there; or else the next start, on an unlocked phone, finds it.
        let old = { self.defaults.set(true, forKey: FirstLaunch.markerKey) }
        XCTAssertNotNil(launch(classes: .there, locked: true, reread: old).store(keychain).load())
        XCTAssertFalse(keychain.log.contains("delete"))
        XCTAssertEqual(Presence.of(mark), .there)
    }

    func testAWipeThatFailsLeavesNoMarkAndAStoreThatNeverPairs() {
        keychain.deleteStatus = errSecInteractionNotAllowed
        let store = launch().store(keychain)
        XCTAssertTrue(store is ClosedSecretStore)
        XCTAssertEqual(Presence.of(mark), .missing)
        XCTAssertFalse(defaults.bool(forKey: FirstLaunch.markerKey))
        XCTAssertFalse(store.available())
        XCTAssertNil(store.load())
        XCTAssertFalse(keychain.log.contains("copy"))
    }

    func testAMarkThatCannotBeMadePairsNothingAndTheNextLaunchWipesAgain() {
        // Its folder is not there, so the file cannot be made.
        let nowhere = FirstLaunch(base: base.appendingPathComponent("gone"), classesBefore: .missing, startedLocked: false, defaults: defaults)
        XCTAssertTrue(nowhere.store(keychain) is ClosedSecretStore)
        XCTAssertFalse(defaults.bool(forKey: FirstLaunch.markerKey))
        var wipes = 0
        XCTAssertTrue(launch().run { wipes += 1; return true })
        XCTAssertTrue(launch().run { wipes += 1; return true })
        XCTAssertEqual(wipes, 1)
    }
}
