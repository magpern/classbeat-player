// Brings the class cache up to date with the account, page by page (issue #1133, ADR 0002 section 7): the
// Swift twin of Android's ClassSync.kt. The cache belongs to an account id, so a sync of a pairing that
// has none yet asks for it first, and reads and writes nothing until it has it. One sync runs at a time: a
// sync asked for while one runs of the same pairing gets that one's outcome. After a new pairing it starts
// afresh, and the one running ends as `superseded`. Every method runs on the main thread, and the
// transport answers there; the cache is read and written, and classes are parsed and hashed, in ClassWork
// (issue #1185). Pure: no import at all; the transport, the cache and the pairing are given.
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
    private let work: ClassWork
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
        transport: BackendTransport, cache: ClassCache, work: ClassWork, credential: @escaping () -> PairingRecord?,
        refused: @escaping (PairingProtocol.Refusal) -> Void, checked: @escaping (String, PairingProtocol.Device) -> Void
    ) {
        self.transport = transport
        self.cache = cache
        self.work = work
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
        let account = try self.account(run)
        store(run, { cache in
            _ = try cache.claim(account)
            return (skipped: try cache.skipped(), cursor: try cache.cursor())
        }) { sync, state in
            run.skipped = state.skipped
            sync.page(run, after: state.cursor, seen: nil)
        }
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

    /// Does `job` on the cache, off the main thread, and runs `step` on what it gave, if this sync is still
    /// the one running. Asked for only by the sync that runs, and done in the order asked for: a wipe for a
    /// newer pairing comes after it, and a write that would come after a wipe is not asked for.
    private func store<Found>(_ run: Run, _ job: @escaping (ClassCache) throws -> Found, _ step: @escaping (ClassSync, Found) throws -> Void) {
        let cache = self.cache
        work.run({ try job(cache) }) { [weak self] done in
            guard let self = self else { return }
            self.guarded(run) { try step(self, try done()) }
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
            case .resync:
                guard seen == nil else { return sync.finish(.unexpected) }
                // A cursor kept for a class not answered so far is of the history that is gone.
                run.stuck = nil
                sync.page(run, after: 0, seen: [])
            case let .refused(why): sync.refuse(why)
            case let .page(changes, cursor, more):
                sync.store(run, { try $0.held() }) { sync, held in
                    try sync.apply(run, changes, ClassPage(from: after, cursor: cursor, more: more, held: held, seen: seen))
                }
            }
        }
    }

    /// Applies a page's changes in order: what was removed goes, and a class whose hash changed is fetched,
    /// after which the rest of the page is applied.
    private func apply(_ run: Run, _ changes: [ClassAnswers.Change], _ given: ClassPage) throws {
        var page = given
        let step = page.next(changes, &run.skipped)
        let left = page
        try drop(run, step.removed) { sync in
            guard let next = step.fetch else { return try sync.turn(run, left) }
            try sync.fetch(run, next.id, next.rest, left)
        }
    }

    private func drop(_ run: Run, _ ids: [String], _ step: @escaping (ClassSync) throws -> Void) throws {
        if ids.isEmpty { return try step(self) }
        let account = try self.account(run)
        store(run, { cache in for id in ids { try cache.drop(account, id) } }) { sync, _ in try step(sync) }
    }

    /// Every change of the page is dealt with: stores the cursor and the markers, and goes on.
    private func turn(_ run: Run, _ page: ClassPage) throws {
        if let seen = page.seen {
            if page.more { return self.page(run, after: page.cursor, seen: seen) }
            // A completed resync is the server's word that an unlisted class is gone: its marker goes too.
            run.skipped = run.skipped.filter { seen.contains($0) }
        }
        // Never past a class that is to be asked for again.
        let reached = run.stuck?.cursor ?? page.cursor
        let account = try self.account(run), skipped = run.skipped
        store(run, { cache in
            // After a completed resync. One whose file cannot be read now goes too: the server's word is all it
            // takes (issue #1209).
            if let seen = page.seen { for id in try cache.ids() where !seen.contains(id) { try cache.drop(account, id) } }
            try cache.commit(account, reached, skipped)
        }) { sync, _ in
            if page.more { return sync.page(run, after: page.cursor, seen: nil) }
            try sync.mend(run, reached, page.damaged)
        }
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
            let account = try sync.account(run), before = run.skipped
            sync.store(run, { cache -> ClassAnswers.Fetched in
                let fetched = ClassAnswers.parseClass(answer, id)
                var skipped = before
                switch fetched {
                // Nothing is stored: its damaged file is the mark, and the next sync asks for it again.
                case .refused, .unreadable: return fetched
                case .unusable: skipped.insert(id)
                case .document, .notFound: skipped.remove(id)
                }
                try cache.commit(account, cursor, skipped)
                if case let .document(hash, text) = fetched { try cache.put(account, id, hash, text) } else { try cache.drop(account, id) }
                return fetched
            }) { sync, fetched in
                switch fetched {
                case let .refused(why): return sync.refuse(why)
                case let .unreadable(why): run.stuck = run.stuck ?? (cursor: cursor, why: why)
                case .unusable: run.skipped.insert(id)
                case .document, .notFound: run.skipped.remove(id)
                }
                try sync.mend(run, cursor, Array(damaged.dropFirst()))
            }
        }
    }

    /// Fetches one class, then goes on with the `rest` of its page.
    private func fetch(_ run: Run, _ id: String, _ rest: [ClassAnswers.Change], _ page: ClassPage) throws {
        guard let call = Calls.classDocument(run.record.origin, run.record.token, id) else { return finish(.unexpected) }
        ask(run, call) { sync, answer in
            let account = try sync.account(run)
            sync.store(run, { cache -> ClassAnswers.Fetched in
                let fetched = ClassAnswers.parseClass(answer, id)
                if case let .document(hash, text) = fetched { try cache.put(account, id, hash, text) }
                if case .notFound = fetched { try cache.drop(account, id) }
                return fetched
            }) { sync, fetched in
                switch fetched {
                case .document, .notFound: run.skipped.remove(id)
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
}
