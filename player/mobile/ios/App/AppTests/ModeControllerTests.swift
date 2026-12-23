import XCTest
@testable import App

// The iOS edge of the mode holder (issue #895), with the device owner's authentication faked: every
// entry to instructor mode asks it afresh, a device with no passcode has no instructor mode, a
// failed or cancelled check stays in rider mode, and the page reaches only the current mode's plugin.
final class ModeControllerTests: XCTestCase {
    private final class FakeLock: ScreenLock {
        var isSet = true
        var asks = 0
        var done: ((Bool) -> Void)?

        func ask(_ done: @escaping (Bool) -> Void) {
            asks += 1
            self.done = done
        }

        func answer(_ passed: Bool) {
            let done = self.done
            self.done = nil
            done?(passed)
        }
    }

    private final class FakeScreens: ModeScreens {
        var log: [String] = []
        var stay: (() -> Void)?
        var toRider: (() -> Void)?
        var unpair: (() -> Void)?

        func noLock(stay: @escaping () -> Void) {
            log.append("noLock")
            self.stay = stay
        }

        func riderQuestion(stay: @escaping () -> Void, switch: @escaping () -> Void) {
            log.append("question")
            self.stay = stay
            toRider = `switch`
        }

        func unpairQuestion(stay: @escaping () -> Void, unpair: @escaping () -> Void) {
            log.append("unpair")
            self.stay = stay
            self.unpair = unpair
        }

        func switching(rider: Bool) { log.append(rider ? "switching rider" : "switching instructor") }

        func hide() { log.append("hide") }
    }

    private final class FakeLoader: PageLoader {
        var paths: [String] = []
        func load(_ path: String) { paths.append(path) }
    }

    private final class FakeCall: PageCall {
        var answers: [[String: Any]] = []
        var refusals = 0

        func answer(_ data: [String: Any]) { answers.append(data) }
        func refuse() { refusals += 1 }

        var result: String? { answers.count == 1 && refusals == 0 ? answers[0]["result"] as? String : nil }
        var refusedOnly: Bool { answers.isEmpty && refusals == 1 }
    }

    private final class PairedDevice: Device {
        private let lock: ScreenLock
        var paired = true
        init(lock: ScreenLock) { self.lock = lock }
        var secureLock: Bool { lock.isSet }
    }

    private final class MemoryStore: ModeStore {
        var value: String?
        var wipe = false
        func read() -> String? { value }
        func write(_ value: String) throws { self.value = value }
        func wipePending() -> Bool { wipe }
        func setWipePending(_ pending: Bool) throws { wipe = pending }
    }

    private var lock: FakeLock!
    private var screens: FakeScreens!
    private var loader: FakeLoader!
    private var device: PairedDevice!
    private var store: MemoryStore!
    private var flag: FakeFlag!
    private var displays: FakeDisplays!
    private var surface: FakeSurface!
    private var stops: [[String]] = []
    private var tokens: [String] = []
    private var controller: ModeController!
    private var rig: PairingRig!
    private var pairingScreens: FakePairingScreens!
    private var riderLive: FakeRiderTransport!
    private var cache: MemoryCache!

    override func setUp() {
        super.setUp()
        lock = FakeLock()
        screens = FakeScreens()
        loader = FakeLoader()
        device = PairedDevice(lock: lock)
        store = MemoryStore()
        flag = FakeFlag()
        displays = FakeDisplays()
        surface = FakeSurface()
        stops = []
        tokens = []
        rig = PairingRig()
        pairingScreens = FakePairingScreens()
        riderLive = FakeRiderTransport()
        cache = MemoryCache()
        controller = ModeController(
            lock: lock,
            screens: screens,
            loader: loader,
            pairing: rig.ui(pairingScreens),
            awake: KeepAwake(flag),
            display: ExternalDisplay(source: displays, surface: surface),
            rider: RiderSession(transport: riderLive),
            classes: InstructorIntents(pairing: rig.service, cache: cache, transport: rig.backend, work: HeldWork()),
            secrets: { [unowned self] in self.tokens },
            stop: { [unowned self] failed in self.stops.append(failed) }
        )
    }

    private func parts() -> [Teardown] {
        ModePolicy.teardown.map { name in Teardown(name: name) { done in done(nil) } }
    }

