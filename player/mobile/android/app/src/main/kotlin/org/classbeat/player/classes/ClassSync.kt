package org.classbeat.player.classes

import org.classbeat.player.backend.BackendTransport
import org.classbeat.player.backend.Calls
import org.classbeat.player.classes.ClassAnswers.FetchResult
import org.classbeat.player.classes.ClassAnswers.ListResult
import org.classbeat.player.classes.ClassAnswers.Refusal
import org.classbeat.player.pairing.PairingProtocol
import org.classbeat.player.pairing.PairingProtocol.Device
import org.classbeat.player.pairing.PairingRecord

/**
 * Brings the cache up to date with the account, page by page (ADR 0002 §7), as the desktop's sync
 * does. Pure: the transport, the cache and the pairing are ports. The cache belongs to an account id,
 * so a sync of a pairing that has none yet asks for it first, and reads and writes nothing until it
 * has it (issue #1137). One sync runs at a time: a sync asked for while one runs of the same pairing
 * gets that one's outcome. After a new pairing it starts afresh, and the one running ends as
 * [Outcome.SUPERSEDED]. Not thread-safe: main thread only.
 *
 * The cursor moves only after a page's classes are stored, so a sync cut short repeats work and
 * never skips a class. A resync (the backend no longer has the cursor's history) walks the whole
 * list from 0 and only then removes what it did not see. The cursor is past a class whose file is
 * damaged, so each sync ends by asking for those again, by id (issue #1184). A class whose answer cannot
 * be read holds up no other: the rest are brought up to date, and the cursor stays before its page, so
 * the next sync asks for it again (issue #1197).
 */
