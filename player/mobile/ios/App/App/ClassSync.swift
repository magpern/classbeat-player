// Brings the class cache up to date with the account, page by page (issue #1133, ADR 0002 section 7): the
// Swift twin of Android's ClassSync.kt. The cache belongs to an account id, so a sync of a pairing that
// has none yet asks for it first, and reads and writes nothing until it has it. One sync runs at a time: a
// sync asked for while one runs of the same pairing gets that one's outcome. After a new pairing it starts
// afresh, and the one running ends as `superseded`. Every method runs on the main thread, and the
// transport answers there. Pure: no import at all; the transport, the cache and the pairing are given.
//
// The cursor moves only after a page's classes are stored, so a sync cut short repeats work and never
// skips a class. A resync (the backend no longer has the cursor's history) walks the whole list from 0
// and only then removes what it did not see. The cursor is past a class whose file is damaged, so each
// sync ends by asking for those again, by id (issue #1184). A class whose answer cannot be read holds up
// no other: the rest are brought up to date, and the cursor stays before its page, so the next sync asks
// for it again (issue #1197).
final class ClassSync {
    enum Outcome: Equatable {
        case upToDate, notPaired, offline, retry, expired, gone, unexpected, storage
        /// The backend answered, and named no account (an older one): nothing was read or stored.
        case accountUnknown
        /// This sync ended because its pairing is no longer the one held: a newer pairing replaced it, or
        /// the phone was unpaired or the pairing expired in the middle of it. Says nothing of the pairing
        /// held: never a status.
        case superseded
    }

    /// One sync, told from any other by being itself: its pairing, who waits for it, and the skipped ids
    /// it works on, loaded from the cache at its start and stored with each cursor. `stuck` is the first
    /// class whose answer could not be read: the cursor to keep for it, and what to end with.
    private final class Run {
        var record: PairingRecord
        var waiting: [(Outcome) -> Void]
        var skipped: Set<String> = []
        var stuck: (cursor: Int, why: ClassAnswers.Why)?

        init(_ record: PairingRecord, _ done: @escaping (Outcome) -> Void) {
            self.record = record
            waiting = [done]
        }
    }

    private let transport: BackendTransport
    private let cache: ClassCache
    private let credential: () -> PairingRecord?
    private let refused: (PairingProtocol.Refusal) -> Void
    private let checked: (String, PairingProtocol.Device) -> Void

    /// The sync running now; nil when none is.
    private var running: Run?
    private var stopped = false

    /// Whether a sync is running: from when it is asked for until it has answered.
    var busy: Bool { running != nil }

    /// `credential` is the record to call with now (nil when unpaired or expired), `refused` hears a 401
    /// that ends or pauses the pairing, and `checked` hears what the backend said of the device with
    /// this token, so that the pairing keeps the account id.
    init(
        transport: BackendTransport, cache: ClassCache, credential: @escaping () -> PairingRecord?,
        refused: @escaping (PairingProtocol.Refusal) -> Void, checked: @escaping (String, PairingProtocol.Device) -> Void
    ) {
        self.transport = transport
        self.cache = cache
        self.credential = credential
        self.refused = refused
        self.checked = checked
    }

    /// The screen that made this is gone: the sync running writes nothing more, asks for nothing more
    /// and answers nobody (the page that asked goes too), and no other starts.
    func stop() {
        stopped = true
        running = nil
    }

    func run(_ done: @escaping (Outcome) -> Void) {
        if stopped { return }
        guard let record = credential() else { return done(.notPaired) }
        // Joined only while the pairing is the one the running sync started with. After a new pairing
        // that sync is let go (its answers are ignored, below), so the new pairing never takes the old
        // one's outcome.
        if let now = running, now.record.continues(record) {
            now.waiting.append(done)
            return
        }
        // The new sync is recorded before anyone is answered, so a waiter that asks again joins it.
        let letGo = running?.waiting ?? []
        let run = Run(record, done)
        running = run
        letGo.forEach { $0(.superseded) }
        guarded(run) {
            if record.accountId == nil { identify(run) } else { try start(run) }
        }
    }