    /// Starts in rider mode with its page up.
    private func startInRider(file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertNoThrow(try controller.start(device: device, store: store, parts: parts()), file: file, line: line)
        controller.shown(PageOpener.blank)
        controller.shown("/rider.html")
        XCTAssertEqual(controller.current, .rider, file: file, line: line)
        XCTAssertEqual(controller.exposed, "RiderMode", file: file, line: line)
        XCTAssertEqual(loader.paths, ["/index.html", "/rider.html"], file: file, line: line)
        // The start page hides the screens; each test then reads only its own steps.
        XCTAssertEqual(screens.log, ["hide"], file: file, line: line)
        screens.log = []
    }

    private func call(_ plugin: Mode, _ name: String, _ args: [String: Any] = [:]) -> FakeCall {
        let call = FakeCall()
        controller.handle(plugin, name, args, call)
        return call
    }

    /// From rider mode through a passing lock to instructor mode with its page up.
    private func enterInstructor(file: StaticString = #filePath, line: UInt = #line) {
        startInRider(file: file, line: line)
        let ask = call(.rider, "askInstructorMode")
        lock.answer(true)
        // The page that asked is replaced, so its call ends with the refused word.
        XCTAssertTrue(ask.refusedOnly, file: file, line: line)
        controller.shown(PageOpener.blank)
        controller.shown("/instructor.html")
        XCTAssertEqual(controller.current, .instructor, file: file, line: line)
        XCTAssertEqual(controller.exposed, "InstructorMode", file: file, line: line)
    }

    func testTheWrongTeardownIsRefused() {
        XCTAssertThrowsError(try controller.start(device: device, store: store, parts: Array(parts().dropLast())))
    }

    func testEveryEntryAsksTheLockAfresh() {
        startInRider()
        let first = call(.rider, "askInstructorMode")
        XCTAssertEqual(lock.asks, 1)
        lock.answer(false)
        XCTAssertEqual(first.result, "notConfirmed")
        let second = call(.rider, "askInstructorMode")
        XCTAssertEqual(lock.asks, 2)
        lock.answer(true)
        XCTAssertTrue(second.refusedOnly)
        controller.shown(PageOpener.blank)
        controller.shown("/instructor.html")
        // Back to rider mode and in again: asked a third time, never reusing a pass.
        let toRider = call(.instructor, "askRiderMode")
        screens.toRider?()
        XCTAssertTrue(toRider.refusedOnly)
        controller.shown(PageOpener.blank)
        controller.shown("/rider.html")
        XCTAssertEqual(controller.current, .rider)
        _ = call(.rider, "askInstructorMode")
        XCTAssertEqual(lock.asks, 3)
    }

    func testAFailedOrCancelledCheckStaysInRiderMode() {
        startInRider()
        let ask = call(.rider, "askInstructorMode")
        lock.answer(false)
        XCTAssertEqual(ask.result, "notConfirmed")
        XCTAssertEqual(controller.current, .rider)
        XCTAssertEqual(controller.exposed, "RiderMode")
        XCTAssertEqual(screens.log, ["hide"])
        XCTAssertEqual(loader.paths, ["/index.html", "/rider.html"])
        XCTAssertEqual(store.value, Mode.rider.stored)
        XCTAssertFalse(controller.mayShow("/instructor.html"))
    }

    func testWithNoPasscodeThereIsNoInstructorModeAndTheScreenSaysAPasscodeIsNeeded() {
        lock.isSet = false
        startInRider()
        let ask = call(.rider, "askInstructorMode")
        XCTAssertEqual(lock.asks, 0)
        XCTAssertEqual(screens.log, ["noLock"])
        XCTAssertNil(ask.result)
        screens.stay?()
        XCTAssertEqual(ask.result, "stayed")
        XCTAssertEqual(controller.current, .rider)
        XCTAssertEqual(controller.exposed, "RiderMode")
        XCTAssertEqual(lock.asks, 0)
    }

    func testThePasscodeScreenSaysAPasscodeIsNeeded() {
        XCTAssertEqual(AlertScreens.noLockTitle, "A passcode is needed")
        XCTAssertTrue(AlertScreens.noLockMessage.contains("needs a passcode"))
        XCTAssertEqual(AlertScreens.noLockStay, "Stay in rider mode")
        XCTAssertFalse(DeviceLock.reason.isEmpty)
    }

