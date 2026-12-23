import XCTest
@testable import App

// The mode is kept in the app's own defaults (issue #895), under its two keys, and read back. A switch that has
// not finished is marked by a file as well, which reads the same before the phone's first unlock; every doubt
// counts as a switch cut short.
final class DefaultsModeStoreTests: XCTestCase {
    private var suite = ""
    private var defaults: UserDefaults!
    private var base: URL!

    override func setUpWithError() throws {
        try super.setUpWithError()
        base = try ClassCacheFolder.applicationSupport().appendingPathComponent("test-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        suite = "classbeat.tests." + UUID().uuidString
        defaults = UserDefaults(suiteName: suite)
        // As at any start but the first.
        defaults.set(Mode.rider.stored, forKey: DefaultsModeStore.modeKey)
    }

    override func tearDownWithError() throws {
        defaults.removePersistentDomain(forName: suite)
        defaults = nil
        if let base = base { try FileManager.default.removeItem(at: base) }
        try super.tearDownWithError()
    }

    private var file: URL { base.appendingPathComponent(DefaultsModeStore.fileName) }

    private func store(reread: @escaping () -> Void = {}) -> DefaultsModeStore {
        DefaultsModeStore(defaults, base: base, reread: reread)
    }

    /// UserDefaults as they read in a process made before the first unlock.
    private func empty() { defaults.removePersistentDomain(forName: suite) }

    func testAFirstLaunchHoldsNoModeAndNoWipe() {
        empty()
        defaults.set(true, forKey: FirstLaunch.markerKey)
        XCTAssertNil(store().read())
        XCTAssertFalse(store().wipePending())
    }

    func testTheModeAndTheWipeMarkAreWrittenAndReadBack() throws {
        try store().write(Mode.instructor.stored)
        try store().setWipePending(true)
        XCTAssertEqual(defaults.string(forKey: DefaultsModeStore.modeKey), Mode.instructor.stored)
        XCTAssertEqual(Presence.of(file), .there)
        XCTAssertEqual(store().read(), Mode.instructor.stored)
        XCTAssertTrue(store().wipePending())
        try store().setWipePending(false)
        try store().write(Mode.rider.stored)
        XCTAssertEqual(Presence.of(file), .missing)
        XCTAssertEqual(store().read(), Mode.rider.stored)
        XCTAssertFalse(store().wipePending())
        // Once more, with nothing to remove.
        try store().setWipePending(false)
        XCTAssertFalse(store().wipePending())
    }

    func testTheKeysAreTheAppsOwn() {
        XCTAssertEqual(DefaultsModeStore.modeKey, "classbeat.mode")
        XCTAssertEqual(DefaultsModeStore.wipeKey, "classbeat.modeWipePending")
        // The two marks lie in one folder.
        XCTAssertNotEqual(DefaultsModeStore.fileName, FirstLaunch.fileName)
    }

    func testTheFileCountsWhateverTheDefaultsSay() throws {
        try store().setWipePending(true)
        defaults.set(false, forKey: DefaultsModeStore.wipeKey)
        XCTAssertTrue(store().wipePending())
        empty()
        XCTAssertTrue(store().wipePending())
    }

    func testAnOldFlagCountsWithNoFileAlsoWhenOnlyReadingAgainFindsIt() {
        defaults.set(true, forKey: DefaultsModeStore.wipeKey)
        XCTAssertTrue(store().wipePending())
        defaults.set(false, forKey: DefaultsModeStore.wipeKey)
        XCTAssertTrue(store(reread: { self.defaults.set(true, forKey: DefaultsModeStore.wipeKey) }).wipePending())
    }

    func testEveryDoubtCountsAsASwitchCutShort() {
        for fault in [CocoaError(.fileReadNoPermission), CocoaError(.fileReadUnknown)] {
            XCTAssertTrue(DefaultsModeStore(defaults, base: base, look: { _ in throw fault }, reread: {}).wipePending(), "\(fault)")
        }
        XCTAssertTrue(DefaultsModeStore(defaults, base: nil, reread: {}).wipePending(), "no folder")
        empty()
        XCTAssertTrue(store().wipePending(), "the defaults read as empty")
    }

    func testAFileThatCannotBeMadeOrFlushedLeavesTheFlagToCount() throws {
        let full = DefaultsModeStore(defaults, base: base.appendingPathComponent("gone"), reread: {})
        try full.setWipePending(true)
        XCTAssertTrue(full.wipePending())
        try full.setWipePending(false)
        XCTAssertFalse(full.wipePending())
        let unflushed = DefaultsModeStore(defaults, base: base, flush: { _ in throw DiskFlush.NotFlushed() }, reread: {})
        try unflushed.setWipePending(true)
        XCTAssertTrue(unflushed.wipePending())
    }

    /// The mark is on the disk before anything of a switch changes, and goes after the last change: of one that is
    /// done again, and of the one that a start after instructor mode makes.
    func testASwitchIsMarkedOnTheDiskBeforeItsFirstChangeUntilAfterItsLast() throws {
        for cutShort in [true, false] {
            defaults.set(Mode.instructor.stored, forKey: DefaultsModeStore.modeKey)
            if cutShort { try store().setWipePending(true) }
            var flushed: [URL] = []
            let marking = DefaultsModeStore(defaults, base: base, flush: { url in
                XCTAssertEqual(self.defaults.string(forKey: DefaultsModeStore.modeKey), Mode.instructor.stored, "nothing changed yet")
                flushed.append(url)
            }, reread: {})
            var drops = 0
            let made = try holder(marking, QuietScreen()) { done in
                XCTAssertEqual(flushed, [self.file, self.base])
                XCTAssertEqual(Presence.of(self.file), .there)
                drops += 1
                done(nil)
            }
            made.start()
            XCTAssertEqual(drops, ModePolicy.teardown.count, "\(cutShort)")
            XCTAssertEqual(made.current, .rider)
            XCTAssertEqual(store().read(), Mode.rider.stored)
            XCTAssertEqual(Presence.of(file), .missing)
        }
    }

    /// The mode is read after UserDefaults are read from the disk again, so one that shows only then counts.
    func testInstructorModeThatOnlyReadingAgainFindsIsDroppedToo() throws {
        empty()
        let late = store(reread: { self.defaults.set(Mode.instructor.stored, forKey: DefaultsModeStore.modeKey) })
        var drops = 0
        let made = try holder(late, QuietScreen()) { done in
            drops += 1
            done(nil)
        }
        made.start()
        XCTAssertEqual(drops, ModePolicy.teardown.count)
        XCTAssertEqual(made.pending, .lock)
    }

    /// The app is stopped at each step of a switch, and its next start finds UserDefaults empty.
    func testASwitchStoppedAnywhereIsDroppedAgainAtTheNextStart() throws {
        // At each drop; before the first, with only the mark made; and after the last, with the mark still there.
        for stop in 0...(ModePolicy.teardown.count + 1) {
            defaults.set(Mode.rider.stored, forKey: DefaultsModeStore.modeKey)
            try store().setWipePending(true)
            if stop > 0 {
                var left = stop
                let cut = try holder(store(), QuietScreen()) { done in
                    left -= 1
                    if left > 0 { done(nil) }
                }
                cut.start()
                if stop <= ModePolicy.teardown.count {
                    XCTAssertNil(cut.current, "\(stop)")
                } else {
                    XCTAssertEqual(cut.current, .rider)
                    // Its removal did not reach the disk.
                    try Data().write(to: file)
                }
            }
            XCTAssertEqual(Presence.of(file), .there, "\(stop)")
            empty()
            var again = 0
            let screen = QuietScreen()
            let next = try holder(store(), screen) { done in
                again += 1
                XCTAssertFalse(screen.opened, "\(stop)")
                done(nil)
            }
            next.start()
            XCTAssertEqual(again, ModePolicy.teardown.count, "\(stop)")
            XCTAssertEqual(next.current, .rider, "\(stop)")
            XCTAssertFalse(store().wipePending(), "\(stop)")
        }
    }

    /// The holder does not keep its screen, so the test does.
    private var screens: [QuietScreen] = []

    private func holder(
        _ store: ModeStore, _ screen: QuietScreen, _ drop: @escaping (@escaping (Error?) -> Void) -> Void
    ) throws -> ModeHolder {
        screens.append(screen)
        return try ModeHolder(store: store, device: OpenDevice(), effects: screen, parts: ModePolicy.teardown.map { Teardown(name: $0, drop: drop) })
    }
}

/// A paired phone with a passcode.
private final class OpenDevice: Device {
    let paired = true
    let secureLock = true
}

/// Shows nothing, and notes that a page was opened.
private final class QuietScreen: ModeEffects {
    private(set) var opened = false
    func closeBridge() {}
    func open(_ mode: Mode) { opened = true }
    func askLock() {}
    func showNoLock() {}
    func askRiderQuestion() {}
    func showSwitching(_ mode: Mode) {}
    func fatal(_ failed: [String]) { XCTFail("\(failed)") }
}
