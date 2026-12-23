package org.classbeat.player.fake

import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.HttpAnswer
import org.classbeat.player.backend.Json
import org.classbeat.player.classes.ClassCache
import org.classbeat.player.classes.ClassRows

/** Class documents and the player API's answers about them, as the fake backend sends them. */
object FakeClasses {
    fun id(n: Int) = "00000000-0000-4000-8000-%012d".format(n)

    fun doc(title: String, lengthMs: Double = 2_700_000.0, songs: Int = 2, sport: String = "cycling", source: String = "none"): Map<String, Any?> = mapOf(
        "class" to mapOf("title" to title, "length_ms" to lengthMs, "sport" to sport),
        "music" to mapOf("source" to source),
        "songs" to List(songs) { mapOf("n" to it.toDouble()) },
    )

    fun hash(doc: Any?) = CanonicalJson.contentHash(doc)

    fun change(id: String, position: Long, doc: Any? = null) = mapOf(
        "class_id" to id,
        "source" to "classbeat",
        "source_class_id" to "c$position",
        "publication_number" to 1.0,
        "removed" to (doc == null),
        "content_hash" to doc?.let(::hash),
        "published_at" to "2026-11-01T10:00:00Z",
        "position" to position.toDouble(),
    )

    fun page(cursor: Long, more: Boolean, vararg changes: Map<String, Any?>) =
        HttpAnswer.Http(200, mapOf("changes" to changes.toList(), "cursor" to cursor.toDouble(), "more" to more), null)

    fun classAnswer(id: String, doc: Any?, hash: String = hash(doc)) = HttpAnswer.Http(
        200,
        mapOf(
            "class_id" to id,
            "source" to "classbeat",
            "source_class_id" to "c",
            "publication_number" to 1.0,
            "content_hash" to hash,
            "position" to 1.0,
            "document" to doc,
        ),
        null,
    )
}

/** The class cache in memory; [fails] makes every write throw, as a full disk would. */
class MemoryCache : ClassCache {
    /** Whose classes these are; null for none on record. */
    var account: String? = null
    val docs = linkedMapOf<String, Pair<String, String>>()

    /** The ids whose file is damaged. */
    val damaged = mutableSetOf<String>()

    /** The ids of [docs] whose file cannot be read now: nothing but [ids] tells of them. */
    val unread = mutableSetOf<String>()

    /** Makes removing this id's file throw: it is there and cannot go. */
    var keeps: String? = null
    var position = 0L
    var fails = false

    /** The ids stored with the cursor, as [ClassCache.skipped] gives them. */
    var skippedIds: Set<String> = emptySet()

    /** Makes only the cursor commit throw: the app stopping after a class was kept, before the cursor moved. */
    var failsCommit = false

    override fun bind(account: String): Boolean {
        if (this.account == account) return false
        clear()
        this.account = account
        return true
    }

    private fun mine(account: String) {
        if (this.account != account) throw ClassCache.NotThisAccount()
    }

    override fun cursor() = position

    override fun eachSaved(visit: (String, ClassCache.Saved) -> Unit) {
        docs.forEach { (id, doc) -> visit(id, if (id in unread) ClassCache.Saved.Unread else ClassCache.Saved.Whole(doc.first, ClassRows.row(id, read(doc.second).document))) }
        damaged.forEach { visit(it, ClassCache.Saved.Damaged) }
    }

    private fun read(text: String) = ClassCache.Document(text, Json.tryParse(text).getOrNull())

    override fun held(going: () -> Unit): Map<String, String?> = (docs - unread).mapValues { it.value.first } + damaged.associateWith { null }

    override fun ids(): Set<String> = docs.keys + damaged

    override fun whole(id: String) = docs[id]?.second?.takeIf { id !in unread }?.let(::read)

    override fun put(account: String, id: String, hash: String, text: String) {
        mine(account)
        if (fails) error("disk full")
        docs[id] = hash to text
        damaged.remove(id)
        unread.remove(id)
    }

    override fun remove(account: String, id: String) {
        mine(account)
        if (fails || id == keeps) error("disk full")
        docs.remove(id)
        damaged.remove(id)
        unread.remove(id)
    }

    override fun skipped() = skippedIds

    override fun commit(account: String, cursor: Long, skipped: Set<String>) {
        mine(account)
        if (fails || failsCommit) error("disk full")
        position = cursor
        skippedIds = skipped.toSet()
    }

    override fun clear() {
        account = null
        docs.clear()
        damaged.clear()
        unread.clear()
        position = 0
        skippedIds = emptySet()
    }
}
