package org.classbeat.player.classes

import org.classbeat.player.backend.BackendTransport
import org.classbeat.player.backend.Calls
import org.classbeat.player.classes.ClassAnswers.FetchResult
import org.classbeat.player.classes.ClassAnswers.ListResult
import org.classbeat.player.classes.ClassAnswers.Refusal
import org.classbeat.player.pairing.PairingProtocol
import org.classbeat.player.pairing.PairingRecord

/**
 * The phone's copy of one account's classes, in native storage the web view cannot reach. Each
 * write is durable before it returns and throws if it could not be made.
 */
interface ClassCache {
    /**
     * Makes the cache [account]'s (an [accountKey]). Called with the current pairing before anything
     * is read, served or synced. A cache of another account, or of none on record, is wiped first
     * (issue #1132); true when it was. Throws when that could not be done: nothing may be read then.
     */
    fun bind(account: String): Boolean

    /** The last place synced to; 0 for none. */
    fun cursor(): Long

    /** Every class held, by id, with the content hash of its stored document. */
    fun held(): Map<String, String>

    /** The stored document, as canonical JSON text, only when it still matches its hash; else null. */
    fun document(id: String): String?

    fun put(id: String, hash: String, text: String)

    fun remove(id: String)

    /**
     * The ids whose newer version was rejected as unusable and not yet replaced or removed. Only ids:
     * nothing of the rejected document is kept (docs/design/class-list.md, "What each client keeps").
     */
    fun skipped(): Set<String>

    /** Stores the cursor and the skipped ids in one write, so a restart never has one without the other. */
    fun commit(cursor: Long, skipped: Set<String>)

    /** Deletes every class, the cursor, the skipped ids and the account they were bound to. */
    fun clear()
}

/**
 * Brings the cache up to date with the account, page by page (ADR 0002 §7), as the desktop's sync
 * does. Pure: the transport, the cache and the pairing are ports. One sync runs at a time: a sync
 * asked for while one runs of the same pairing gets that one's outcome. After a new pairing it starts
 * afresh, and the one running ends as [Outcome.SUPERSEDED]. Not thread-safe: main thread only.
 *
 * The cursor moves only after a page's classes are stored, so a sync cut short repeats work and
 * never skips a class. A resync (the backend no longer has the cursor's history) walks the whole
 * list from 0 and only then removes what it did not see.
 */
class ClassSync(
    private val transport: BackendTransport,
    private val cache: ClassCache,
    /** The record to call with now; null when unpaired or expired. */
    private val credential: () -> PairingRecord?,
    /** A 401 that ends or pauses the pairing. */
    private val refused: (PairingProtocol.Refusal) -> Unit,
) {
    enum class Outcome { UP_TO_DATE, NOT_PAIRED, OFFLINE, RETRY, EXPIRED, GONE, UNEXPECTED, STORAGE,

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

    /** The pairing the running sync started with; null when none runs. */
    private var running: PairingRecord? = null

    fun run(done: (Outcome) -> Unit) {
        val record = credential() ?: return done(Outcome.NOT_PAIRED)
        // Joined only while the pairing is the one the running sync started with. After a new pairing
        // that sync is let go (its answers are ignored, below) and this one starts afresh, so the new
        // pairing never takes the old one's outcome (issue #1138).
        var letGo: List<(Outcome) -> Unit> = emptyList()
        waiting?.let { joined ->
            if (running?.token == record.token) {
                joined += done
                return
            }
            letGo = joined
        }
        // The new sync is recorded before anyone is answered, so a waiter that asks again joins it.
        waiting = mutableListOf(done)
        running = record
        letGo.forEach { it(Outcome.SUPERSEDED) }
        guarded(record) {
            cache.bind(accountKey(record))
            skipped = cache.skipped().toMutableSet()
            page(record, cache.cursor(), null)
        }
    }

    private fun finish(outcome: Outcome) {
        val all = waiting ?: return
        waiting = null
        running = null
        all.forEach { it(outcome) }
    }

    /** The pairing this sync started with is still the one held; else nothing more is written. */
    private fun current(record: PairingRecord) = credential()?.token == record.token

    /** Runs [step], turning a cache that could not be written into [Outcome.STORAGE]. */
    private fun guarded(record: PairingRecord, step: () -> Unit) {
        // A sync let go by a newer one writes, serves and reports nothing.
        if (running !== record) return
        if (!current(record)) return finish(Outcome.SUPERSEDED)
        try {
            step()
        } catch (e: Exception) {
            finish(Outcome.STORAGE)
        }
    }

    private fun stop(why: Refusal) {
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
        transport.send(Calls.changes(record.origin, record.token, after)) { answer ->
            guarded(record) {
                when (val r = ClassAnswers.parseChanges(answer, after)) {
                    // A resync that asks for a resync again is not an answer to trust.
                    ListResult.Resync -> if (seen == null) page(record, 0, HashSet()) else finish(Outcome.UNEXPECTED)
                    is ListResult.Refused -> stop(r.why)
                    is ListResult.Page -> apply(record, r, r.changes.iterator(), cache.held(), seen)
                }
            }
        }
    }

    /** Applies a page's changes one by one, fetching each class whose hash changed. */
    private fun apply(record: PairingRecord, page: ListResult.Page, rest: Iterator<ClassAnswers.Change>, held: Map<String, String>, seen: MutableSet<String>?) {
        while (rest.hasNext()) {
            val c = rest.next()
            if (c.removed) {
                seen?.remove(c.id)
                cache.remove(c.id)
                skipped.remove(c.id)
                continue
            }
            seen?.add(c.id)
            // Held and verified at this hash: any earlier rejection of this class is over.
            if (held[c.id] == c.hash) {
                skipped.remove(c.id)
                continue
            }
            return fetch(record, c.id) { apply(record, page, rest, held, seen) }
        }
        when {
            page.more -> {
                if (seen == null) cache.commit(page.cursor, skipped)
                page(record, page.cursor, seen)
            }
            seen != null -> {
                cache.held().keys.filter { it !in seen }.forEach(cache::remove)
                // A completed resync is the server's word that an unlisted class is gone: its marker goes too.
                skipped.retainAll(seen)
                cache.commit(page.cursor, skipped)
                finish(Outcome.UP_TO_DATE)
            }
            else -> {
                cache.commit(page.cursor, skipped)
                finish(Outcome.UP_TO_DATE)
            }
        }
    }

    private fun fetch(record: PairingRecord, id: String, next: () -> Unit) {
        transport.send(Calls.classDocument(record.origin, record.token, id)) { answer ->
            guarded(record) {
                when (val r = ClassAnswers.parseClass(answer, id)) {
                    is FetchResult.Class -> {
                        cache.put(id, r.hash, r.text)
                        skipped.remove(id)
                        next()
                    }
                    FetchResult.NotFound -> {
                        cache.remove(id)
                        skipped.remove(id)
                        next()
                    }
                    // A class the phone cannot check is skipped; a copy it already holds is kept. Only its
                    // id is noted, and stored with the page's cursor.
                    FetchResult.Unusable -> {
                        skipped.add(id)
                        next()
                    }
                    is FetchResult.Refused -> stop(r.why)
                }
            }
        }
    }
}
