package org.classbeat.player.classes

import org.classbeat.player.backend.Calls
import org.classbeat.player.backend.Json
import org.classbeat.player.pairing.PairingService
import org.classbeat.player.pairing.PairingView
import org.classbeat.player.policy.AnswerPolicy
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
 * the cache and the sync are given. Main thread only.
 */
class InstructorIntents(
    private val pairing: PairingService,
    private val cache: ClassCache,
    private val sync: ClassSync,
) {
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
     * Makes the cache the paired account's before anything is read from it: another account's classes,
     * markers and last sync's word go first. False when no pairing says whose it is, or the one held
     * does not know its account yet: nothing is served, and the cache is not touched.
     */
    private fun open(): Boolean {
        if (pairing.holding() != statusOf) say("waiting")
        val account = pairing.holder()?.accountId ?: return false
        if (cache.bind(account)) say("waiting")
        return true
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
    fun listClasses(reply: Reply) {
        val rows = ArrayList<ClassRows.Row>()
        val files = HashSet<String>()
        var unread = 0
        val skipped: Set<String>
        try {
            val mine = open()
            if (mine) {
                cache.eachSaved { id, saved ->
                    files += id
                    if (saved is ClassCache.Saved.Unread) unread++
                    if (saved is ClassCache.Saved.Whole) ClassRows.row(id, Json.tryParse(saved.text).getOrNull())?.let(rows::add)
                }
            }
            skipped = if (mine) cache.skipped() else emptySet()
        } catch (e: Exception) {
            return unavailable(reply)
        }
        if (files.isNotEmpty() && unread == files.size) return unavailable(reply)
        val list = ClassRows.sorted(rows).map {
            val row = mapOf("id" to it.id, "title" to it.title, "minutes" to (it.lengthMs / 60_000).roundToLong(), "songs" to it.songs)
            val source = it.source?.let { name -> mapOf("source" to name) } ?: emptyMap()
            row + source + listOf("notUpdated" to (it.id in skipped), "needsNewer" to it.newer).filter { (_, on) -> on }
        }
        val shown = rows.map { it.id }.toSet()
        val reading = mapOf("classes" to list, "status" to shownStatus())
        answer(reply, if ((files + skipped).any { it !in shown }) reading + ("incomplete" to true) else reading)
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
        val text = try {
            if (open()) cache.document(id) else null
        } catch (e: Exception) {
            null
        }
        val document = text?.let { Json.tryParse(it).getOrNull() } ?: return answer(reply, mapOf("error" to "not_found"))
        answer(reply, mapOf("document" to document))
    }

    /** Unpairs this phone: the token and the cache go, and instructor mode closes (the edge's forgotten). */
    fun unpair() {
        pairing.unpair()
        say("waiting")
    }

    /**
     * The activity is being destroyed: its sync and its pairing stop, and neither reads, stores or
     * deletes anything more. The activity made next starts from what is stored.
     */
    fun close() {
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