    /// Asks whose pairing this is, and goes on once that is known. Nothing is read or stored before.
    private func identify(_ run: Run) {
        ask(run, Calls.device(run.record.origin, run.record.token)) { sync, answer in
            let device = PairingProtocol.parseDevice(answer)
            guard case .ok = device else { return sync.refuse(ClassAnswers.why(answer)) }
            sync.checked(run.record.token, device)
            guard let known = sync.credential(), run.record.continues(known) else { return sync.finish(.superseded) }
            if known.accountId == nil { return sync.finish(.accountUnknown) }
            run.record = known
            try sync.start(run)
        }
    }

    private func start(_ run: Run) throws {
        _ = try cache.claim(try account(run))
        run.skipped = try cache.skipped()
        page(run, after: try cache.cursor(), seen: nil)
    }

    /// The account every write is for: known, since only `start` leads to one.
    private func account(_ run: Run) throws -> String {
        guard let id = run.record.accountId else { throw ClassCacheError.notThisAccount }
        return id
    }

    private func finish(_ outcome: Outcome) {
        let told = running?.waiting ?? []
        running = nil
        told.forEach { $0(outcome) }
    }

    /// Sends one call and runs `step` on its answer, if this sync is still the one running.
    private func ask(_ run: Run, _ request: BackendRequest, _ step: @escaping (ClassSync, HttpAnswer) throws -> Void) {
        transport.call(request) { [weak self] answer in
            guard let self = self else { return }
            self.guarded(run) { try step(self, answer) }
        }
    }

    /// Runs `step`, turning a cache that could not be read or written into `.storage`.
    private func guarded(_ run: Run, _ step: () throws -> Void) {
        // A sync let go by a newer one, or stopped, writes, serves and reports nothing.
        guard running === run else { return }
        // Only while the pairing it started with is still the one held.
        guard run.record.continues(credential()) else { return finish(.superseded) }
        do {
            try step()
        } catch let fault {
            // The cache is another account's by now: this sync has nothing left to bring up to date.
            finish(fault as? ClassCacheError == .notThisAccount ? .superseded : .storage)
        }
    }

    private func refuse(_ why: ClassAnswers.Why) {
        switch why {
        case .gone:
            refused(.gone)
            finish(.gone)
        case .expired:
            refused(.expired)
            finish(.expired)
        case .offline: finish(.offline)
        case .retry: finish(.retry)
        case .unexpected: finish(.unexpected)
        }
    }

    /// `seen` is non-nil during a resync: every class id the full walk has listed so far.
    private func page(_ run: Run, after: Int, seen: Set<String>?) {
        guard let call = Calls.changes(run.record.origin, run.record.token, after: after) else { return finish(.unexpected) }
        ask(run, call) { sync, answer in
            switch ClassAnswers.parseChanges(answer, after: after) {
            // A resync that asks for a resync again is not an answer to trust.
            case .resync: if seen == nil { sync.page(run, after: 0, seen: []) } else { sync.finish(.unexpected) }
            case let .refused(why): sync.refuse(why)
            case let .page(changes, cursor, more):
                let page = Page(from: after, cursor: cursor, more: more, held: try sync.cache.held(), seen: seen)
                try sync.apply(run, changes, page)
            }
        }
    }

    /// The page being applied: where it was asked from (with that cursor stored it comes again), where it
    /// leads, and what was held when it came, less what it removed or fetched.
    private struct Page {
        let from: Int
        let cursor: Int
        let more: Bool
        var held: [String: String?]
        var seen: Set<String>?
    }

