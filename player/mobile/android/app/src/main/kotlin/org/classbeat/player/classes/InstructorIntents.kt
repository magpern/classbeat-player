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
    /** The last sync's outcome in the class list's words (docs/design/class-list.md, "Status"). */
    private var status = "syncing"

    /**
     * The pairing [status] came from, by [PairingService.holding]'s number, which holds nothing of the
     * pairing; null for none. The word belongs to that pairing: a new pairing, of the same account too,
     * starts at "syncing" with the cache kept, so "expired" of the pairing before never shows for a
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
        if (pairing.holding() != statusOf) say("syncing")
        val account = pairing.holder()?.accountId ?: return false
        if (cache.bind(account)) say("syncing")
        return true
    }

    /**
     * `{classes: [{id, title, minutes, songs, notUpdated?}], status, incomplete?}`: every cached class
     * with the list's shape. The two optional keys are present only as true (a missing key means false,
     * for the parser iOS shares) and carry no id, title or count: `notUpdated` on a row whose newer
     * version was rejected (an older copy is shown), `incomplete` when a rejected class, or one whose saved
     * file is damaged, has no row (docs/design/class-list.md, "A list that is incomplete").
     */
    fun listClasses(reply: Reply) {
        val rows: List<ClassRows.Row>
        val skipped: Set<String>
        val damaged: Set<String>
        try {
            val mine = open()
            val held = if (mine) cache.held() else emptyMap()
            damaged = held.filterValues { it == null }.keys
            rows = held.keys.mapNotNull { id -> cache.document(id)?.let { ClassRows.row(id, Json.tryParse(it).getOrNull()) } }
            skipped = if (mine) cache.skipped() else emptySet()
        } catch (e: Exception) {
            return answer(reply, mapOf("classes" to emptyList<Any>(), "status" to "unavailable"))
        }
        val status = shownStatus()
        // No cue beside the "could not be read" plate. Unpaired, there is no marker to show one for.
        val cues = status != "unavailable"
        val list = ClassRows.sorted(rows).map {
            val row = mapOf("id" to it.id, "title" to it.title, "minutes" to (it.lengthMs / 60_000).roundToLong(), "songs" to it.songs)
            if (cues && it.id in skipped) row + ("notUpdated" to true) else row
        }
        val shown = rows.map { it.id }.toSet()
        val reading = mapOf("classes" to list, "status" to status)
        val incomplete = cues && (skipped + damaged).any { it !in shown }
        answer(reply, if (incomplete) reading + ("incomplete" to true) else reading)
    }

    /** Syncs now, then answers as [listClasses]. A running sync of the same pairing is joined, not doubled. */
    fun syncNow(reply: Reply) {
        sync.run { outcome ->
            // A sync let go for a newer pairing says nothing about the pairing held: the list shows
            // that pairing's own state, "syncing" until its own sync settles (issue #1138).
            say(if (outcome == ClassSync.Outcome.SUPERSEDED) "syncing" else word(outcome))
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
        say("syncing")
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
        return if (view is PairingView.Paired && view.expired) "expired" else status
    }

    private fun answer(reply: Reply, data: Map<String, Any?>) {
        reply(if (AnswerPolicy.mayAnswer(data, pairing.secrets())) data else null)
    }

    private fun word(outcome: ClassSync.Outcome): String = when (outcome) {
        ClassSync.Outcome.UP_TO_DATE -> "synced"
        ClassSync.Outcome.OFFLINE -> "offline"
        ClassSync.Outcome.RETRY, ClassSync.Outcome.UNEXPECTED -> "waiting"
        ClassSync.Outcome.EXPIRED, ClassSync.Outcome.NOT_PAIRED -> "expired"
        ClassSync.Outcome.GONE -> "unpaired"
        ClassSync.Outcome.STORAGE -> "unavailable"
        // Whose classes they are is asked again at the next sync; until then the list is as before a first sync.
        ClassSync.Outcome.SUPERSEDED, ClassSync.Outcome.ACCOUNT_UNKNOWN -> "syncing"
    }
}