    func testBackInTheAppAfterSettingAPasscodeAsksTheLock() {
        lock.isSet = false
        startInRider()
        let ask = call(.rider, "askInstructorMode")
        controller.resumed()
        XCTAssertEqual(lock.asks, 0, "still no passcode: nothing to ask")
        lock.isSet = true
        controller.resumed()
        XCTAssertEqual(lock.asks, 1)
        lock.answer(false)
        XCTAssertEqual(ask.result, "notConfirmed")
        XCTAssertEqual(controller.current, .rider)
    }

    func testAPassingCheckOpensInstructorModeThroughTheBlankPage() {
        startInRider()
        let ask = call(.rider, "askInstructorMode")
        lock.answer(true)
        XCTAssertTrue(ask.refusedOnly)
        // Every part dropped at once, so the holder is in instructor mode; its plugin waits for the blank page.
        XCTAssertEqual(controller.current, .instructor)
        XCTAssertNil(controller.exposed)
        XCTAssertEqual(screens.log, ["switching instructor"])
        XCTAssertEqual(loader.paths.suffix(1), ["/index.html"])
        XCTAssertFalse(controller.mayShow("/instructor.html"), "nothing but the blank page while the last one clears")
        XCTAssertTrue(controller.mayShow("/index.html"))
        controller.shown(PageOpener.blank)
        XCTAssertEqual(controller.exposed, "InstructorMode")
        XCTAssertEqual(loader.paths.suffix(1), ["/instructor.html"])
        controller.shown("/instructor.html")
        XCTAssertEqual(screens.log.last, "hide")
        XCTAssertEqual(controller.current, .instructor)
        XCTAssertEqual(store.value, Mode.instructor.stored)
        XCTAssertTrue(controller.mayShow("/room.html"))
        XCTAssertFalse(controller.mayShow("/rider.html"))
    }

    func testALockAnswerNobodyAskedForOpensNothing() {
        startInRider()
        controller.lockAnswered(true)
        XCTAssertEqual(controller.current, .rider)
        XCTAssertEqual(controller.exposed, "RiderMode")
    }

    func testTheFollowIntentAnswersUnavailable() {
        enterInstructor()
        let access = call(.instructor, "followAccess")
        XCTAssertEqual(access.answers.count, 1)
        XCTAssertEqual(access.answers.first?["granted"] as? Bool, false)
        XCTAssertEqual(access.answers.first?["state"] as? String, "unavailable")
        let follow = call(.instructor, "follow")
        XCTAssertEqual(follow.answers.count, 1)
        XCTAssertEqual(follow.answers.first?["state"] as? String, "unavailable")
        XCTAssertEqual(follow.answers.first?.count, 1)
    }

    func testOnlyTheCurrentModesPluginIsServed() {
        startInRider()
        XCTAssertTrue(call(.instructor, "follow").refusedOnly, "instructor plugin in rider mode")
        XCTAssertTrue(call(.rider, "follow").refusedOnly, "an instructor intent on the rider plugin")
        XCTAssertTrue(call(.rider, "nope").refusedOnly, "an unknown intent")
        XCTAssertTrue(call(.rider, "join", ["session": "s"]).refusedOnly, "a missing argument")
        XCTAssertTrue(call(.rider, "leave", ["x": 1]).refusedOnly, "an unexpected argument")
        XCTAssertEqual(call(.rider, "leave").answers.first?["result"] as? String, "left")
        XCTAssertTrue(call(.rider, "join", ["session": "s", "nickname": "n"]).refusedOnly, "not a session code")
        let join = call(.rider, "join", ["session": "KXPD-RMTB", "nickname": "Sam"])
        riderLive.answerJoin(.unreachable)
        XCTAssertEqual(join.result, "unreachable")
    }

    func testBetweenModesEveryCallIsRefused() {
        startInRider()
        _ = call(.rider, "askInstructorMode")
        lock.answer(true)
        XCTAssertTrue(call(.rider, "leave").refusedOnly)
        XCTAssertTrue(call(.instructor, "follow").refusedOnly)
        controller.shown(PageOpener.blank)
        // Instructor mode's plugin is on now, and only it.
        XCTAssertTrue(call(.rider, "leave").refusedOnly)
        XCTAssertEqual(call(.instructor, "follow").answers.count, 1)
    }

