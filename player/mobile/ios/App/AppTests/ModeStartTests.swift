import XCTest
@testable import App

// What a start drops, by the mode the app ended in, and wherever the app is stopped on the way to rider mode: the
// same cases as Android's ModeStartTest.kt.
final class ModeStartTests: XCTestCase {
    private struct Stuck: Error {}

    /// What outlives the app: the stored mode, the mark of a switch, and what each part still holds.
    private final class Phone {
        var mode: String?
        var marked = false
        var held = Set(ModePolicy.teardown)

        init(_ mode: String?) { self.mode = mode }
    }

    private final class Lock: Device {
        let paired: Bool
        let secureLock: Bool

        init(paired: Bool, secureLock: Bool) {
            self.paired = paired
            self.secureLock = secureLock
        }
    }

    /// One run of the app. Once `left` more steps have changed the phone it is stopped, and nothing it does counts.
    private final class Run: ModeStore, ModeEffects {
        let phone: Phone
        let stuck: String?
        var log: [String] = []
        var opened: [Mode] = []
        var left = Int.max

        /// The end of the last part's drop, when the test holds it.
        var held: ((Error?) -> Void)?
        var holds = false
        var storeFails = false

        init(_ phone: Phone, stuck: String? = nil) {
            self.phone = phone
            self.stuck = stuck
        }

        private func step(_ name: String, _ change: () -> Void) {
            if left == 0 { return }
            left -= 1
            log.append(name)
            change()
        }

        func read() -> String? { phone.mode }
        func write(_ value: String) throws {
            if storeFails { throw Stuck() }
            step("write \(value)") { phone.mode = value }
        }

        func wipePending() -> Bool { phone.marked }
        func setWipePending(_ pending: Bool) throws { step(pending ? "mark" : "unmark") { phone.marked = pending } }

        func open(_ mode: Mode) {
            if left == 0 { return }
            log.append("open \(mode.stored)")
            opened.append(mode)
        }

        func closeBridge() {}
        func askLock() { log.append("askLock") }
        func showNoLock() {}
        func askRiderQuestion() {}
        func showSwitching(_ mode: Mode) {}
        func fatal(_ failed: [String]) { log.append("fatal \(failed)") }

        func holder(paired: Bool = true, lock: Bool = true) throws -> ModeHolder {
            let parts = ModePolicy.teardown.map { name in
                Teardown(name: name) { [unowned self] done in
                    if name == self.stuck { throw Stuck() }
                    self.step("drop \(name)") { _ = self.phone.held.remove(name) }
                    if self.holds && name == ModePolicy.teardown.last { self.held = done } else { done(nil) }
                }
            }
            return try ModeHolder(store: self, device: Lock(paired: paired, secureLock: lock), effects: self, parts: parts)
        }
    }

    private let change = ["mark", "write rider"] + ModePolicy.teardown.map { "drop \($0)" } + ["unmark", "open rider"]
    private let start = ["mark"] + ModePolicy.teardown.map { "drop \($0)" } + ["unmark", "write rider", "open rider"]

    func testAStartAfterInstructorModeDropsEveryPartBeforeRiderModeOpensPairedOrNot() throws {
        for (paired, lock) in [(true, true), (true, false), (false, true), (false, false)] {
            let run = Run(Phone("instructor"))
            try run.holder(paired: paired, lock: lock).start()
            XCTAssertEqual(run.log, start + (paired && lock ? ["askLock"] : []))
        }
    }

    func testARiderWhoNeverLeftRiderModeKeepsEverything() throws {
        for stored in ["rider", nil, "", "INSTRUCTOR"] {
            let run = Run(Phone(stored))
            try run.holder().start()
            XCTAssertEqual(run.log, ["write rider", "open rider"])
            XCTAssertEqual(run.phone.held, Set(ModePolicy.teardown))
        }
    }

    /// Wherever `act` is stopped, the start after it opens rider mode with nothing left, and leaves no mark.
    private func stoppedAnywhere(_ all: [String], _ ready: (Run) throws -> ModeHolder, _ act: (ModeHolder) -> Void) throws {
        // Every step of a switch, and the last time all of them but the page's opening.
        for steps in all.indices {
            let phone = Phone("instructor")
            let cut = Run(phone)
            let holder = try ready(cut)
            phone.held = Set(ModePolicy.teardown)
            cut.log = []
            cut.left = steps
            act(holder)
            XCTAssertEqual(cut.log, Array(all.prefix(steps)))
            let next = Run(phone)
            try next.holder(lock: false).start()
            XCTAssertEqual(next.opened, [.rider], "\(steps)")
            XCTAssertEqual(phone.held, [], "\(steps)")
            XCTAssertFalse(phone.marked, "\(steps)")
            XCTAssertEqual(phone.mode, "rider", "\(steps)")
        }
    }

    func testAStartAfterInstructorModeThatIsStoppedAnywhereLeavesNothingAtTheNextOne() throws {
        try stoppedAnywhere(start, { try $0.holder(lock: false) }, { $0.start() })
    }

