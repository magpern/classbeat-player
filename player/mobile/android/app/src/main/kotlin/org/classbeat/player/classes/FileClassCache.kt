package org.classbeat.player.classes

import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.Calls
import org.classbeat.player.backend.Json
import org.classbeat.player.pairing.PairingProtocol
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest

/**
 * [ClassCache] in files under [dir]: one canonical JSON document per class, named by its id, and one
 * state file with the account they belong to, the cursor and the ids of classes that could not be
 * loaded. The app passes its no-backup files directory, which the web view cannot reach and backups
 * leave out. Each file is written whole to a temporary name and renamed, so a write cut short leaves
 * the old file or none. A document is read back only when it is still canonical JSON, byte for byte. A
 * class file that is not is damaged: it is never served, and stays as the mark that the class is to be
 * fetched again, until that class is stored anew or removed (issue #1184).
 *
 * Classes are kept only under a state file that names their account, and a wipe deletes that file first:
 * stopped anywhere after it, what is left is nobody's, with no cursor to go on from, so the next [bind],
 * of the same account too, wipes the rest and the next sync starts from the beginning. When that file
 * cannot go, nothing else does. [delete] deletes one file (a test stands in one that fails or stops the
 * app).
 */
class FileClassCache(private val dir: File, private val delete: (File) -> Boolean = File::delete) : ClassCache {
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

    private fun save(s: Stored) = write(stateFile, (listOf(s.account, s.cursor.toString()) + s.skipped.sorted()).joinToString("\n"))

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
        for (f in files()) {
            val id = idOf(f)
            if (id == null) f.delete() else visit(id, saved(f))
        }
    }

    override fun ids(): Set<String> = files().mapNotNull(::idOf).toSet()

    /** With no folder nothing was stored yet. One that is there and cannot be listed is not empty. */
    private fun files(): Array<File> = classes.listFiles() ?: if (classes.exists()) throw IOException("the classes cannot be listed") else emptyArray()

    /** The class a file is of; null for a file that is no class's. */
    private fun idOf(f: File): String? = f.name.removeSuffix(SUFFIX).takeIf { f.name.endsWith(SUFFIX) && Calls.isClassId(it) }

    private fun saved(f: File): ClassCache.Saved {
        val bytes = read(f) ?: return ClassCache.Saved.Unread
        return canonical(bytes)?.let { ClassCache.Saved.Whole(it) } ?: ClassCache.Saved.Damaged
    }

    override fun held(): Map<String, String?> {
        val out = HashMap<String, String?>()
        eachSaved { id, saved ->
            when (saved) {
                is ClassCache.Saved.Whole -> out[id] = hashOf(saved.text)
                ClassCache.Saved.Damaged -> out[id] = null
                ClassCache.Saved.Unread -> Unit
            }
        }
        return out
    }

    override fun document(id: String): String? {
        if (!Calls.isClassId(id)) return null
        return read(File(classes, id + SUFFIX))?.let(::canonical)
    }

    override fun put(account: String, id: String, hash: String, text: String) {
        require(Calls.isClassId(id)) { "not a class id" }
        check(hashOf(text) == hash) { "the text is not the class" }
        mine(account)
        write(File(classes, id + SUFFIX), text)
    }

    override fun remove(account: String, id: String) {
        mine(account)
        val f = File(classes, id + SUFFIX)
        if (f.exists() && !f.delete()) throw IOException("a class was not removed")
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

    /** The stored text when [bytes] are still exactly a canonical document; null when they are damaged. */
    private fun canonical(bytes: ByteArray): String? {
        val text = String(bytes, Charsets.UTF_8)
        // Bytes that are not UTF-8 read as other characters, so the bytes are compared too.
        if (!text.toByteArray(Charsets.UTF_8).contentEquals(bytes)) return null
        val written = Json.tryParse(text).getOrNull()?.let { runCatching { CanonicalJson.write(it) }.getOrNull() }
        return text.takeIf { written == it }
    }

    /** Where a file is written before it takes its name. */
    private fun temporary(f: File) = File(f.parentFile, f.name + ".tmp")

    private fun write(f: File, text: String) {
        f.parentFile?.let { if (!it.isDirectory && !it.mkdirs()) throw IOException("no directory") }
        val tmp = temporary(f)
        FileOutputStream(tmp).use {
            it.write(text.toByteArray(Charsets.UTF_8))
            it.fd.sync()
        }
        if (!tmp.renameTo(f)) {
            tmp.delete()
            throw IOException("not written")
        }
    }

    private companion object {
        const val SUFFIX = ".json"

        /** The content hash of canonical text: sha256 over its UTF-8 bytes, as [CanonicalJson.contentHash]. */
        fun hashOf(text: String): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
            return "sha256:" + digest.joinToString("") { "%02x".format(it.toInt() and 0xff) }
        }
    }
}