    /// Applies a page's changes one by one, fetching each class whose hash changed.
    private func apply(_ run: Run, _ changes: [ClassAnswers.Change], _ given: Page) throws {
        var page = given
        for (i, c) in changes.enumerated() {
            if c.removed {
                page.seen?.remove(c.id)
                try cache.drop(try account(run), c.id)
                run.skipped.remove(c.id)
                page.held[c.id] = nil
                continue
            }
            page.seen?.insert(c.id)
            // Held and verified at this hash: any earlier rejection of this class is over.
            if page.held[c.id] == c.hash {
                run.skipped.remove(c.id)
                continue
            }
            page.held[c.id] = nil
            return try fetch(run, c.id, Array(changes.dropFirst(i + 1)), page)
        }
        if let seen = page.seen {
            if page.more { return self.page(run, after: page.cursor, seen: seen) }
            for id in try cache.held().keys where !seen.contains(id) { try cache.drop(try account(run), id) }
            // A completed resync is the server's word that an unlisted class is gone: its marker goes too.
            run.skipped = run.skipped.filter { seen.contains($0) }
        }
        // Never past a class that is to be asked for again.
        let reached = run.stuck?.cursor ?? page.cursor
        try cache.commit(try account(run), reached, run.skipped)
        if page.more { return self.page(run, after: page.cursor, seen: nil) }
        let seen = page.seen
        let damaged = page.held.filter { $0.value == nil && seen?.contains($0.key) != false }
        try mend(run, reached, Array(damaged.keys))
    }

    /// Fetches the damaged classes again, one by one. The damaged file is replaced or removed last, after the
    /// marker is stored: stopped anywhere, the class still counts as missing and is asked for again.
    private func mend(_ run: Run, _ cursor: Int, _ damaged: [String]) throws {
        guard let id = damaged.first else {
            if let stuck = run.stuck { return refuse(stuck.why) }
            return finish(.upToDate)
        }
        guard let call = Calls.classDocument(run.record.origin, run.record.token, id) else { return finish(.unexpected) }
        ask(run, call) { sync, answer in
            let fetched = ClassAnswers.parseClass(answer, id)
            if case let .refused(why) = fetched { return sync.refuse(why) }
            // Nothing is stored: its damaged file is the mark, and the next sync asks for it again.
            if case let .unreadable(why) = fetched {
                run.stuck = run.stuck ?? (cursor: cursor, why: why)
                return try sync.mend(run, cursor, Array(damaged.dropFirst()))
            }
            if fetched == .unusable { run.skipped.insert(id) } else { run.skipped.remove(id) }
            let account = try sync.account(run)
            try sync.cache.commit(account, cursor, run.skipped)
            if case let .document(hash, text) = fetched { try sync.cache.put(account, id, hash, text) } else { try sync.cache.drop(account, id) }
            try sync.mend(run, cursor, Array(damaged.dropFirst()))
        }
    }

    /// Fetches one class, then goes on with the `rest` of its page.
    private func fetch(_ run: Run, _ id: String, _ rest: [ClassAnswers.Change], _ page: Page) throws {
        guard let call = Calls.classDocument(run.record.origin, run.record.token, id) else { return finish(.unexpected) }
        ask(run, call) { sync, answer in
            switch ClassAnswers.parseClass(answer, id) {
            case let .document(hash, text):
                try sync.cache.put(try sync.account(run), id, hash, text)
                run.skipped.remove(id)
            case .notFound:
                try sync.cache.drop(try sync.account(run), id)
                run.skipped.remove(id)
            // A class the phone cannot check is skipped; a copy it already holds is kept. Only its id is
            // noted, and stored with the page's cursor.
            case .unusable: run.skipped.insert(id)
            // Noted as missing too, but the cursor stays before this page: it is asked for again.
            case let .unreadable(why):
                run.skipped.insert(id)
                run.stuck = run.stuck ?? (cursor: page.from, why: why)
            case let .refused(why): return sync.refuse(why)
            }
            try sync.apply(run, rest, page)
        }
    }
}