    func testAnAnswerThatWouldCarryATokenIsRefused() {
        startInRider()
        tokens = [Secrets.token()]
        XCTAssertEqual(call(.rider, "leave").answers.count, 1)
        tokens = ["unreachable"]
        let join = call(.rider, "join", ["session": "KXPD-RMTB", "nickname": "Sam"])
        riderLive.answerJoin(.unreachable)
        XCTAssertTrue(join.refusedOnly)
    }

    // Rider mode's live session (issue #898).

    /// Joined to a session in rider mode, with the live link open and its `hello` out.
    private func joinedAndOpen(file: StaticString = #filePath, line: UInt = #line) -> FakeRiderTransport.Link {
        startInRider(file: file, line: line)
        let join = call(.rider, "join", ["session": "KXPD-RMTB", "nickname": "Sam"])
        riderLive.answerJoin(RiderFixtures.joinedAnswer)
        XCTAssertEqual(join.result, "joined", file: file, line: line)
        XCTAssertEqual(call(.rider, "open").result, "opening", file: file, line: line)
        let link = riderLive.links.last!
        link.events.opened()
        return link
    }

    func testTheRiderTokenStaysNativeHelloCarriesItAndNoAnswerMayHoldIt() {
        let link = joinedAndOpen()
        XCTAssertEqual(link.sent.count, 1)
        XCTAssertEqual(RiderFixtures.object(link.sent[0])?["token"] as? String, RiderFixtures.token)
        XCTAssertEqual(call(.rider, "receive").answers.first?["kind"] as? String, "opened")
        // The controller's last check holds the rider token too, whoever builds the answer.
        XCTAssertFalse(controller.answers.mayAnswer(["x": RiderFixtures.token]))
        XCTAssertFalse(controller.answers.mayAnswer(["x": String(RiderFixtures.token.dropFirst(10))]))
        XCTAssertTrue(controller.answers.mayAnswer(["kind": "opened"]))
        let waiting = call(.rider, "receive")
        let status = RiderExamples.text("host-status/connected.json")
        link.events.text(status)
        XCTAssertEqual(waiting.answers.first?["text"] as? String, status)
        XCTAssertEqual(call(.rider, "leave").result, "left")
        XCTAssertTrue(link.closed)
        XCTAssertTrue(controller.answers.mayAnswer(["x": RiderFixtures.token]), "the token went with the session")
    }

    func testAnEventAfterRiderModeClosedIsRefusedNotSentToTheNextPage() {
        let link = joinedAndOpen()
        _ = call(.rider, "receive")
        let waiting = call(.rider, "receive")
        XCTAssertTrue(waiting.answers.isEmpty && waiting.refusals == 0)
        _ = call(.rider, "askInstructorMode")
        lock.answer(true)
        link.events.text(RiderExamples.text("host-status/connected.json"))
        XCTAssertTrue(waiting.refusedOnly)
    }

    func testTheSwitchsRiderSessionPartDropsTheSession() {
        let live = FakeRiderTransport()
        let session = RiderSession(transport: live)
        session.join("KXPD-RMTB", "Sam") { _ in }
        live.answerJoin(RiderFixtures.joinedAnswer)
        session.open { _ in }
        XCTAssertTrue(session.joined)
        let parts = ModeParts.teardown(rider: session)
        XCTAssertEqual(parts.map { $0.name }, ModePolicy.teardown)
        var done: [Error?] = []
        XCTAssertNoThrow(try parts.first { $0.name == "riderSession" }?.drop { done.append($0) })
        XCTAssertEqual(done.count, 1)
        XCTAssertNil(done.first ?? nil)
        XCTAssertFalse(session.joined)
        XCTAssertEqual(live.links.first?.closed, true)
    }

    func testTheWayInFollowsThePairing() {
        startInRider()
        XCTAssertEqual(call(.rider, "instructorWay").answers.first?["way"] as? String, "lock")
        device.paired = false
        XCTAssertEqual(call(.rider, "instructorWay").answers.first?["way"] as? String, "pair")
        // The strip's key opens the native pairing screen, which asks the server for a code.
        let ask = call(.rider, "askInstructorMode")
        XCTAssertNil(ask.result)
        XCTAssertEqual(pairingScreens.shows, 1)
        XCTAssertEqual(rig.backend.requests.count, 1)
        XCTAssertEqual(lock.asks, 0)
        pairingScreens.press("Cancel")
        XCTAssertEqual(ask.result, "stayed")
        XCTAssertEqual(controller.current, .rider)
    }

