import XCTest
@testable import App

// Pairing, pairing again and unpairing (issue #1143) with the real transport and the real Keychain
// store, against a fake backend inside the process and a Keychain in memory: the token goes from the
// backend's answer to the Keychain item and nowhere else.
final class BackendPairingTests: XCTestCase {
    /// The fake backend's rules, in one place: who holds which token, and what a poll hears.
    private final class Backend {
        /// What the next polls answer; a token once this runs out.
        var pending = 1
        var token = Secrets.token()
        var expired: Set<String> = []
        var gone: Set<String> = []

        func reply(_ r: FakeHttp.Seen) -> FakeHttp.Reply {
            let path = String(r.url.dropFirst(FakeBackend.origin.count))
            let bearer = r.header("Authorization").map { String($0.dropFirst("Bearer ".count)) }
            switch r.method + " " + path {
            case "POST /api/pairing/start": return Self.json(200, FakeBackend.startBody())
            case "POST /api/pairing/token":
                if pending > 0 {
                    pending -= 1
                    return Self.json(400, ["error": PairingProtocol.pending])
                }
                return Self.json(200, FakeBackend.tokenBody(token))
            case "GET /api/player/device", "DELETE /api/player/device":
                guard let bearer = bearer else { return Self.json(401, ["error": "token_unknown"]) }
                if expired.contains(bearer) { return Self.json(401, ["error": "token_expired"]) }
                if gone.contains(bearer) { return Self.json(401, ["error": "token_revoked"]) }
                if r.method == "GET" { return Self.json(200, FakeBackend.deviceBody()) }
                gone.insert(bearer)
                return FakeHttp.Reply(status: 204)
            default: return Self.json(404, [:])
            }
        }

        private static func json(_ status: Int, _ body: [String: Any]) -> FakeHttp.Reply {
            FakeHttp.Reply(status: status, chunks: [(try? JSONSerialization.data(withJSONObject: body)) ?? Data()])
        }
    }

    private var backend: Backend!
    private var keychain: FakeKeychain!
    private var ports: FakePorts!

    override func setUp() {
        super.setUp()
        let backend = Backend()
        self.backend = backend
        keychain = FakeKeychain()
        ports = FakePorts()
        FakeHttp.answer { backend.reply($0) }
    }

    /// A service as the app makes one at launch.
    private func launch() -> PairingService {
        PairingService(
            origin: FakeBackend.origin, allowLoopbackHttp: false, version: "1.0.0", transport: HttpsBackendTransport.onFakeHttp(),
            store: KeychainSecretStore(keychain: keychain), ports: ports
        )
    }

    /// Runs the main thread until `ready`, which the transport's answers bring about.
    private func until(_ what: String, line: UInt = #line, _ ready: () -> Bool) {
        let end = Date().addingTimeInterval(Patience.seconds)
        while !ready(), Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
        XCTAssertTrue(ready(), what, line: line)
    }

    private func calls(_ count: Int, line: UInt = #line) {
        until("\(count) calls", line: line) { FakeHttp.seen.count == count }
    }

    /// Begin to a held token, the user confirming after the polls still to answer "pending".
    private func pair(_ service: PairingService, line: UInt = #line) {
        service.begin()
        XCTAssertEqual(service.view(), .starting, line: line)
        for _ in 0...backend.pending {
            until("a poll is set", line: line) { !self.ports.timers.isEmpty }
            guard case .waiting = service.view() else { return XCTFail("\(service.view())", line: line) }
            ports.fireNext()
        }
        until("paired", line: line) { service.credential() != nil }
    }

    private var kept: PairingRecord? {
        keychain.items[KeychainSecretStore.account].flatMap { PairingRecord.parse(String(decoding: $0, as: UTF8.self), allowLoopbackHttp: false) }
    }

