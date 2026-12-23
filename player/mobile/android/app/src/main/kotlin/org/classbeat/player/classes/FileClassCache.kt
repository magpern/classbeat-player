package org.classbeat.player.classes

import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.Calls
import org.classbeat.player.backend.Json
import org.classbeat.player.pairing.PairingProtocol
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * [ClassCache] in files under [dir]: one canonical JSON document per class, named by its id, and one
 * state file with the account they belong to, the cursor and the ids of classes that could not be
 * loaded. The app passes its no-backup files directory, which the web view cannot reach and backups
 * leave out. Each file is written whole to a temporary name and renamed, so a write cut short leaves
 * the old file or none. A document is read back only when it is still canonical JSON, byte for byte. A
 * class file that is not is damaged: it is never served, and stays as the mark that the class is to be
 * fetched again, until that class is stored anew or removed (issue #1184).
 *
 * Beside each class lies a small file with its row in the list ([ClassRowFile], issue #1215). A list hashes each
 * class file, and parses only one whose row file does not say that it was made of those very bytes; then the row
 * file is written again. It is a help and never the word on a class: a class is opened from its own file, read in
 * full, and nothing goes wrong when a row file is missing, old, damaged or could not be written.
 *
 * Classes are kept only under a state file that names their account, and a wipe deletes that file first:
 * stopped anywhere after it, what is left is nobody's, with no cursor to go on from, so the next [bind],
 * of the same account too, wipes the rest and the next sync starts from the beginning. When that file
 * cannot go, nothing else does.
 *
 * What is written is flushed to the disk in the order that this rests on (issue #1215), so a system crash or
 * a power loss does not turn it round: a file before it takes its name, the names of the classes before the
 * state that counts them, that state's own name before a marked file is touched, and a wiped state's end
 * before the first class goes. [disk] flushes and [delete] deletes one file (a test stands in ones that fail,
 * stop the app or keep the order).
 */
class FileClassCache(private val dir: File, private val disk: Disk, private val delete: (File) -> Boolean = File::delete) : ClassCache {
    private val classes = File(dir, "classes")
    private val stateFile = File(dir, "cursor")

    /** A wipe was asked for in this run and has not finished: until it has, nothing here is anyone's. */
    private var wiping = false

    private class Stored(val account: String, val cursor: Long, val skipped: Set<String>)

    /**
     * The state file: the account id, the cursor, then one skipped class id per line. One file, so one
     * rename commits all three. Null when there is none, or when it is not exactly this: the earlier
     * formats, with no account or with a key made from its email, too, so what they hold is never
     * adopted and the next [bind] wipes it. Null too while a wipe has not finished. Throws when it is there and cannot be read: nothing is
     * decided about it then.
     */
    private fun stored(): Stored? {
        if (wiping || !stateFile.exists()) return null
        val lines = stateFile.readText().split("\n")
        val cursor = lines.getOrNull(1)?.toLongOrNull()?.takeIf { it >= 0 } ?: return null
        val ids = lines.drop(2)
        if (!PairingProtocol.isAccountId(lines[0]) || !ids.all(Calls::isClassId)) return null
        return Stored(lines[0], cursor, ids.toSet())
    }

    /**
     * Each class file was flushed before it took its name; the names, and what was removed or wiped, are
     * flushed here, before the state goes on the disk and says that they are there.
     */
    private fun save(s: Stored) {
        if (classes.exists()) disk.names(classes)
        if (dir.exists()) disk.names(dir)
        write(stateFile, (listOf(s.account, s.cursor.toString()) + s.skipped.sorted()).joinToString("\n"))
        disk.names(dir)
    }

    /** The state, only when it is [account]'s: every write asks this first. */
    private fun mine(account: String): Stored = stored()?.takeIf { it.account == account } ?: throw ClassCache.NotThisAccount()

    override fun bind(account: String): Boolean {
        require(PairingProtocol.isAccountId(account)) { "not an account id" }
        if (stored()?.account == account) return false
        clear()
        save(Stored(account, 0, emptySet()))
        return true
    }

    override fun cursor(): Long = stored()?.cursor ?: 0

    override fun skipped(): Set<String> = stored()?.skipped ?: emptySet()

    override fun eachSaved(visit: (String, ClassCache.Saved) -> Unit) {
        val files = files()
        val ids = files.mapNotNull { idOf(it) }.toSet()
        for (f in files) {
            val id = idOf(f)
            // What is neither a class nor the row of one that is here goes.
            if (id != null) visit(id, saved(id, f)) else if (idOf(f, ROW) !in ids) f.delete()
        }
    }

    override fun ids(): Set<String> = files().mapNotNull { idOf(it) }.toSet()

    /** With no folder nothing was stored yet. One that is there and cannot be listed is not empty. */
    private fun files(): Array<File> = classes.listFiles() ?: if (classes.exists()) throw IOException("the classes cannot be listed") else emptyArray()

    /** The class a file is of, or whose row it is; null for any other file. */
    private fun idOf(f: File, end: String = SUFFIX): String? = f.name.removeSuffix(end).takeIf { f.name.endsWith(end) && Calls.isClassId(it) }

    private fun rowFile(id: String) = File(classes, id + ROW)

    private fun saved(id: String, f: File): ClassCache.Saved {
        val bytes = read(f) ?: return ClassCache.Saved.Unread
        val hash = CanonicalJson.hash(bytes)
        val kept = read(rowFile(id))?.let { ClassRowFile.read(String(it, Charsets.UTF_8), id, hash, bytes.size) }
        if (kept != null) return ClassCache.Saved.Whole(hash, kept.row)
        val whole = canonical(bytes) ?: return ClassCache.Saved.Damaged
        return ClassCache.Saved.Whole(hash, keepRow(id, hash, bytes.size, whole))
    }

    /** Writes the row file of a class and gives the row. One that cannot be written is no failure: the class is read in full again. */
    private fun keepRow(id: String, hash: String, size: Int, whole: ClassCache.Document): ClassRows.Row? {
        val row = ClassRows.row(id, whole.document)
        try {
            write(rowFile(id), ClassRowFile.text(hash, size, row))
        } catch (e: IOException) {
            // What was there before says of itself that it is of other bytes.
        }
        return row
    }

    override fun held(going: () -> Unit): Map<String, String?> {
        val out = HashMap<String, String?>()
        eachSaved { id, saved ->
            going()
            when (saved) {
                is ClassCache.Saved.Whole -> out[id] = saved.hash
                ClassCache.Saved.Damaged -> out[id] = null
                ClassCache.Saved.Unread -> Unit
            }
        }
        return out
    }

    override fun whole(id: String): ClassCache.Document? {
        if (!Calls.isClassId(id)) return null
        return read(File(classes, id + SUFFIX))?.let(::canonical)
    }

    override fun put(account: String, id: String, hash: String, text: String) {
        require(Calls.isClassId(id)) { "not a class id" }
        val bytes = text.toByteArray(Charsets.UTF_8)
        check(CanonicalJson.hash(bytes) == hash) { "the text is not the class" }
        mine(account)
        write(File(classes, id + SUFFIX), text)
        canonical(bytes)?.let { keepRow(id, hash, bytes.size, it) }
    }

    override fun remove(account: String, id: String) {
        mine(account)
        // The row first: none is left without its class.
        for (f in listOf(rowFile(id), File(classes, id + SUFFIX))) if (f.exists() && !f.delete()) throw IOException("a class was not removed")
    }

    override fun commit(account: String, cursor: Long, skipped: Set<String>) {
        require(cursor >= 0) { "cursor out of range" }
        require(skipped.all(Calls::isClassId)) { "not a class id" }
        save(Stored(mine(account).account, cursor, skipped))
    }

    override fun clear() {
        wiping = true
        // First what makes the classes someone's, or nothing at all: a class gone while its account and
        // cursor stay would be missing for good.
        if (stateFile.exists()) delete(stateFile)
        if (stateFile.exists()) throw IOException("the classes were not cleared")
        if (dir.exists()) disk.names(dir)
        // A state write cut short names an account too. The folder holds other files of the app: only ours go.
        val rest = listOf(temporary(stateFile)) + classes.walkBottomUp()
        rest.filter(File::exists).forEach { delete(it) }
        if (rest.any(File::exists)) throw IOException("the classes were not cleared")
        wiping = false
    }

    /** The file's bytes, or null when there is none or it cannot be read: nothing is decided about it then. */
    private fun read(f: File): ByteArray? = try {
        f.readBytes()
    } catch (e: IOException) {
        null
    }

    /** The stored class when [bytes] are still exactly a canonical document; null when they are damaged. */
    private fun canonical(bytes: ByteArray): ClassCache.Document? {
        val text = String(bytes, Charsets.UTF_8)
        // Bytes that are not UTF-8 read as other characters, so the bytes are compared too.
        if (!text.toByteArray(Charsets.UTF_8).contentEquals(bytes)) return null
        val document = Json.tryParse(text).getOrNull() ?: return null
        val written = runCatching { CanonicalJson.write(document) }.getOrNull()
        return if (written == text) ClassCache.Document(text, document) else null
    }

    /** Where a file is written before it takes its name. */
    private fun temporary(f: File) = File(f.parentFile, f.name + ".tmp")

    /**
     * Writes beside [f] and flushes that before it takes the name: what stands under a file's own name is on
     * the disk, and a failure leaves what was there before. A temporary file left when the app stops here is
     * never read: one of a class or a row is deleted by the next [eachSaved], the state's is written over by the next
     * [save], and a wipe takes both.
     */
    private fun write(f: File, text: String) {
        f.parentFile?.let { if (!it.isDirectory && !it.mkdirs()) throw IOException("no directory") }
        val tmp = temporary(f)
        var done = false
        try {
            FileOutputStream(tmp).use {
                it.write(text.toByteArray(Charsets.UTF_8))
                disk.bytes(tmp, it)
            }
            if (!tmp.renameTo(f)) throw IOException("not written")
            done = true
        } finally {
            if (!done) tmp.delete()
        }
    }

    private companion object {
        const val SUFFIX = ".json"
        const val ROW = ".row"
    }
}
