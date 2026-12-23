// Runs PairingMachine against the phone (issue #896, ADR 0016 section 4): the Swift twin of
// Android's PairingService.kt. The transport, the Keychain store, the timer and Safari each sit
// behind a port, so a test fakes every one. Not thread-safe: called on the main thread only, and
// the transport and the timer answer there.

/// What the pairing needs from the phone, each one small enough to fake in a test.
protocol PairingPorts: AnyObject {
    /// A monotonic clock in milliseconds.
    func now() -> Int

    /// Runs `run` once, on the main thread, at `time` (the machine ignores stale wakes).
    func at(_ time: Int, _ run: @escaping () -> Void)

    /// Opens the pairing page in Safari, never in the app's web view. False when it could not.
    func openPage(_ page: String) -> Bool

    /// Deletes every cached class: the pairing that fetched them is gone.
    func forgetCache()
}

/// What a screen may show of the pairing: never the token, never the device code.
enum PairingView: Equatable {
    case unpaired(notice: PairingMachine.Notice?)
    case starting
    case waiting(userCode: String, page: String, expiresAt: Int)
    /// `notice` says why a "pair again" ended without a new pairing.
    case paired(email: String?, deviceName: String?, expired: Bool, notice: PairingMachine.Notice?)
}

/// `origin` is the backend fixed in the build (nil when the build holds none it may call); a
/// stored record from any other backend is deleted, never used.
final class PairingService {
    private let origin: String?
    private let allowLoopbackHttp: Bool
    private let version: String
    private let transport: BackendTransport
    private let store: SecretStore
    private let ports: PairingPorts

    private(set) var state: PairingMachine.State = PairingMachine.initial

    /// After every change, for the screen.
    var changed: () -> Void = {}

    /// The token was deleted (unpaired here, revoked or unknown on the site): instructor mode closes.
    var forgotten: () -> Void = {}

    private var queue: [PairingMachine.Event] = []
    private var running = false

    /// Each wake set and each move to the back or the front counts one, so only the latest wake
    /// still runs: nothing polls while the app is in the background (issue #925).
    private var wakes = 0
    private var inFront = true

    /// The screen that made this is gone (`close`).
    private var closed = false

    init(origin: String?, allowLoopbackHttp: Bool, version: String, transport: BackendTransport, store: SecretStore, ports: PairingPorts) {
        self.origin = origin
        self.allowLoopbackHttp = allowLoopbackHttp
        self.version = version
        self.transport = transport
        self.store = store
        self.ports = ports
    }

    /// Reads the stored pairing once, at start. A record that cannot be read or is for another
    /// backend is deleted. With no pairing for certain the classes go again: the app may have been stopped
    /// after the last one was ended and before its classes were gone (issue #1240). A Keychain that cannot be
    /// read says nothing, and nothing goes. All of it is done before a new pairing can begin.
    func load() {
        let text = store.load()
        var record = text.flatMap { PairingRecord.parse($0, allowLoopbackHttp: allowLoopbackHttp) }
        if record?.origin != origin { record = nil }
        if text != nil && record == nil {
            store.delete()
            ports.forgetCache()
        } else if text == nil, store.unpaired() {
            ports.forgetCache()
        }
        dispatch(.loaded(record))
    }

    /// Pair, or pair again after the token expired.
    func begin() { dispatch(.begin(origin: origin, keychain: store.available())) }

    /// Unpair when paired; cancel while pairing.
    func unpair() { dispatch(.unpair) }

    /// Cancel (or Back) on a pairing screen: stops an attempt, never ends a pairing held.
    func cancel() {
        switch state {
        case .starting, .waiting: dispatch(.unpair)
        default: break
        }
    }

    /// The pairing screen closed: a notice it showed is not shown again.
    func seen() { dispatch(.seen) }

    /// The app went to the background: a wake already set does nothing, and none is set until it
    /// comes back, so the phone asks the server nothing meanwhile.
    func stopped() {
        inFront = false
        wakes += 1
    }

    /// Back in front: a code still waiting is asked about at once, as the site may have confirmed it
    /// while the phone was in Safari.
    func resumed() {
        inFront = true
        wakes += 1
        guard case let .waiting(w) = state else { return }
        dispatch(.pollDue(attempt: w.attempt))
    }

    /// A player call was refused with a 401 that ends or pauses the pairing.
    func refused(_ refusal: PairingProtocol.Refusal) {
        guard case let .paired(p) = state else { return }
        dispatch(.checked(attempt: p.attempt, answer: refusal == .gone ? .gone : .expired))
    }

