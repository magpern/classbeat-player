package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.BackendTransport
import org.classbeat.player.backend.Calls
import org.classbeat.player.backend.HttpAnswer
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
 * [Outcome.SUPERSEDED]. Not thread-safe: main thread only, and the transport answers there. The cache is
 * read and written, and classes are parsed and hashed, in [work] (issue #1215).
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
    private val work: ClassWork,
    /** The record to call with now; null when unpaired or expired. Asked off the main thread too. */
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

    /** The cursor to keep, and what to end with, once a class's answer could not be read. */
    private class Stuck(val cursor: Long, val why: Refusal)

    /** One sync, told from any other by being itself: the pairing it started with, and who waits for it. */
    private class Run(var record: PairingRecord, first: (Outcome) -> Unit) {
        val waiting = mutableListOf(first)

        /** The skipped ids it works on: loaded from the cache at its start, stored with each cursor. */
        val skipped = HashSet<String>()

        /** The first class whose answer could not be read; null for none. */
        var stuck: Stuck? = null
    }

    /** The sync running; null when none runs. */
    private var running: Run? = null

    /** Whether a sync is running: from when it is asked for until it has answered. */
    val busy: Boolean get() = running != null

    private var stopped = false

    /**
     * The activity that made this is being destroyed: the sync running writes nothing more, asks for
     * nothing more and answers nobody (the page that asked goes too), and no other starts.
     */
    fun stop() {
        stopped = true
        running = null
    }

    fun run(done: (Outcome) -> Unit) {
        if (stopped) return
        val record = credential() ?: return done(Outcome.NOT_PAIRED)
        // Joined only while the pairing is the one the running sync started with. After a new pairing
        // that sync is let go (its answers are ignored, below) and this one starts afresh, so the new
        // pairing never takes the old one's outcome (issue #1138).
        val before = running
        if (before != null && before.record.continues(record)) {
            before.waiting += done
            return
        }
        // The new sync is recorded before anyone is answered, so a waiter that asks again joins it.
        val run = Run(record, done)
        running = run
        before?.waiting?.forEach { it(Outcome.SUPERSEDED) }
        guarded(run) { if (record.accountId == null) identify(run) else start(run) }
    }

    /** Asks whose pairing this is, and goes on once that is known. Nothing is cached or read before. */
    private fun identify(run: Run): Unit = ask(run, Calls.device(run.record.origin, run.record.token)) { answer ->
        val device = PairingProtocol.parseDevice(answer)
        if (device !is Device.Ok) return@ask refuse(ClassAnswers.refusal(answer))
        checked(run.record.token, device)
        val known = credential()
        when {
            known == null || !run.record.continues(known) -> finish(Outcome.SUPERSEDED)
            known.accountId == null -> finish(Outcome.ACCOUNT_UNKNOWN)
            else -> {
                run.record = known
                start(run)
            }
        }
    }

    private fun start(run: Run): Unit = store(run, { account ->
        cache.bind(account)
        cache.skipped() to cache.cursor()
    }) { (skipped, cursor) ->
        run.skipped += skipped
        page(run, cursor, null)
    }

    private fun finish(outcome: Outcome) {
        val all = running?.waiting ?: return
        running = null
        all.forEach { it(outcome) }
    }

    /** Sends one call and runs [step] on its answer, if this sync is still the one running. */
    private fun ask(run: Run, request: BackendRequest, step: (HttpAnswer) -> Unit) =
        transport.send(request) { answer -> guarded(run) { step(answer) } }

    /**
     * Does [job], which gets the account every write is for, in [work], and runs [step] on what it gave, if
     * this sync is still the one running. Asked for only by the sync that runs, and done in the order asked
     * for: a wipe for a newer pairing comes after it, and a write that would come after a wipe is not asked
     * for. A job that has not started when its pairing goes, or its activity, does nothing.
     */
    private fun <T> store(run: Run, job: (String) -> T, step: (T) -> Unit) {
        val record = run.record
        // Known, since only [start] leads to a job.
        val account = checkNotNull(record.accountId) { "no account" }
        work.run({
            stillHeld(record)
            job(account)
        }) { done -> guarded(run) { step(done.getOrThrow()) } }
    }

    /** Throws when [record] is not the pairing held any more. Any thread. */
    private fun stillHeld(record: PairingRecord) {
        if (!record.continues(credential())) throw ClassCache.NotThisAccount()
    }

    /** Runs [step], turning a cache that could not be read or written into [Outcome.STORAGE]. */
    private fun guarded(run: Run, step: () -> Unit) {
        // A sync let go by a newer one, or stopped, writes, serves and reports nothing.
        if (running !== run) return
        // The pairing it started with is still the one held; else nothing more is written.
        if (!run.record.continues(credential())) return finish(Outcome.SUPERSEDED)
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
    private fun page(run: Run, after: Long, seen: MutableSet<String>?): Unit = ask(run, Calls.changes(run.record.origin, run.record.token, after)) { answer ->
        when (val r = ClassAnswers.parseChanges(answer, after)) {
            ListResult.Resync -> {
                // A resync that asks for a resync again is not an answer to trust.
                if (seen != null) return@ask finish(Outcome.UNEXPECTED)
                // A cursor kept for a class not answered so far is of the history that is gone.
                run.stuck = null
                page(run, 0, HashSet())
            }
            is ListResult.Refused -> refuse(r.why)
            is ListResult.Page -> {
                val record = run.record
                store(run, { cache.held { stillHeld(record) } }) { apply(run, ClassPage(r, after, it.toMutableMap(), seen)) }
            }
        }
    }

    /** Applies the page's changes in order: what was removed goes, and each class whose hash changed is fetched. */
    private fun apply(run: Run, page: ClassPage) {
        val step = page.next(run.skipped)
        val on = { if (step.fetch == null) turn(run, page) else fetch(run, step.fetch, page) }
        if (step.removed.isEmpty()) on() else store(run, { account -> step.removed.forEach { cache.remove(account, it) } }) { on() }
    }

    /** Every change of the page is dealt with: stores the cursor and the markers, and goes on. */
    private fun turn(run: Run, page: ClassPage) {
        val seen = page.seen?.toSet()
        if (seen != null) {
            if (page.more) return page(run, page.cursor, page.seen)
            // A completed resync is the server's word that an unlisted class is gone: its marker goes too.
            run.skipped.retainAll(seen)
        }
        // Never past a class that is to be asked for again.
        val cursor = run.stuck?.cursor ?: page.cursor
        val skipped = run.skipped.toSet()
        store(run, { account ->
            // After a completed resync. One whose file cannot be read now goes too: the server's word is all it takes (issue #1209).
            if (seen != null) cache.ids().filter { it !in seen }.forEach { cache.remove(account, it) }
            cache.commit(account, cursor, skipped)
        }) { if (page.more) page(run, page.cursor, null) else mend(run, cursor, page.damaged()) }
    }

    /**
     * Fetches the damaged classes again, one by one. The damaged file is replaced or removed last, after
     * the marker is stored: stopped anywhere, the class still counts as missing and is asked for again.
     */
    private fun mend(run: Run, cursor: Long, damaged: List<String>) {
        val id = damaged.firstOrNull() ?: return run.stuck.let { if (it == null) finish(Outcome.UP_TO_DATE) else refuse(it.why) }
        ask(run, Calls.classDocument(run.record.origin, run.record.token, id)) { answer ->
            val before = run.skipped.toSet()
            store(run, { account ->
                val r = ClassAnswers.parseClass(answer, id)
                // Nothing is stored: its damaged file is the mark, and the next sync asks for it again.
                if (r !is FetchResult.Refused && r !is FetchResult.Unreadable) {
                    cache.commit(account, cursor, if (r == FetchResult.Unusable) before + id else before - id)
                    if (r is FetchResult.Class) cache.put(account, id, r.hash, r.text) else cache.remove(account, id)
                }
                r
            }) { r ->
                when (r) {
                    is FetchResult.Refused -> return@store refuse(r.why)
                    is FetchResult.Unreadable -> run.stuck = run.stuck ?: Stuck(cursor, r.why)
                    FetchResult.Unusable -> run.skipped.add(id)
                    is FetchResult.Class, FetchResult.NotFound -> run.skipped.remove(id)
                }
                mend(run, cursor, damaged.drop(1))
            }
        }
    }

    /** Fetches one class, then goes on with the rest of its [page]. */
    private fun fetch(run: Run, id: String, page: ClassPage): Unit = ask(run, Calls.classDocument(run.record.origin, run.record.token, id)) { answer ->
        store(run, { account ->
            ClassAnswers.parseClass(answer, id).also { r ->
                if (r is FetchResult.Class) cache.put(account, id, r.hash, r.text)
                if (r == FetchResult.NotFound) cache.remove(account, id)
            }
        }) { r ->
            when (r) {
                is FetchResult.Class, FetchResult.NotFound -> run.skipped.remove(id)
                // A class the phone cannot check is skipped; a copy it already holds is kept. Only its
                // id is noted, and stored with the page's cursor.
                FetchResult.Unusable -> run.skipped.add(id)
                // Noted as missing too, but the cursor stays before this page: it is asked for again.
                is FetchResult.Unreadable -> {
                    run.skipped.add(id)
                    run.stuck = run.stuck ?: Stuck(page.from, r.why)
                }
                is FetchResult.Refused -> return@store refuse(r.why)
            }
            apply(run, page)
        }
    }
}