    /// The token is in the one Keychain item, and in nothing else the app writes.
    private func assertKeptOnlyInTheKeychain(_ token: String, line: UInt = #line) {
        XCTAssertEqual(kept?.token, token, line: line)
        XCTAssertEqual(Array(keychain.items.keys), [KeychainSecretStore.account], line: line)
        XCTAssertFalse("\(UserDefaults.standard.dictionaryRepresentation())".contains(token), line: line)
        let home = URL(fileURLWithPath: NSHomeDirectory())
        let files = FileManager.default.enumerator(at: home, includingPropertiesForKeys: nil)?.compactMap { $0 as? URL } ?? []
        XCTAssertFalse(files.isEmpty, line: line)
        for file in files {
            guard let data = FileManager.default.contents(atPath: file.path) else { continue }
            XCTAssertNil(data.range(of: Data(token.utf8)), file.lastPathComponent, line: line)
        }
    }

    /// Only the fixed word is left, the same after every pairing: no token, no account.
    private func assertNothingIsKept(line: UInt = #line) {
        XCTAssertEqual(keychain.items, [KeychainSecretStore.account: Data("unpaired".utf8)], line: line)
    }

    func testPairingKeepsTheTokenInTheKeychainOnlyAndTheNextLaunchChecksIt() {
        let service = launch()
        pair(service)
        XCTAssertEqual(service.view(), .paired(email: "rider@classbeat.test", deviceName: nil, expired: false, notice: nil))
        assertKeptOnlyInTheKeychain(Secrets.token())
        XCTAssertEqual(FakeHttp.seen.map { $0.method + " " + $0.url }, [
            "POST \(FakeBackend.origin)/api/pairing/start",
            "POST \(FakeBackend.origin)/api/pairing/token",
            "POST \(FakeBackend.origin)/api/pairing/token",
        ])
        XCTAssertTrue(FakeHttp.seen.allSatisfy { $0.header("Authorization") == nil })
        XCTAssertEqual(FakeHttp.seen.last?.body, "{\"device_code\":\"\(Secrets.deviceCode())\"}")

        let next = launch()
        next.load()
        until("the device's name") { next.view() == .paired(email: "rider@classbeat.test", deviceName: "Phone", expired: false, notice: nil) }
        XCTAssertEqual(FakeHttp.seen.last?.header("Authorization"), "Bearer " + Secrets.token())
    }

    func testPairingAgainReplacesTheExpiredTokenAndGivesItBack() {
        let service = launch()
        pair(service)
        backend.expired = [Secrets.token()]
        let next = launch()
        next.load()
        until("expired") { next.view() == .paired(email: "rider@classbeat.test", deviceName: nil, expired: true, notice: nil) }
        XCTAssertNil(next.credential())
        backend.token = Secrets.token("C")
        let before = FakeHttp.seen.count
        pair(next)
        assertKeptOnlyInTheKeychain(Secrets.token("C"))
        // The start, the poll and the old token given back; the backend's 401 to it changes nothing.
        calls(before + 3)
        XCTAssertEqual(FakeHttp.seen.last?.method, "DELETE")
        XCTAssertEqual(FakeHttp.seen.last?.header("Authorization"), "Bearer " + Secrets.token())
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        XCTAssertEqual(next.credential()?.token, Secrets.token("C"))
    }

    func testUnpairingDeletesTheTokenHereAndGivesItBack() {
        let service = launch()
        pair(service)
        let before = FakeHttp.seen.count
        service.unpair()
        XCTAssertFalse(service.paired)
        assertNothingIsKept()
        calls(before + 1)
        XCTAssertEqual(FakeHttp.seen.last?.method, "DELETE")
        until("the backend dropped it") { self.backend.gone == [Secrets.token()] }
        let next = launch()
        next.load()
        XCTAssertFalse(next.paired)
    }

    func testATokenRevokedOnTheSiteIsDeleted() {
        pair(launch())
        backend.gone = [Secrets.token()]
        let next = launch()
        next.load()
        until("unpaired") { next.view() == .unpaired(notice: .revokedOnSite) }
        assertNothingIsKept()
    }

    func testARedirectOrNoConnectionPairsNothingAndSaysSo() {
        let away = FakeHttp.Reply(status: 307, redirect: "https://other.test/api/pairing/start")
        for reply in [away, FakeHttp.Reply(fails: true)] {
            FakeHttp.answer { _ in reply }
            let service = launch()
            service.begin()
            until("unreachable") { service.view() == .unpaired(notice: .unreachable) }
            XCTAssertEqual(FakeHttp.seen.count, 1)
            XCTAssertTrue(keychain.items.isEmpty)
        }
    }
}