    /// `GET /api/player/device` was answered for the pairing with `token`: a sync asks it to learn the
    /// account. An answer about any other pairing changes nothing.
    func checked(_ token: String, _ answer: PairingProtocol.Device) {
        guard case let .paired(p) = state, p.record.token == token else { return }
        dispatch(.checked(attempt: p.attempt, answer: answer))
    }

    /// The screen that made this is gone, and the next one reads the store itself. From here no answer
    /// changes, stores or deletes anything, no pairing is held, and a token that still arrives is given
    /// back. Not an unpair: the store and the classes stay.
    func close() {
        closed = true
        changed = {}
        forgotten = {}
    }

    /// Whether a pairing is held, expired or not: instructor mode may open.
    var paired: Bool {
        if case .paired = state { return true }
        return false
    }

    /// The record to call the backend with: paired, not expired, and for the build's backend.
    func credential() -> PairingRecord? {
        guard !closed, case let .paired(p) = state, !p.expired, p.record.origin == origin else { return nil }
        return p.record
    }

    /// The pairing whose account's classes may be shown: the one held, expired or not, also while a
    /// "pair again" from it runs. Nil when none is held, so nothing cached is shown.
    var holder: PairingRecord? { heldNow?.record }

    /// Tells the pairing of `holder` from any other this service held, also one of the same account; nil
    /// when none is held. A number that says nothing of the pairing.
    var holding: Int? { heldNow?.since }

    private var heldNow: PairingMachine.Paired? {
        if closed { return nil }
        switch state {
        case let .paired(p): return p
        case let .waiting(w): return w.back
        case let .starting(_, _, back): return back
        case .unpaired: return nil
        }
    }

    /// Every secret this phone holds now, for the answer guard: the tokens (one kept in `back`)
    /// and the device code.
    func secrets() -> [String] {
        switch state {
        case let .paired(p): return [p.record.token]
        case let .waiting(w): return [w.deviceCode] + [w.back?.record.token].compactMap { $0 }
        case let .starting(_, _, back): return [back?.record.token].compactMap { $0 }
        case .unpaired: return []
        }
    }

    func view() -> PairingView {
        switch state {
        case let .unpaired(_, notice): return .unpaired(notice: notice)
        case .starting: return .starting
        case let .waiting(w): return .waiting(userCode: w.userCode, page: w.page, expiresAt: w.expiresAt)
        case let .paired(p): return .paired(email: p.record.email, deviceName: p.deviceName, expired: p.expired, notice: p.notice)
        }
    }

    /// Events queue: an effect that answers at once (the store) never re-enters the machine.
    private func dispatch(_ event: PairingMachine.Event) {
        if closed {
            if case let .polled(_, origin, .ok(token, email, accountId)) = event {
                run(.revoke(PairingRecord(origin: origin, token: token, email: email, accountId: accountId)))
            }
            return
        }
        queue.append(event)
        if running { return }
        running = true
        defer { running = false }
        while !queue.isEmpty {
            let step = PairingMachine.step(state, queue.removeFirst(), ports.now())
            state = step.state
            step.effects.forEach(run)
            changed()
        }
    }

    private func run(_ effect: PairingMachine.Effect) {
        switch effect {
        case let .startCall(attempt, origin):
            transport.call(Calls.pairingStart(origin, version)) { [weak self] answer in
                self?.dispatch(.started(attempt: attempt, answer: PairingProtocol.parseStart(answer, origin)))
            }
        case let .wake(attempt, at):
            wakes += 1
            let wake = wakes
            guard inFront else { return }
            ports.at(at) { [weak self] in
                guard let self = self, self.wakes == wake else { return }
                self.dispatch(.pollDue(attempt: attempt))
            }
        case let .pollCall(attempt, origin, deviceCode):
            // Held until it is answered: a token that comes after the screen has gone is given back.
            transport.call(Calls.pairingToken(origin, deviceCode)) { answer in
                self.dispatch(.polled(attempt: attempt, origin: origin, answer: PairingProtocol.parsePoll(answer)))
            }
        case let .save(attempt, record):
            let ok = record.text().map { store.save($0) } ?? false
            queue.append(.saved(attempt: attempt, ok: ok))
        case let .check(attempt, record):
            transport.call(Calls.device(record.origin, record.token)) { [weak self] answer in
                self?.dispatch(.checked(attempt: attempt, answer: PairingProtocol.parseDevice(answer)))
            }
        // Not kept is no failure here (Effect.keep), and the answer needs no event.
        case let .keep(record): _ = record.text().map { store.save($0) }
        case .forgetCache: ports.forgetCache()
        case .forget:
            store.delete()
            ports.forgetCache()
            forgotten()
        // Given back to the backend, best effort: any answer, a 401 or no network, changes nothing here.
        case let .revoke(record):
            transport.call(Calls.revoke(record.origin, record.token)) { _ in }
        }
    }
}