    /// Issue #925: a pairing made from rider mode goes on to the screen lock, as the key now would.
    func testAPairingMadeFromRiderModeGoesOnToTheLock() {
        device.paired = false
        startInRider()
        let ask = call(.rider, "askInstructorMode")
        rig.backend.ok(FakeBackend.startBody())
        rig.ports.fireNext()
        rig.backend.ok(FakeBackend.tokenBody())
        device.paired = true
        XCTAssertEqual(lock.asks, 0, "nothing is asked before Continue")
        pairingScreens.press("Continue")
        XCTAssertEqual(lock.asks, 1)
        lock.answer(true)
        XCTAssertTrue(ask.refusedOnly)
        controller.shown(PageOpener.blank)
        controller.shown("/instructor.html")
        XCTAssertEqual(controller.current, .instructor)
    }

    func testPairAgainOpensThePairingScreenInInstructorMode() {
        enterInstructor()
        let again = call(.instructor, "pairAgain")
        XCTAssertEqual(pairingScreens.shows, 1)
        XCTAssertTrue(call(.instructor, "pairAgain").refusedOnly, "one at a time")
        pairingScreens.press("Cancel")
        XCTAssertEqual(again.result, "stayed")
        XCTAssertEqual(controller.current, .instructor)
        XCTAssertEqual(lock.asks, 1, "no lock asked from instructor mode")
    }

    func testUnpairAsksFirstAndStayKeepsThePairing() {
        rig.pair()
        enterInstructor()
        let unpair = call(.instructor, "unpair")
        XCTAssertEqual(screens.log.last, "unpair")
        XCTAssertNil(unpair.result)
        screens.stay?()
        XCTAssertEqual(unpair.result, "stayed")
        XCTAssertEqual(rig.store.deletes, 0)
        XCTAssertNotNil(rig.store.text)
        XCTAssertEqual(controller.current, .instructor)
        XCTAssertTrue(call(.rider, "unpair").refusedOnly, "not from rider mode's plugin")
    }

    func testLeavingTheAppDuringTheUnpairQuestionStays() {
        rig.pair()
        enterInstructor()
        let unpair = call(.instructor, "unpair")
        controller.stopped()
        XCTAssertEqual(unpair.result, "stayed")
        // An "Unpair" tapped on the question left behind does nothing.
        screens.unpair?()
        XCTAssertEqual(unpair.answers.count, 1)
        XCTAssertEqual(rig.store.deletes, 0)
        XCTAssertTrue(rig.service.paired)
    }

    func testUnpairDeletesTheTokenAndTheClassesAndOpensRiderMode() {
        rig.pair()
        enterInstructor()
        let unpair = call(.instructor, "unpair")
        screens.unpair?()
        XCTAssertEqual(unpair.result, "unpaired")
        XCTAssertNil(rig.store.text)
        XCTAssertGreaterThanOrEqual(rig.store.deletes, 1)
        XCTAssertEqual(rig.ports.cacheForgets, 1)
        XCTAssertEqual(rig.backend.requests.last?.description, "DELETE /api/player/device (with the device token)")
        XCTAssertEqual(screens.log.last, "switching rider")
        controller.shown(PageOpener.blank)
        controller.shown("/rider.html")
        XCTAssertEqual(controller.current, .rider)
        XCTAssertEqual(controller.exposed, "RiderMode")
    }

    /// The scene goes while a start still drops the web storage: the end of the drop loads nothing and asks nothing.
    func testADropThatEndsAfterTheSceneWentLoadsNoPage() throws {
        store.value = Mode.instructor.stored
        var end: ((Error?) -> Void)?
        let slow = ModePolicy.teardown.map { name in
            Teardown(name: name) { done in
                if name == "webStorage" { end = done } else { done(nil) }
            }
        }
        try controller.start(device: device, store: store, parts: slow)
        XCTAssertEqual(screens.log, ["switching rider"])
        controller.close()
        end!(nil)
        XCTAssertEqual(loader.paths, [])
        XCTAssertEqual(lock.asks, 0)
        XCTAssertNil(controller.current)
        XCTAssertEqual(store.value, Mode.instructor.stored)
    }

