package org.classbeat.player.classes

import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.Json

/**
 * What the class list shows of one class, kept beside its file so that a list need not parse the whole class
 * (issue #1215), as iOS's ClassRowFile. Only [FileClassCache] reads and writes it. Pure.
 *
 * Five lines: the version, the class file's size, its content hash, the row as canonical JSON (null for a
 * class that has none), and a hash of the four before it. It counts only for the very bytes it was made of and
 * only when every byte of it is as written; any other is as good as none, and the class is read in full.
 */
object ClassRowFile {
    /**
     * To be raised whenever [ClassRows] makes another row of the same class, or a row holds something else, and
     * whenever what counts as an acceptable or canonical class changes ([Json], [CanonicalJson]): a row also says
     * that its class passed the full check, which is not made again while the row counts.
     */
    private const val VERSION = "1"

    /** What a file that counts says: the class's row, or null for a class that has none. */
    class Kept(val row: ClassRows.Row?)

    fun text(hash: String, size: Int, row: ClassRows.Row?): String {
        val shown = row?.let { mapOf("title" to it.title, "length_ms" to it.lengthMs, "songs" to it.songs, "source" to it.source, "newer" to it.newer) }
        val lines = listOf(VERSION, size.toString(), hash, CanonicalJson.write(shown)).joinToString("\n", postfix = "\n")
        return lines + seal(lines)
    }

    /** What [text] says of the class [id] whose file has this [hash] and [size]; null when it does not count. */
    fun read(text: String, id: String, hash: String, size: Int): Kept? {
        val lines = text.split("\n")
        if (lines.size != 5 || lines[0] != VERSION || lines[1] != size.toString() || lines[2] != hash) return null
        if (lines[4] != seal(text.dropLast(lines[4].length))) return null
        val shown = Json.tryParse(lines[3]).getOrElse { return null } ?: return Kept(null)
        return row(id, shown as? Map<*, *> ?: return null)?.let(::Kept)
    }

    private fun row(id: String, d: Map<*, *>): ClassRows.Row? {
        return ClassRows.Row(
            id,
            title = d["title"] as? String ?: return null,
            lengthMs = d["length_ms"] as? Double ?: return null,
            songs = (d["songs"] as? Double)?.toInt() ?: return null,
            source = d["source"] as? String,
            newer = d["newer"] as? Boolean ?: return null,
        )
    }

    private fun seal(lines: String) = CanonicalJson.hash(lines.toByteArray(Charsets.UTF_8))
}
