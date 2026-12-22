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
 * the old file or none. A document is read back only when it is still canonical JSON whose hash is
 * the one it was stored under (its file holds the hash's bytes); anything else is deleted.
 *
 * Classes are kept only under a state file that names their account, and a wipe deletes the classes
 * before that file: stopped anywhere, what is left still names its old account or none, so the next
 * [bind] wipes it. [delete] deletes one file (a test stands in one that fails or stops the app).
 */
class FileClassCache(private val dir: File, private val delete: (File) -> Boolean = File::delete) : ClassCache {
    private val classes = File(dir, "classes")
    private val stateFile = File(dir, "cursor")

    private class Stored(val account: String, val cursor: Long, val skipped: Set<String>)

    /**
     * The state file: the account id, the cursor, then one skipped class id per line. One file, so one
     * rename commits all three. Null when there is none, or when it is not exactly this: the earlier
     * formats, with no account or with a key made from its email, too, so what they hold is never
     * adopted and the next [bind] wipes it. Throws when it is there and cannot be read: nothing is
     * decided about it then.
     */
    private fun stored(): Stored? {
        if (!stateFile.exists()) return null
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

    override fun held(): Map<String, String> {
        val files = classes.listFiles() ?: return emptyMap()
        val out = HashMap<String, String>()
        for (f in files) {
            val id = f.name.removeSuffix(SUFFIX)
            if (!f.name.endsWith(SUFFIX) || !Calls.isClassId(id)) {
                f.delete()
                continue
            }
            val text = read(f) ?: continue
            out[id] = hashOf(text)
        }
        return out
    }

    override fun document(id: String): String? {
        if (!Calls.isClassId(id)) return null
        return read(File(classes, id + SUFFIX))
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
        classes.walkBottomUp().forEach { delete(it) }
        // The account's name goes only after the last of its classes.
        if (classes.exists()) throw IOException("the classes were not cleared")
        delete(stateFile)
        if (stateFile.exists()) throw IOException("the classes were not cleared")
    }

    /** The file's text if it is still a canonical document; a file that is not is deleted. */
    private fun read(f: File): String? {
        val text = try {
            f.readText()
        } catch (e: IOException) {
            return null
        }
        val canonical = Json.tryParse(text).getOrNull()?.let { runCatching { CanonicalJson.write(it) }.getOrNull() }
        if (canonical != text) {
            f.delete()
            return null
        }
        return text
    }

    private fun write(f: File, text: String) {
        f.parentFile?.let { if (!it.isDirectory && !it.mkdirs()) throw IOException("no directory") }
        val tmp = File(f.parentFile, f.name + ".tmp")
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