    func testTheRiderQuestionStaysOrSwitches() {
        enterInstructor()
        let stay = call(.instructor, "askRiderMode")
        XCTAssertEqual(screens.log.last, "question")
        screens.stay?()
        XCTAssertEqual(stay.result, "stayed")
        XCTAssertEqual(controller.current, .instructor)
        let leaving = call(.instructor, "askRiderMode")
        controller.stopped()
        XCTAssertEqual(leaving.result, "stayed", "leaving the app means stay")
        let toRider = call(.instructor, "askRiderMode")
        screens.toRider?()
        XCTAssertTrue(toRider.refusedOnly)
        XCTAssertNil(controller.exposed)
        controller.shown(PageOpener.blank)
        controller.shown("/rider.html")
        XCTAssertEqual(controller.current, .rider)
        XCTAssertEqual(controller.exposed, "RiderMode")
        XCTAssertEqual(store.value, Mode.rider.stored)
    }

    func testASecondQuestionWhileOneIsOpenIsRefused() {
        startInRider()
        let first = call(.rider, "askInstructorMode")
        let second = call(.rider, "askInstructorMode")
        XCTAssertTrue(second.refusedOnly)
        XCTAssertEqual(lock.asks, 1)
        lock.answer(false)
        XCTAssertEqual(first.result, "notConfirmed")
    }

    func testAReopenInInstructorModeAsksTheLockFirst() {
        store.value = Mode.instructor.stored
        XCTAssertNoThrow(try controller.start(device: device, store: store, parts: parts()))
        XCTAssertEqual(lock.asks, 1)
        XCTAssertEqual(controller.current, .rider)
        controller.shown(PageOpener.blank)
        XCTAssertEqual(controller.exposed, "RiderMode")
        lock.answer(false)
        XCTAssertEqual(controller.current, .rider)
    }

    func testAFailedDropStopsTheApp() {
        var failing = parts()
        failing[0] = Teardown(name: failing[0].name) { done in done(NSError(domain: "x", code: 1)) }
        XCTAssertNoThrow(try controller.start(device: device, store: store, parts: failing))
        controller.shown(PageOpener.blank)
        controller.shown("/rider.html")
        _ = call(.rider, "askInstructorMode")
        lock.answer(true)
        XCTAssertEqual(stops, [[failing[0].name]])
        XCTAssertNil(controller.exposed)
    }

    func testThePhoneIsPairedOnlyWhileThePairingHoldsATokenAndItsLockIsTheDevicesPasscode() {
        var held = false
        let phone = PhoneDevice(lock: lock) { held }
        XCTAssertFalse(phone.paired)
        held = true
        XCTAssertTrue(phone.paired)
        held = false
        XCTAssertFalse(phone.paired)
        lock.isSet = false
        XCTAssertFalse(phone.secureLock)
        lock.isSet = true
        XCTAssertTrue(phone.secureLock)
    }

    // The idle timer and the external display (issue #897).

    func testAnOpenClassKeepsTheScreenOnAndLeavingItOrTheForegroundClearsIt() {
        enterInstructor()
        XCTAssertFalse(flag.set)
        controller.shown("/room.html")
        XCTAssertTrue(flag.set)
        controller.stopped()
        XCTAssertFalse(flag.set)
        controller.resumed()
        XCTAssertTrue(flag.set)
        controller.shown("/instructor.html")
        XCTAssertFalse(flag.set)
    }

    func testAJoinedRiderKeepsTheScreenOnAndLeavingOrTheBackgroundLetsItGo() {
        startInRider()
        controller.resumed()
        XCTAssertFalse(flag.set)
        XCTAssertFalse(flag.calls.contains(true))
        let join = call(.rider, "join", ["session": "KXPD-RMTB", "nickname": "Sam"])
        XCTAssertFalse(flag.set, "not before the join is answered")
        riderLive.answerJoin(RiderFixtures.joinedAnswer)
        XCTAssertEqual(join.result, "joined")
        XCTAssertTrue(flag.set)
        controller.stopped()
        XCTAssertFalse(flag.set)
        controller.resumed()
        XCTAssertTrue(flag.set)
        XCTAssertEqual(call(.rider, "leave").result, "left")
        XCTAssertFalse(flag.set)
    }