class ClassSync(
    private val transport: BackendTransport,
    private val cache: ClassCache,
    /** The record to call with now; null when unpaired or expired. */
    private val credential: () -> PairingRecord?,
    /** A 401 that ends or pauses the pairing. */
    private val refused: (PairingProtocol.Refusal) -> Unit,
    /** `GET /api/player/device` was answered for the pairing with this token: the pairing keeps the account id. */
    private val checked: (String, Device) -> Unit,
) {
    enum class Outcome { UP_TO_DATE, NOT_PAIRED, OFFLINE, RETRY, EXPIRED, GONE, UNEXPECTED, STORAGE,

        /** The backend answered, and named no account (an older one): nothing was read or stored. */
        ACCOUNT_UNKNOWN,

        /**
         * This sync ended because its pairing is no longer the one held: a newer pairing replaced it, or
         * the phone was unpaired or the pairing expired in the middle of it. Says nothing of the pairing
         * held: never a status.
         */
        SUPERSEDED,
    }

    private var waiting: MutableList<(Outcome) -> Unit>? = null

    /** The skipped ids this sync works on: loaded from the cache at its start, stored with each cursor. */
    private var skipped: MutableSet<String> = HashSet()

    /** Where the page being applied was asked from: with this cursor stored, that page comes again. */
    private var from = 0L

    /** The cursor to keep, and what to end with, once a class's answer could not be read. */
    private class Stuck(val cursor: Long, val why: Refusal)

    /** The first such class of this sync; null for none. */
    private var stuck: Stuck? = null

    /** Whether a sync is running: from when it is asked for until it has answered. */
    val busy: Boolean get() = waiting != null

    /** The pairing the running sync started with; null when none runs. */
    private var running: PairingRecord? = null

    private var stopped = false

    /**
     * The activity that made this is being destroyed: the sync running writes nothing more, asks for
     * nothing more and answers nobody (the page that asked goes too), and no other starts.
     */
    fun stop() {
        stopped = true
        waiting = null
        running = null
    }

    fun run(done: (Outcome) -> Unit) {
        if (stopped) return
        val record = credential() ?: return done(Outcome.NOT_PAIRED)
        // Joined only while the pairing is the one the running sync started with. After a new pairing
        // that sync is let go (its answers are ignored, below) and this one starts afresh, so the new
        // pairing never takes the old one's outcome (issue #1138).
        var letGo: List<(Outcome) -> Unit> = emptyList()
        waiting?.let { joined ->
            if (running?.continues(record) == true) {
                joined += done
                return
            }
            letGo = joined
        }
        // The new sync is recorded before anyone is answered, so a waiter that asks again joins it.
        waiting = mutableListOf(done)
        running = record
        letGo.forEach { it(Outcome.SUPERSEDED) }
        guarded(record) { if (record.accountId == null) identify(record) else start(record) }
    }

    /** Asks whose pairing this is, and goes on once that is known. Nothing is cached or read before. */
    private fun identify(record: PairingRecord) {
        transport.send(Calls.device(record.origin, record.token)) { answer ->
            guarded(record) {
                val device = PairingProtocol.parseDevice(answer)
                if (device !is Device.Ok) return@guarded refuse(ClassAnswers.refusal(answer))
                checked(record.token, device)
                val known = credential()
                when {
                    known == null || !record.continues(known) -> finish(Outcome.SUPERSEDED)
                    known.accountId == null -> finish(Outcome.ACCOUNT_UNKNOWN)
                    else -> {
                        running = known
                        start(known)
                    }
                }
            }
        }
    }

    private fun start(record: PairingRecord) {
        cache.bind(record.account())
        skipped = cache.skipped().toMutableSet()
        stuck = null
        page(record, cache.cursor(), null)
    }

    /** The account every write is for: known, since only [start] leads to one. */
    private fun PairingRecord.account(): String = checkNotNull(accountId) { "no account" }

    private fun finish(outcome: Outcome) {
        val all = waiting ?: return
        waiting = null
        running = null
        all.forEach { it(outcome) }
    }

    /** The pairing this sync started with is still the one held; else nothing more is written. */
    private fun current(record: PairingRecord) = record.continues(credential())

    /** Runs [step], turning a cache that could not be written into [Outcome.STORAGE]. */
    private fun guarded(record: PairingRecord, step: () -> Unit) {
        // A sync let go by a newer one writes, serves and reports nothing.
        if (running !== record) return
        if (!current(record)) return finish(Outcome.SUPERSEDED)
        try {
            step()
        } catch (e: ClassCache.NotThisAccount) {
            // The cache is another account's by now: this sync has nothing left to bring up to date.
            finish(Outcome.SUPERSEDED)
        } catch (e: Exception) {
            finish(Outcome.STORAGE)
        }
    }

    private fun refuse(why: Refusal) {
        when (why) {
            Refusal.GONE -> refused(PairingProtocol.Refusal.GONE)
            Refusal.EXPIRED -> refused(PairingProtocol.Refusal.EXPIRED)
            else -> Unit
        }
        finish(
            when (why) {
                Refusal.OFFLINE -> Outcome.OFFLINE
                Refusal.RETRY -> Outcome.RETRY
                Refusal.GONE -> Outcome.GONE
                Refusal.EXPIRED -> Outcome.EXPIRED
                Refusal.UNEXPECTED -> Outcome.UNEXPECTED
            },
        )
    }

    /** [seen] is non-null during a resync: every class id the full walk has listed so far. */
    private fun page(record: PairingRecord, after: Long, seen: MutableSet<String>?) {
        from = after
        transport.send(Calls.changes(record.origin, record.token, after)) { answer ->
            guarded(record) {
                when (val r = ClassAnswers.parseChanges(answer, after)) {
                    ListResult.Resync -> {
                        // A resync that asks for a resync again is not an answer to trust.
                        if (seen != null) return@guarded finish(Outcome.UNEXPECTED)
                        // A cursor kept for a class not answered so far is of the history that is gone.
                        stuck = null
                        page(record, 0, HashSet())
                    }
                    is ListResult.Refused -> refuse(r.why)
                    is ListResult.Page -> apply(record, r, r.changes.iterator(), cache.held().toMutableMap(), seen)
                }
            }
        }
    }

    /**
     * Applies a page's changes one by one, fetching each class whose hash changed. [held] is what was held
     * when the page came, less what the page removed or fetched.
     */
    private fun apply(record: PairingRecord, page: ListResult.Page, rest: Iterator<ClassAnswers.Change>, held: MutableMap<String, String?>, seen: MutableSet<String>?) {
        while (rest.hasNext()) {
            val c = rest.next()
            if (c.removed) {
                seen?.remove(c.id)
                cache.remove(record.account(), c.id)
                skipped.remove(c.id)
                held.remove(c.id)
                continue
            }
            seen?.add(c.id)
            // Held and verified at this hash: any earlier rejection of this class is over.
            if (held[c.id] == c.hash) {
                skipped.remove(c.id)
                continue
            }
            held.remove(c.id)
            return fetch(record, c.id) { apply(record, page, rest, held, seen) }
        }
        when {
            page.more -> {
                if (seen == null) cache.commit(record.account(), reached(page), skipped)
                page(record, page.cursor, seen)
            }
            seen != null -> {
                // One whose file cannot be read now goes too: the server's word is all it takes (issue #1209).
                cache.ids().filter { it !in seen }.forEach { cache.remove(record.account(), it) }
                // A completed resync is the server's word that an unlisted class is gone: its marker goes too.
                skipped.retainAll(seen)
                held.keys.retainAll(seen)
                settle(record, reached(page), held)
            }
            else -> settle(record, reached(page), held)
        }
    }

    /** The cursor to store once [page] is applied: never past a class that is to be asked for again. */
    private fun reached(page: ListResult.Page): Long = stuck?.cursor ?: page.cursor

    /** The last page is applied: its cursor is stored, then what is damaged in [held] is fetched again. */
    private fun settle(record: PairingRecord, cursor: Long, held: Map<String, String?>) {
        cache.commit(record.account(), cursor, skipped)
        mend(record, cursor, held.filterValues { it == null }.keys.iterator())
    }

    /**
     * Fetches the damaged classes again, one by one. The damaged file is replaced or removed last, after
     * the marker is stored: stopped anywhere, the class still counts as missing and is asked for again.
     */
    private fun mend(record: PairingRecord, cursor: Long, damaged: Iterator<String>) {
        if (!damaged.hasNext()) return stuck.let { if (it == null) finish(Outcome.UP_TO_DATE) else refuse(it.why) }
        val id = damaged.next()
        transport.send(Calls.classDocument(record.origin, record.token, id)) { answer ->
            guarded(record) {
                val r = ClassAnswers.parseClass(answer, id)
                if (r is FetchResult.Refused) return@guarded refuse(r.why)
                // Nothing is stored: its damaged file is the mark, and the next sync asks for it again.
                if (r is FetchResult.Unreadable) {
                    stuck = stuck ?: Stuck(cursor, r.why)
                    return@guarded mend(record, cursor, damaged)
                }
                if (r == FetchResult.Unusable) skipped.add(id) else skipped.remove(id)
                cache.commit(record.account(), cursor, skipped)
                if (r is FetchResult.Class) cache.put(record.account(), id, r.hash, r.text) else cache.remove(record.account(), id)
                mend(record, cursor, damaged)
            }
        }
    }

    private fun fetch(record: PairingRecord, id: String, next: () -> Unit) {
        transport.send(Calls.classDocument(record.origin, record.token, id)) { answer ->
            guarded(record) {
                when (val r = ClassAnswers.parseClass(answer, id)) {
                    is FetchResult.Class -> {
                        cache.put(record.account(), id, r.hash, r.text)
                        skipped.remove(id)
                        next()
                    }
                    FetchResult.NotFound -> {
                        cache.remove(record.account(), id)
                        skipped.remove(id)
                        next()
                    }
                    // A class the phone cannot check is skipped; a copy it already holds is kept. Only its
                    // id is noted, and stored with the page's cursor.
                    FetchResult.Unusable -> {
                        skipped.add(id)
                        next()
                    }
                    // Noted as missing too, but the cursor stays before this page: it is asked for again.
                    is FetchResult.Unreadable -> {
                        skipped.add(id)
                        stuck = stuck ?: Stuck(from, r.why)
                        next()
                    }
                    is FetchResult.Refused -> refuse(r.why)
                }
            }
        }
    }
}
