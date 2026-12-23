import XCTest
@testable import App

// The app's screen gone while its sync or its pairing runs, and another made in the same process (issue
// #1133), as Android's ActivityGoneTest: what the first one asked for writes nothing when it is answered
// later. Two screens are two sets of objects over one folder and one store, as on the phone.
final class ScreenGoneTests: XCTestCase {
    private typealias F = FakeClasses

    private let tokenA = Secrets.token()
    private let tokenB = Secrets.token("C")
    private let alpha = FakeClasses.doc("Alpha of A")
    private let bravo = FakeClasses.doc("Bravo of B")
    private var rig: ClassRig!
    private var store: FakeStore { rig.store }

    /// One screen's objects, kept while the rig makes the next one's.
    private struct Screen {
        let backend: FakeBackend
        let ports: FakePorts
        let pairing: PairingService
        let intents: InstructorIntents
    }

    override func setUpWithError() throws {
        try super.setUpWithError()
        rig = try ClassRig(FakeStore(recordA))
        rig.route = { [unowned self] r in self.route(r) }
    }

    override func tearDown() {
        rig.base.remove()
        super.tearDown()
    }

    private var recordA: PairingRecord {
        PairingRecord(origin: FakeBackend.origin, token: tokenA, email: "coach@example.test", accountId: Accounts.a)
    }

    private func screen() -> Screen {
        rig.launch(flush: false)
        return Screen(backend: rig.backend, ports: rig.ports, pairing: rig.pairing, intents: rig.intents)
    }

    /// The same email for both accounts: only the id tells them apart.
    private func route(_ r: BackendRequest) -> HttpAnswer {
        switch r.path {
        case "/api/pairing/start": return FakeBackend.answered(FakeBackend.startBody())
        case "/api/pairing/token": return FakeBackend.answered(FakeBackend.tokenBody(tokenB, email: "coach@example.test", accountId: Accounts.b))
        case "/api/player/device": return FakeBackend.answered(FakeBackend.deviceBody(r.token == tokenA ? Accounts.a : Accounts.b))
        default: break
        }
        if let after = F.after(r) {
            if after != 0 { return F.page(after, false) }
            return r.token == tokenA ? F.page(4, false, F.change(F.id(1), 2, alpha)) : F.page(9, false, F.change(F.id(3), 9, bravo))
        }
        return r.path.hasSuffix(F.id(1)) ? F.answer(F.id(1), alpha) : F.answer(F.id(3), bravo)
    }

    /// Unpairs the screen's phone and pairs it with the other account.
    private func pairAsB(line: UInt = #line) {
        rig.pairing.unpair()
        rig.pair(tokenB, line: line)
    }

    func testASyncStopsWithItsScreenWritesNothingMoreAndAsksForNothingMore() {
        let first = screen()
        var answers = 0
        first.intents.syncNow { _ in answers += 1 }
        first.intents.close()
        let before = rig.base.all()
        let asked = first.backend.requests.count
        first.backend.flush()
        XCTAssertEqual(rig.base.all(), before)
        XCTAssertEqual(first.backend.requests.count, asked, "nothing more is asked for")
        XCTAssertEqual(answers, 0, "the page that asked is gone")
        first.intents.syncNow { _ in answers += 1 }
        XCTAssertEqual(first.backend.requests.count, asked)
        XCTAssertEqual(answers, 0, "no other sync starts")
    }

    func testAScreenMadeAnewDuringASyncStartsItsOwnAndTheFirstOnesAnswersChangeNothing() {
        let first = screen()
        first.intents.syncNow { _ in XCTFail("the first page is gone") }
        first.intents.close()
        _ = screen()
        let synced = rig.sync()
        XCTAssertEqual(F.titles(synced), ["Alpha of A"])
        XCTAssertEqual(F.status(synced), "synced")
        let before = rig.base.all()
        first.backend.flush()
        XCTAssertEqual(rig.base.all(), before)
    }

    func testTheFirstScreensSyncStoresNothingForTheAccountPairedInTheSecond() {
        let first = screen()
        first.intents.syncNow { _ in XCTFail("the first page is gone") }
        first.intents.close()
        _ = screen()
        pairAsB()
        XCTAssertEqual(F.titles(rig.sync()), ["Bravo of B"])
        let before = rig.base.all()
        let kept = store.text
        first.backend.flush()
        XCTAssertEqual(rig.base.all(), before)
        XCTAssertEqual(store.text, kept)
        // Nothing the first one is still asked for claims, reads or wipes the cache either.
        var late: [String: Any]?
        first.intents.listClasses { late = $0 }
        XCTAssertEqual(F.titles(late), [])
        XCTAssertEqual(F.titles(rig.list()), ["Bravo of B"])
    }

    func testTheFirstScreensPairingNeitherEndsNorOverwritesTheOneMadeInTheSecond() {
        // Its device check is unanswered when it goes; the answer would forget the pairing, or keep an id.
        for answer in [FakeBackend.error(401, "token_revoked"), FakeBackend.answered(FakeBackend.deviceBody(Accounts.b))] {
            store.text = recordA.text()
            let held = FakeBackend(), ports = FakePorts()
            let old = PairingService(
                origin: FakeBackend.origin, allowLoopbackHttp: false, version: "1.0.0", transport: held, store: store, ports: ports
            )
            var forgotten = 0
            old.forgotten = { forgotten += 1 }
            old.load()
            old.close()
            _ = screen()
            pairAsB()
            let kept = store.text
            let before = rig.base.all()
            held.answerNext(answer)
            XCTAssertEqual(store.text, kept)
            XCTAssertEqual(rig.base.all(), before)
            XCTAssertEqual(forgotten, 0)
            XCTAssertEqual(ports.cacheForgets, 0)
        }
    }

    func testATokenThatArrivesAfterTheScreenIsGoneIsGivenBackNeverKept() {
        store.text = nil
        let ports = FakePorts(), backend = FakeBackend()
        var service: PairingService? = PairingService(
            origin: FakeBackend.origin, allowLoopbackHttp: false, version: "1.0.0", transport: backend, store: store, ports: ports
        )
        service?.begin()
        backend.ok(FakeBackend.startBody())
        ports.fireNext()
        // The poll is out when the screen goes, with everything it held.
        service?.close()
        XCTAssertNil(service?.credential())
        service = nil
        backend.ok(FakeBackend.tokenBody(tokenB))
        XCTAssertNil(store.text)
        XCTAssertEqual(store.saved, [])
        XCTAssertEqual(backend.requests.last?.description, "DELETE /api/player/device (with the device token)")
        XCTAssertEqual(backend.requests.last?.token, tokenB)
        // And a poll that is due later is not made.
        let asked = backend.requests.count
        while !ports.timers.isEmpty { ports.fireNext() }
        XCTAssertEqual(backend.requests.count, asked)
    }
}