    func testASwitchToRiderModeReleasesTheScreenAtOnce() {
        enterInstructor()
        controller.shown("/room.html")
        XCTAssertTrue(flag.set)
        let toRider = call(.instructor, "askRiderMode")
        screens.toRider?()
        XCTAssertTrue(toRider.refusedOnly)
        XCTAssertFalse(flag.set)
        controller.shown(PageOpener.blank)
        controller.shown("/rider.html")
        XCTAssertEqual(controller.current, .rider)
        XCTAssertFalse(flag.set)
    }

    func testTheExternalDisplayShowsTheIdleStageAndNeverAPageOfThePhone() {
        displays.plugIn(1)
        startInRider()
        XCTAssertEqual(surface.log.last, "show 1 /display-rider.html")
        let ask = call(.rider, "askInstructorMode")
        lock.answer(true)
        XCTAssertTrue(ask.refusedOnly)
        controller.shown(PageOpener.blank)
        controller.shown("/instructor.html")
        controller.shown("/room.html")
        XCTAssertEqual(surface.log.last, "load /display.html")
        controller.stopped()
        XCTAssertEqual(surface.log.last, "dismiss")
        controller.resumed()
        XCTAssertEqual(surface.log.last, "show 1 /display.html")
        // The display going away leaves the class on the phone.
        displays.unplug(1)
        XCTAssertEqual(surface.log.last, "dismiss")
        XCTAssertEqual(controller.current, .instructor)
        XCTAssertTrue(flag.set)
        for entry in surface.log where entry != "dismiss" {
            XCTAssertTrue(entry.hasSuffix(" /display.html") || entry.hasSuffix(" /display-rider.html"), entry)
        }
    }

    func testWithNoDisplayNothingIsShown() {
        enterInstructor()
        controller.shown("/room.html")
        XCTAssertEqual(surface.log, [])
    }

    // The instructor's classes (issue #1133).

    /// Paired, in instructor mode, with a backend that has one class.
    private func enterWithOneClass() {
        rig.pair()
        let doc = FakeClasses.doc("Alpha")
        rig.backend.route = { r in
            if let after = FakeClasses.after(r) { return after == 0 ? FakeClasses.page(4, false, FakeClasses.change(FakeClasses.id(1), 2, doc)) : FakeClasses.page(after, false) }
            return FakeClasses.answer(FakeClasses.id(1), doc)
        }
        enterInstructor()
    }

    func testInstructorModeSyncsListsAndOpensAClass() {
        enterWithOneClass()
        XCTAssertEqual(FakeClasses.status(call(.instructor, "listClasses").answers.first), "waiting")
        let sync = call(.instructor, "syncNow")
        XCTAssertEqual(FakeClasses.status(call(.instructor, "listClasses").answers.first), "syncing")
        XCTAssertEqual(sync.answers.count, 0)
        rig.backend.flush()
        XCTAssertEqual(FakeClasses.status(sync.answers.first), "synced")
        XCTAssertEqual(FakeClasses.titles(sync.answers.first), ["Alpha"])
        XCTAssertEqual(FakeClasses.titles(call(.instructor, "listClasses").answers.first), ["Alpha"])
        XCTAssertNotNil(FakeClasses.document(call(.instructor, "getClass", ["id": FakeClasses.id(1)]).answers.first))
        XCTAssertTrue(call(.instructor, "getClass", ["id": "x"]).refusedOnly)
        for name in ["listClasses", "syncNow"] { XCTAssertTrue(call(.rider, name).refusedOnly, name) }
    }

    /// The page that asked is gone: its call is refused. The sync itself goes on, as on Android.
    func testASyncAnsweredAfterInstructorModeClosedTellsThatPageNothing() {
        enterWithOneClass()
        let sync = call(.instructor, "syncNow")
        _ = call(.instructor, "askRiderMode")
        screens.toRider?()
        controller.shown(PageOpener.blank)
        controller.shown("/rider.html")
        XCTAssertEqual(controller.current, .rider)
        rig.backend.flush()
        XCTAssertTrue(sync.refusedOnly)
        XCTAssertEqual(cache.docs.count, 1)
    }
}
