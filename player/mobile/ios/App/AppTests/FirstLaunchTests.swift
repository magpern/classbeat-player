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

    private var classes: URL { ClassCacheFolder(base: base).url }

    /// What went wrong at each flush, once for each; nil for one that works. Then every flush works.
    private var flushFaults: [Error?] = []
    private var flushed: [URL] = []

    /// A whole start, as the shell makes it, with the class folder as it is on the disk.
    private func launch(look: @escaping (URL) throws -> Void = Presence.reach, reread: @escaping () -> Void = {}) -> SecretStore {
        ClassCacheFolder.launch(base: { self.base }, first: { root, before in
            FirstLaunch(base: root, classesBefore: before, defaults: self.defaults, look: look, flush: { url in
                self.flushed.append(url)
                if !self.flushFaults.isEmpty, let fault = self.flushFaults.removeFirst() { throw fault }
                try DiskFlush.flush(url)
            }, reread: reread).run { KeychainSecretStore.deleteAll(self.keychain) }
        }, store: { KeychainSecretStore(keychain: self.keychain) }).store
    }

    private func pairedBefore() throws {
        try FileManager.default.createDirectory(at: classes, withIntermediateDirectories: true)
        defaults.set(true, forKey: FirstLaunch.markerKey)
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

    func testAStoredTokenWithNoMarkIsGoneAfterLaunchAndThePhoneCanPairAtOnce() {
        // A reinstall: the uninstall took the files and the defaults, and left the Keychain.
        let store = launch()
        XCTAssertTrue(keychain.items.isEmpty)
        XCTAssertNil(store.load())
        XCTAssertEqual(Presence.of(mark), .there)
        XCTAssertTrue(defaults.bool(forKey: FirstLaunch.markerKey))
        XCTAssertTrue(store.available())
        XCTAssertTrue(store.save("kept"))
        XCTAssertEqual(launch().load(), "kept", "the next start wipes nothing")
    }

    func testTheWipeRunsBeforeAnythingReadsTheKeychain() {
        let rig = PairingRig(store: launch())
        rig.service.load()
        XCTAssertEqual(Array(keychain.log.prefix(5)), Array(repeating: "delete", count: 5))
        XCTAssertEqual(keychain.log.firstIndex(of: "copy"), 5)
        XCTAssertFalse(rig.service.paired)
        XCTAssertEqual(rig.backend.requests.count, 0)
    }

    func testTheAppStartsUnpairedInRiderMode() {
        let rig = PairingRig(store: launch())
        rig.service.load()
        XCTAssertEqual(ModePolicy.startMode(Mode.instructor.stored, paired: rig.service.paired, secureLock: true), .rider)
    }

    func testWithTheMarkNothingIsWipedWhateverTheDefaultsSay() throws {
        try Data().write(to: mark)
        for told in [false, true] {
            defaults.set(told, forKey: FirstLaunch.markerKey)
            let store = launch(reread: { XCTFail("the file is enough") })
            XCTAssertNotNil(store.load())
        }
        XCTAssertFalse(keychain.log.contains("delete"))
    }

    func testAnUpdateFromAnEarlierVersionKeepsThePairingAndMakesTheFile() throws {
        try pairedBefore()
        XCTAssertNotNil(launch().load())
        XCTAssertFalse(keychain.log.contains("delete"))
        XCTAssertEqual(flushed, [mark, base])
        XCTAssertEqual(Presence.of(mark), .there)
    }

    func testAMarkThatCannotBeReadDeletesNothingAndIsLookedForAgain() throws {
        try Data().write(to: mark)
        let faults: [Error] = [CocoaError(.fileReadNoPermission), CocoaError(.fileReadUnknown), DiskFlush.NotFlushed()]
        for fault in faults {
            let store = launch(look: { _ in throw fault })
            XCTAssertTrue(store is ClosedSecretStore, "\(fault)")
            XCTAssertEqual(keychain.log, [], "\(fault)")
            XCTAssertEqual(Presence.of(classes), .missing, "\(fault)")
        }
        XCTAssertNotNil(launch().load())
    }

    func testAnUpdateWhoseOldMarkReadsAsEmptyDeletesNothing() throws {
        // As when the system made the app's process before the first unlock, whenever it was opened.
        try FileManager.default.createDirectory(at: classes, withIntermediateDirectories: true)
        var reads = 0
        nothingDone(launch(reread: { reads += 1 }), "still empty")
        XCTAssertEqual(reads, 1)
        // Read again it is there: in the same start, or in the next one.
        let old = { self.defaults.set(true, forKey: FirstLaunch.markerKey) }
        XCTAssertNotNil(launch(reread: old).load())
        XCTAssertFalse(keychain.log.contains("delete"))
        XCTAssertEqual(Presence.of(mark), .there)
    }

    func testAClassFolderThatCannotBeSeenDeletesNothing() {
        let first = FirstLaunch(base: base, classesBefore: .unknown, defaults: defaults, reread: {})
        XCTAssertFalse(first.run {
            XCTFail("nothing is certain")
            return true
        })
    }

    func testAWipeThatFailsPairsNothingAndTheNextLaunchWipesAgain() {
        keychain.deleteStatus = errSecInteractionNotAllowed
        let store = launch()
        XCTAssertTrue(store is ClosedSecretStore)
        XCTAssertEqual(Presence.of(mark), .missing)
        XCTAssertFalse(defaults.bool(forKey: FirstLaunch.markerKey))
        XCTAssertFalse(keychain.log.contains("copy"))
        keychain.deleteStatus = nil
        XCTAssertTrue(launch().available())
        XCTAssertTrue(keychain.items.isEmpty)
    }

    func testAMarkThatCannotBeMadePairsNothing() {
        // Its folder is not there, so the file cannot be made.
        let nowhere = FirstLaunch(base: base.appendingPathComponent("gone"), classesBefore: .missing, defaults: defaults)
        XCTAssertFalse(nowhere.run { true })
        XCTAssertFalse(defaults.bool(forKey: FirstLaunch.markerKey))
    }

    func testAMarkThatWasNotFlushedIsFlushedAgainBeforeItIsTrusted() {
        // The file's own flush fails at the first start, and its name's at the second.
        flushFaults = [DiskFlush.NotFlushed(), nil, DiskFlush.NotFlushed()]
        for start in 1...2 {
            XCTAssertTrue(launch() is ClosedSecretStore, "start \(start)")
            XCTAssertEqual(Presence.of(mark), .there)
            XCTAssertFalse(defaults.bool(forKey: FirstLaunch.markerKey))
        }
        XCTAssertEqual(flushed, [mark, mark, base])
        XCTAssertTrue(launch().available())
        XCTAssertEqual(flushed, [mark, mark, base, mark, base])
        XCTAssertFalse(defaults.bool(forKey: FirstLaunch.markerKey), "only a first launch or an earlier version makes it")
    }
}
