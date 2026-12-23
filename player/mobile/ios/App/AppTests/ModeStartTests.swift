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
        func write(_ value: String) throws { step("write \(value)") { phone.mode = value } }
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
                    done(nil)
                }
            }
            return try ModeHolder(store: self, device: Lock(paired: paired, secureLock: lock), effects: self, parts: parts)
        }
    }

    private let change = ["mark", "write rider"] + ModePolicy.teardown.map { "drop \($0)" } + ["unmark", "open rider"]

    func testAStartAfterInstructorModeDropsEveryPartBeforeRiderModeOpensPairedOrNot() throws {
        for (paired, lock) in [(true, true), (true, false), (false, true), (false, false)] {
            let run = Run(Phone("instructor"))
            try run.holder(paired: paired, lock: lock).start()
            XCTAssertEqual(run.log, change + (paired && lock ? ["askLock"] : []))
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
    private func stoppedAnywhere(_ ready: (Run) throws -> ModeHolder, _ act: (ModeHolder) -> Void) throws {
        // Every step of a switch, and the last time all of them but the page's opening.
        for steps in change.indices {
            let phone = Phone("instructor")
            let cut = Run(phone)
            let holder = try ready(cut)
            phone.held = Set(ModePolicy.teardown)
            cut.log = []
            cut.left = steps
            act(holder)
            XCTAssertEqual(cut.log, Array(change.prefix(steps)))
            let next = Run(phone)
            try next.holder(lock: false).start()
            XCTAssertEqual(next.opened, [.rider], "\(steps)")
            XCTAssertEqual(phone.held, [], "\(steps)")
            XCTAssertFalse(phone.marked, "\(steps)")
            XCTAssertEqual(phone.mode, "rider", "\(steps)")
        }
    }

    func testAStartAfterInstructorModeThatIsStoppedAnywhereLeavesNothingAtTheNextOne() throws {
        try stoppedAnywhere({ try $0.holder(lock: false) }, { $0.start() })
    }

    func testASwitchToRiderModeThatIsStoppedAnywhereLeavesNothingAtTheNextStart() throws {
        try stoppedAnywhere({ run in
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
