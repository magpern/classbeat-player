// Instructor mode's class intents (issue #1133, ADR 0011 sections 3 and 4): the list, one class and a
// sync. The Swift twin of Android's InstructorIntents.kt. The page names no path, address or token: each
// intent is one fixed native call, and the device token is added in native code (ClassSync). A class
// reaches the page only from the cache, whose documents were checked against their content hash, and only
// once the cache is claimed for the account id of the pairing held (`ready`); while that id is unknown the
// list is empty, as before a first sync. Every answer still passes the controller's last check
// (AnswerPolicy). Every method runs on the main thread; classes are read and parsed off it (issue #1185), and
// what was read is given only while the pairing it was read for is still the one held. Pure: no import at all.

/// An intent's answer for the page, or nil for the one refused word.
typealias ClassReply = ([String: Any]?) -> Void

final class InstructorIntents {
    private let pairing: PairingService
    private let cache: ClassCache
    private let work: ClassWork
    private let sync: ClassSync

    /// The screen that made this is gone (`close`).
    private var closed = false

    /// The last sync's outcome in the class list's words, "waiting" until one has settled anything
    /// (docs/design/class-list.md, "Classes that could not be read, on the phones"). While one runs the word
    /// is "syncing", whatever this is (`shownStatus`).
    private var status = "waiting"

    /// The pairing `status` came from, by PairingService.holding's number, which says nothing of the
    /// pairing; nil for none. The word belongs to that pairing: a new pairing, of the same account too,
    /// starts at "waiting" with the cache kept, so "expired" of the pairing before never shows for a
    /// valid one, and with no pairing held there is no word at all (`shownStatus`).
    private var statusOf: Int?

    init(pairing: PairingService, cache: ClassCache, transport: BackendTransport, work: ClassWork) {
        self.pairing = pairing
        self.cache = cache
        self.work = work
        sync = ClassSync(
            transport: transport, cache: cache, work: work,
            credential: { [weak pairing] in pairing?.credential() },
            refused: { [weak pairing] refusal in pairing?.refused(refusal) },
            checked: { [weak pairing] token, device in pairing?.checked(token, device) }
        )
    }

    private func say(_ word: String) {
        status = word
        statusOf = pairing.holding
    }

    /// Reads for the pairing held now. `job` runs off the main thread, in one step with the claim that makes
    /// the cache its account's: another account's classes, markers and last sync's word go first. With no
    /// pairing that says whose the classes are, the cache is not touched and the answer is `none`.
    ///
    /// By the time it is read the phone may be unpaired or paired with another account. Then what was read is
    /// let go, and the pairing held by then is read for instead. After `close` nobody is answered: the page
    /// that asked is gone. `then` gets the last sync's word as it was when this was asked for, so it is never
    /// newer than the classes, and nil when they could not be read.
    private func serve(
        none: [String: Any], _ job: @escaping (ClassCache) throws -> [String: Any],
        _ then: @escaping (String, [String: Any]?) -> Void
    ) {
        if pairing.holding != statusOf { say("waiting") }
        guard let account = pairing.holder?.accountId else { return then(shownStatus, none) }
        let held = pairing.holding, word = shownStatus, cache = self.cache
        // Whether the claim wiped the cache, and what was read after it.
        let reading: () throws -> (Bool, [String: Any]?) = {
            let wiped = try cache.claim(account)
            return (wiped, try? job(cache))
        }
        work.run(reading) { [weak self] done in
            guard let self = self, !self.closed else { return }
            guard self.pairing.holding == held, self.pairing.holder?.accountId == account else { return self.serve(none: none, job, then) }
            let out = try? done()
            let wiped = out?.0 ?? false
            if wiped { self.say("waiting") }
            then(wiped ? self.shownStatus : word, out?.1)
        }
    }

