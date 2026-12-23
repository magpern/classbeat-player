import XCTest
@testable import App

// The class cache's folder (issue #896): in Application Support, excluded from backup, read back
// from the system, and still excluded after the cache is cleared.
final class ClassCacheFolderTests: XCTestCase {
    private var base: URL!

    override func setUpWithError() throws {
        try super.setUpWithError()
        base = try ClassCacheFolder.applicationSupport().appendingPathComponent("test-" + UUID().uuidString, isDirectory: true)
    }

    override func tearDownWithError() throws {
        if let base = base, FileManager.default.fileExists(atPath: base.path) { try FileManager.default.removeItem(at: base) }
        try super.tearDownWithError()
    }

    func testTheFolderIsInApplicationSupport() throws {
        let support = try ClassCacheFolder.applicationSupport()
        XCTAssertTrue(support.path.contains("/Library/Application Support"), support.path)
        XCTAssertEqual(ClassCacheFolder(base: support).url.lastPathComponent, ClassCacheFolder.name)
        XCTAssertEqual(ClassCacheFolder(base: support).url.deletingLastPathComponent().standardizedFileURL, support.standardizedFileURL)
    }

    func testPrepareExcludesTheFolderFromBackup() throws {
        let folder = ClassCacheFolder(base: base)
        XCTAssertFalse(folder.excludedFromBackup())
        try folder.prepare()
        var isDirectory: ObjCBool = false
        XCTAssertTrue(FileManager.default.fileExists(atPath: folder.url.path, isDirectory: &isDirectory))
        XCTAssertTrue(isDirectory.boolValue)
        XCTAssertTrue(folder.excludedFromBackup())
        let values = try folder.url.resourceValues(forKeys: [.isExcludedFromBackupKey])
        XCTAssertEqual(values.isExcludedFromBackup, true)
    }

    func testALaunchWhoseCacheCannotBeKeptOutOfBackupNeverPairs() throws {
        // The base is a file, so the folder cannot be made.
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        let file = base.appendingPathComponent("not-a-folder")
        XCTAssertTrue(FileManager.default.createFile(atPath: file.path, contents: Data([0])))
        var opened = 0
        let made: () -> SecretStore = { opened += 1; return FakeStore() }
        let roots: [() throws -> URL] = [{ file }, { throw CocoaError(.fileNoSuchFile) }]
        for root in roots {
            let (store, cache) = ClassCacheFolder.launch(base: root, first: { _, _ in true }, store: made)
            XCTAssertTrue(cache is ClosedClassCache)
            XCTAssertTrue(store is ClosedSecretStore)
            XCTAssertFalse(store.available())
        }
        XCTAssertEqual(opened, 0, "the Keychain store is not opened")

        // Such a launch is unpaired and cannot pair; the ports clear nothing.
        let rig = PairingRig(store: ClosedSecretStore())
        rig.service.begin()
        XCTAssertFalse(rig.service.paired)
        XCTAssertEqual(rig.backend.requests.count, 0)
        PhonePairingPorts(cache: ClosedClassCache(), browser: FakeBrowser()).forgetCache()
    }

    func testALaunchWithAReadyCacheOpensTheStore() throws {
        let fake = FakeStore()
        var before: [Presence] = []
        let launch = {
            ClassCacheFolder.launch(base: { self.base }, first: { root, classes in
                XCTAssertEqual(root, self.base)
                before.append(classes)
                return true
            }, store: { fake })
        }
        let (store, cache) = launch()
        XCTAssertTrue(store === fake)
        _ = launch()
        XCTAssertEqual(before, [.missing, .there], "as it was before the launch made it")
        _ = try cache.claim(Accounts.a)
        let folder = ClassCacheFolder(base: base)
        XCTAssertTrue(folder.excludedFromBackup())
        XCTAssertTrue(FileManager.default.fileExists(atPath: folder.url.appendingPathComponent("cursor").path))
    }

    // Issue #1244: a folder that is there says that an earlier launch passed the first-launch check.
    func testALaunchThatMayNotReadTheKeychainMakesNoFolder() {
        let (store, cache) = ClassCacheFolder.launch(base: { self.base }, first: { _, _ in false }, store: { FakeStore() })
        XCTAssertTrue(store is ClosedSecretStore)
        XCTAssertTrue(cache is ClosedClassCache)
        XCTAssertEqual(Presence.of(ClassCacheFolder(base: base).url), .missing)
    }

    // Issue #1165: the pairing page goes to the browser outside, a web address only.
    func testThePairingPageOpensOutsideForAWebAddressOnly() {
        let browser = FakeBrowser()
        let ports = PhonePairingPorts(cache: ClosedClassCache(), browser: browser)
        for page in ["https://example.com/pair", "http://example.com/pair"] {
            XCTAssertTrue(ports.openPage(page), page)
        }
        for page in ["", "tel:123", "capacitor://localhost/rider.html", "file:///etc/hosts", "example.com/pair"] {
            XCTAssertFalse(ports.openPage(page), page)
        }
        XCTAssertEqual(browser.opened, ["https://example.com/pair", "http://example.com/pair"])
    }

    func testClearDeletesEveryClassAndTheFolderStaysExcluded() throws {
        let folder = ClassCacheFolder(base: base)
        try folder.prepare()
        let file = folder.url.appendingPathComponent("class.json")
        try Data("{}".utf8).write(to: file)
        try folder.clear()
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: folder.url.path))
        XCTAssertTrue(folder.excludedFromBackup())
    }

    func testForgettingTheCacheThroughThePortsClearsIt() throws {
        let folder = ClassCacheFolder(base: base)
        try folder.prepare()
        let file = folder.url.appendingPathComponent("class.json")
        try Data("{}".utf8).write(to: file)
        PhonePairingPorts(cache: FileClassCache(folder: folder), browser: FakeBrowser()).forgetCache()
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
        XCTAssertTrue(folder.excludedFromBackup())
    }
}
