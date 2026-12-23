package org.classbeat.player.classes

import java.text.Collator
import java.util.Locale

/**
 * The instructor's class list rows, as the desktop's `core/sync/class-list.ts` builds them: one per
 * cached class whose document has the shape, sorted by title A to Z without regard to case or
 * accents, equal titles by id; never by time, use or popularity (plan rules 11 and 13). Pure.
 * The rows are kept beside the classes: a change to what [row] makes of a class raises [ClassRowFile]'s version.
 */
object ClassRows {
    /**
     * [source]: where the class's songs come from, as its document says it; the page knows the names, and says
     * of a class with another one that it needs a newer player (modes/classes.ts). [newer]: of a format this
     * app does not know, so the row says the same; its source is not read.
     */
    data class Row(val id: String, val title: String, val lengthMs: Double, val songs: Int, val source: String?, val newer: Boolean = false)

    private val SPORTS = setOf("cycling", "running")
    private val VERSION = Regex("^([0-9]+)\\.[0-9]+$")
    private const val KNOWN_MAJOR = "1"
    private const val UNTITLED = "Untitled class"

    /** Past any length a class can have (a day): the page refuses a whole list with a number it cannot hold. */
    private const val MAX_MS = 1e12

    /**
     * The displayed fields of a document, or null when it has not the shape: then the list has the
     * incomplete cue for it ([InstructorIntents.listClasses]).
     */
    fun row(id: String, doc: Any?): Row? {
        val d = doc as? Map<*, *> ?: return null
        return newerMajor(id, d) ?: known(id, d)
    }

    private fun length(v: Any?): Double? = (v as? Double)?.takeIf { it >= 0 && it < MAX_MS }

    /**
     * A document of a format major this app does not know (ADR 0003 section 7), as the desktop lists it
     * (`newerMajor`): its shape is not read, and only a title and a length that are plainly there are kept.
     */
    private fun newerMajor(id: String, d: Map<*, *>): Row? {
        val major = (d["format_version"] as? String)?.let(VERSION::matchEntire)?.groupValues?.get(1) ?: return null
        if (major.trimStart('0') == KNOWN_MAJOR) return null
        val cls = d["class"] as? Map<*, *> ?: emptyMap<Any, Any>()
        val title = (cls["title"] as? String)?.takeIf(String::isNotEmpty) ?: UNTITLED
        return Row(id, title, length(cls["length_ms"]) ?: 0.0, 0, source = null, newer = true)
    }

    private fun known(id: String, d: Map<*, *>): Row? {
        val cls = d["class"] as? Map<*, *> ?: return null
        val music = d["music"] as? Map<*, *> ?: return null
        val songs = d["songs"] as? List<*> ?: return null
        val title = (cls["title"] as? String)?.takeIf(String::isNotEmpty) ?: return null
        val length = length(cls["length_ms"]) ?: return null
        val sport = cls["sport"] as? String ?: return null
        // The music source's names are the class format's (schema/), not this file's: the phone shell's
        // Kotlin names no music provider (rules.test.ts). Any name is given to the page, which knows them.
        val source = music["source"] as? String ?: return null
        if (sport !in SPORTS || source.isEmpty()) return null
        return Row(id, title, length, songs.size, source)
    }

    fun sorted(rows: List<Row>): List<Row> {
        val titles = Collator.getInstance(Locale.ENGLISH).apply { strength = Collator.PRIMARY }
        return rows.sortedWith { a, b -> titles.compare(a.title, b.title).takeIf { it != 0 } ?: a.id.compareTo(b.id) }
    }
}