    /// `{classes: [{id, title, minutes, songs, source?, notUpdated?, needsNewer?}], status, incomplete?}`.
    /// `source` is the document's own word for where its songs come from, also one this app does not know; a
    /// class of a format this app does not know has none. The other optional keys are present only when they say
    /// something, and carry no id, title or count: `notUpdated` on a row whose newer version could not be loaded
    /// (an older copy is shown), `needsNewer` on one of a format this app does not know, `incomplete` when a
    /// class has no row (docs/design/class-list.md, "A list that is incomplete").
    ///
    /// Every class file and every marker is either a row or the reason for `incomplete`, whatever it is that
    /// kept it from being a row (issue #1197): no reason is named here, so none can be forgotten. Only when
    /// there are files and none of them could be read is the whole list "unavailable" (issue #1179).
    func listClasses(_ reply: @escaping ClassReply) {
        serve(none: ["classes": [Any]()], Self.list) { word, found in
            // What this read found, never kept: the next one that works shows the list again.
            guard var answer = found else { return reply(["classes": [Any](), "status": "unavailable"]) }
            answer["status"] = word
            reply(answer)
        }
    }

    /// The list without its status: every class file is read once, and parsed only when its row is not kept.
    /// Throws when it is unavailable.
    private static func list(_ cache: ClassCache) throws -> [String: Any] {
        var rows: [ClassRows.Row] = []
        var known: Set<String> = []
        var files = 0, unread = 0
        try cache.eachSaved { id, saved in
            known.insert(id)
            files += 1
            switch saved {
            case let .whole(_, row): if let row = row { rows.append(row) }
            case .damaged: break
            case .unread: unread += 1
            }
        }
        if files > 0, unread == files { throw ClassCacheError.unreadable }
        let skipped = try cache.skipped()
        var out: [String: Any] = ["classes": ClassRows.ordered(rows).map { shown($0, older: skipped.contains($0.id)) }]
        if !known.union(skipped).isSubset(of: rows.map { $0.id }) { out["incomplete"] = true }
        return out
    }

    private static func shown(_ row: ClassRows.Row, older: Bool) -> [String: Any] {
        var out: [String: Any] = ["id": row.id, "title": row.title, "minutes": row.minutes, "songs": row.songs]
        if let source = row.source { out["source"] = source }
        if older { out["notUpdated"] = true }
        if row.newer { out["needsNewer"] = true }
        return out
    }

    /// Syncs now, then answers as `listClasses`. A running sync of the same pairing is joined, not doubled.
    func syncNow(_ reply: @escaping ClassReply) {
        sync.run { [weak self] outcome in
            guard let self = self else { return reply(nil) }
            self.say(Self.word(outcome))
            self.listClasses(reply)
        }
    }

    /// `{document}` for a cached class, or `{error: "not_found"}`.
    func getClass(_ id: String, _ reply: @escaping ClassReply) {
        guard Calls.isClassId(id) else { return reply(nil) }
        let none: [String: Any] = ["error": "not_found"]
        serve(none: none, { cache in
            guard let found = try cache.whole(id) else { return none }
            return ["document": found.document]
        }) { _, found in reply(found ?? none) }
    }

    /// Unpairs this phone: the token and the cache go, and instructor mode closes (PairingService.forgotten).
    func unpair() {
        pairing.unpair()
        say("waiting")
    }

    /// The screen that made this is gone: its reads, its sync and its pairing stop, and none of them reads,
    /// stores or deletes anything after this returns: what was under way is waited for. The screen made next
    /// starts from what is stored.
    func close() {
        closed = true
        pairing.close()
        sync.stop()
        work.now {}
    }

    private var shownStatus: String {
        // Whatever the last sync said, it said it of a pairing that is gone.
        if pairing.holding == nil { return "unpaired" }
        if case .paired(_, _, true, _) = pairing.view() { return "expired" }
        return sync.busy ? "syncing" : status
    }

    private static func word(_ outcome: ClassSync.Outcome) -> String {
        switch outcome {
        case .upToDate: return "synced"
        case .offline: return "offline"
        case .expired, .notPaired: return "expired"
        case .gone: return "unpaired"
        case .retry, .unexpected, .storage: return "waiting"
        // Nothing settled: whose classes they are was not said, or the sync was of a pairing no longer held,
        // which says nothing of the one that is.
        case .superseded, .accountUnknown: return "waiting"
        }
    }
}