    func testAStartStoppedBeforeRiderModeIsStoredAsksForTheLockAtTheNextOne() throws {
        for steps in 0...start.firstIndex(of: "write rider")! {
            let phone = Phone("instructor")
            let cut = Run(phone)
            cut.left = steps
            try cut.holder().start()
            XCTAssertEqual(phone.mode, "instructor", "\(steps)")
            let next = Run(phone)
            try next.holder().start()
            XCTAssertEqual(next.log, start + ["askLock"], "\(steps)")
        }
    }

    func testAStartThatCannotStoreRiderModeOpensNothingAndTheNextOneMakesItAgain() throws {
        let phone = Phone("instructor")
        let run = Run(phone)
        run.storeFails = true
        try run.holder().start()
        XCTAssertEqual(run.log.last, "fatal [\"\(ModeHolder.storeFailure)\"]")
        XCTAssertEqual(run.opened, [])
        let next = Run(phone)
        try next.holder().start()
        XCTAssertEqual(next.log, start + ["askLock"])
    }

    /// The scene goes while a start still drops: closed, or with nothing left that holds its screen. The end of the
    /// drop, failed or not, does nothing, and the next start drops everything again.
    func testADropThatEndsAfterTheSceneWentOpensNothingAndKeepsTheMarkAtAStart() throws {
        for (closes, error) in [(true, nil), (true, Stuck()), (false, nil), (false, Stuck())] as [(Bool, Error?)] {
            let phone = Phone("instructor")
            let store = Run(phone)
            var screen: Run? = Run(phone)
            weak var seen = screen
            var end: ((Error?) -> Void)?
            let parts = ModePolicy.teardown.map { name in
                Teardown(name: name) { done in
                    if name == ModePolicy.teardown.last { end = done } else { done(nil) }
                }
            }
            let holder = try ModeHolder(store: store, device: Lock(paired: true, secureLock: true), effects: screen!, parts: parts)
            holder.start()
            XCTAssertNil(holder.current)
            XCTAssertTrue(phone.marked)
            if closes { holder.close() } else { screen = nil }
            XCTAssertEqual(seen == nil, !closes)
            end!(error)
            XCTAssertNil(holder.current)
            XCTAssertNil(holder.pending)
            XCTAssertEqual(screen?.log ?? [], [])
            XCTAssertEqual(store.log, ["mark"])
            XCTAssertTrue(phone.marked)
            let next = Run(phone)
            try next.holder().start()
            XCTAssertEqual(next.log, start + ["askLock"])
            XCTAssertEqual(phone.held, [])
            XCTAssertFalse(phone.marked)
        }
    }

    func testADropThatEndsAfterTheSceneWentOpensNothingAndKeepsTheMarkOnTheWayToInstructorMode() throws {
        let phone = Phone("rider")
        let run = Run(phone)
        let holder = try run.holder()
        holder.start()
        _ = holder.askInstructor()
        run.holds = true
        XCTAssertTrue(holder.lockAnswered(true))
        holder.close()
        run.held!(nil)
        XCTAssertEqual(run.opened, [.rider])
        XCTAssertEqual(phone.mode, "rider")
        XCTAssertTrue(phone.marked)
    }

    func testAnOldDropThatEndsBesideTheNextScenesStartLeavesItsMarkAlone() throws {
        let phone = Phone("instructor")
        let old = Run(phone)
        old.holds = true
        let gone = try old.holder()
        gone.start()
        gone.close()
        let next = Run(phone)
        next.holds = true
        let holder = try next.holder()
        holder.start()
        old.held!(nil)
        XCTAssertTrue(phone.marked)
        XCTAssertEqual(next.opened, [])
        next.held!(nil)
        XCTAssertEqual(holder.current, .rider)
        XCTAssertFalse(phone.marked)
        XCTAssertNil(gone.current)
        XCTAssertEqual(old.opened, [])
    }

    func testNothingSwitchesOnceTheSceneIsGone() throws {
        let run = Run(Phone("rider"))
        let holder = try run.holder()
        holder.start()
        _ = holder.askInstructor()
        holder.close()
        run.log = []
        XCTAssertFalse(holder.lockAnswered(true))
        XCTAssertEqual(run.log, [])
    }

    func testASwitchToRiderModeThatIsStoppedAnywhereLeavesNothingAtTheNextStart() throws {
        try stoppedAnywhere(change, { run in
            let holder = try run.holder()
            holder.start()
            XCTAssertTrue(holder.lockAnswered(true))
            return holder
        }, { holder in
            _ = holder.askRider()
            _ = holder.riderAnswered(true)
        })
    }

    func testAPartThatCannotBeDroppedAtAStartStopsTheAppMarkedAndTheNextStartDropsIt() throws {
        for part in ModePolicy.teardown {
            let phone = Phone("instructor")
            let run = Run(phone, stuck: part)
            try run.holder().start()
            XCTAssertEqual(run.log.last, "fatal [\"\(part)\"]")
            XCTAssertEqual(run.opened, [], part)
            XCTAssertTrue(phone.marked, part)
            let next = Run(phone)
            try next.holder().start()
            XCTAssertEqual(next.opened, [.rider], part)
            XCTAssertEqual(phone.held, [], part)
            XCTAssertFalse(phone.marked, part)
        }
    }
}
