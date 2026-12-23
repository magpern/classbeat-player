package org.classbeat.player.classes

import org.classbeat.player.backend.Calls
import org.classbeat.player.pairing.PairingService
import org.classbeat.player.pairing.PairingView
import org.classbeat.player.policy.AnswerPolicy
import java.io.IOException
import kotlin.math.roundToLong

/** An intent's answer for the page, or null for the one refused word. */
typealias Reply = (Map<String, Any?>?) -> Unit

/**
 * Instructor mode's class intents (ADR 0011 §3 and §4, issue #631): the list, one class and a sync.
 * The page names no path, address or token: each intent is one fixed native call, the device token
 * is added in native code (ClassSync), and every answer passes [AnswerPolicy] before it is sent. A
 * class reaches the page only from the cache, whose documents were checked against their content
 * hash, and only once the cache is bound to the account id of the pairing held ([open]); while that
 * id is unknown the list is empty, as before a first sync (issue #1137). Pure: the pairing,
 * the cache and the sync are given. Main thread only: classes are read and parsed off it, in [work]
 * (issue #1215), and what was read is given only while the pairing it was read for is still the one held.
 */
class InstructorIntents(
    private val pairing: PairingService,
    private val cache: ClassCache,
    private val work: ClassWork,
    private val sync: ClassSync,
) {
    /** The activity that made this is gone ([close]). */
    private var closed = false

    /** The pairing a piece of work was asked for is not the one held any more. */
    private class Stale : IllegalStateException("another pairing")

    /**
     * The last sync's outcome in the class list's words, "waiting" until one has settled anything
     * (docs/design/class-list.md, "Classes that could not be read, on the phones"). While one runs the
     * word is "syncing", whatever this is ([shownStatus]).
     */
    private var status = "waiting"

    /**
     * The pairing [status] came from, by [PairingService.holding]'s number, which holds nothing of the
     * pairing; null for none. The word belongs to that pairing: a new pairing, of the same account too,
     * starts at "waiting" with the cache kept, so "expired" of the pairing before never shows for a
     * valid one (issue #1138), and with no pairing held there is no word at all ([shownStatus]).
     */
    private var statusOf: Int? = null

    private fun say(word: String) {
        status = word
        statusOf = pairing.holding()
    }

    /**
     * Reads for the pairing held now. [job] runs in [work], in one step with the bind that makes the cache
     * its account's: another account's classes, markers and last sync's word go first. It gets a check to
     * make at each file, which ends the read when the pairing goes. When no pairing says whose the classes
     * are, or the one held does not know its account yet, the cache is not touched and the answer is [none].
     *
     * The phone may be unpaired or paired with another account meanwhile. Then what was read is let go, and
     * the pairing held by then is read for instead. After [close] nobody is answered: the page that asked is
     * gone. [then] gets the last sync's word as it was when this was asked for, so it is never newer than the
     * classes, and null when they could not be read.
     */
    private fun <T : Any> serve(none: T, job: (() -> Unit) -> T, then: (String, T?) -> Unit) {
        if (pairing.holding() != statusOf) say("waiting")
        val held = pairing.holding()
        val account = pairing.holder()?.accountId ?: return then(shownStatus(), none)
        val word = shownStatus()
        val same = { pairing.holding() == held && pairing.holder()?.accountId == account }
        val check = { if (!same()) throw Stale() }
        work.run({
            check()
            // Whether the bind wiped the cache, and what was read after it.
            cache.bind(account) to try {
                job(check)
            } catch (e: Exception) {
                null
            }
        }) { done ->
            if (closed) return@run
            if (!same()) return@run serve(none, job, then)
            val (wiped, read) = done.getOrNull() ?: (false to null)
            if (wiped) say("waiting")
            then(if (wiped) shownStatus() else word, read)
        }
    }

    /**
     * `{classes: [{id, title, minutes, songs, source?, notUpdated?, needsNewer?}], status, incomplete?}`.
     * `source` is the document's own word for where its songs come from, also one this app does not know;
     * a class of a format this app does not know has none. The other optional keys are present only as true
     * (a missing key means false) and carry no id, title or count: `notUpdated` on a row whose newer version
     * was rejected (an older copy is shown), `needsNewer` on one of a format this app does not know,
     * `incomplete` when a class has no row (docs/design/class-list.md, "A list that is incomplete").
     *
     * Every class file and every marker is either a row or the reason for `incomplete`, whatever it is that
     * kept it from being a row (issue #1197): no reason is named here, so none can be forgotten. Only when
     * there are files and none of them could be read is the whole list "unavailable" (issue #1179).
     */
    fun listClasses(reply: Reply) = serve(mapOf("classes" to emptyList<Any>()), ::list) { word, read ->
        if (read == null) unavailable(reply) else answer(reply, read + ("status" to word))
    }

    /** The list without its status: every class file is read once, and parsed only when its row is not kept. Throws when it is unavailable. */
    private fun list(check: () -> Unit): Map<String, Any?> {
        val rows = ArrayList<ClassRows.Row>()
        val files = HashSet<String>()
        var unread = 0
        cache.eachSaved { id, saved ->
            check()
            files += id
            if (saved is ClassCache.Saved.Unread) unread++
            if (saved is ClassCache.Saved.Whole) saved.row?.let(rows::add)
        }
        if (files.isNotEmpty() && unread == files.size) throw IOException("no class can be read")
        val skipped = cache.skipped()
        val list = ClassRows.sorted(rows).map {
            val row = mapOf("id" to it.id, "title" to it.title, "minutes" to (it.lengthMs / 60_000).roundToLong(), "songs" to it.songs)
            val source = it.source?.let { name -> mapOf("source" to name) } ?: emptyMap()
            row + source + listOf("notUpdated" to (it.id in skipped), "needsNewer" to it.newer).filter { (_, on) -> on }
        }
        val shown = rows.map { it.id }.toSet()
        return mapOf("classes" to list) + if ((files + skipped).any { it !in shown }) mapOf("incomplete" to true) else emptyMap()
    }

    /** What this read found, never kept: the next one that works shows the list again. */
    private fun unavailable(reply: Reply) = answer(reply, mapOf("classes" to emptyList<Any>(), "status" to "unavailable"))

    /** Syncs now, then answers as [listClasses]. A running sync of the same pairing is joined, not doubled. */
    fun syncNow(reply: Reply) {
        sync.run { outcome ->
            say(word(outcome))
            listClasses(reply)
        }
    }

    /** `{document}` for a cached class, or `{error: "not_found"}`. */
    fun getClass(id: String, reply: Reply) {
        if (!Calls.isClassId(id)) return reply(null)
        val none = mapOf<String, Any?>("error" to "not_found")
        serve(none, { cache.whole(id)?.let { mapOf("document" to it.document) } ?: none }) { _, read -> answer(reply, read ?: none) }
    }

    /** Unpairs this phone: the token and the cache go, and instructor mode closes (the edge's forgotten). */
    fun unpair() {
        pairing.unpair()
        say("waiting")
    }

    /**
     * The activity is being destroyed: its reads, its sync and its pairing stop. Nobody is answered, and
     * work that has not started reads, stores and deletes nothing. Only the piece under way ends, and a wipe
     * asked for is still done, both before the first read of the activity made next ([ClassQueue]).
     */
    fun close() {
        closed = true
        pairing.close()
        sync.stop()
    }

    private fun shownStatus(): String {
        // Whatever the last sync said, it said it of a pairing that is gone.
        if (pairing.holding() == null) return "unpaired"
        val view = pairing.view()
        return when {
            view is PairingView.Paired && view.expired -> "expired"
            sync.busy -> "syncing"
            else -> status
        }
    }

    private fun answer(reply: Reply, data: Map<String, Any?>) {
        reply(if (AnswerPolicy.mayAnswer(data, pairing.secrets())) data else null)
    }

    private fun word(outcome: ClassSync.Outcome): String = when (outcome) {
        ClassSync.Outcome.UP_TO_DATE -> "synced"
        ClassSync.Outcome.OFFLINE -> "offline"
        ClassSync.Outcome.EXPIRED, ClassSync.Outcome.NOT_PAIRED -> "expired"
        ClassSync.Outcome.GONE -> "unpaired"
        ClassSync.Outcome.RETRY, ClassSync.Outcome.UNEXPECTED, ClassSync.Outcome.STORAGE -> "waiting"
        // Nothing settled: whose classes they are was not said, or the sync was of a pairing no longer held
        // (issue #1138), which says nothing of the one that is.
        ClassSync.Outcome.SUPERSEDED, ClassSync.Outcome.ACCOUNT_UNKNOWN -> "waiting"
    }
}
