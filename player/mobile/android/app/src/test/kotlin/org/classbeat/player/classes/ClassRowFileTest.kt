package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.fake.Accounts
import org.classbeat.player.fake.FakeBackend
import org.classbeat.player.fake.FakeClasses.change
import org.classbeat.player.fake.FakeClasses.classAnswer
import org.classbeat.player.fake.FakeClasses.doc
import org.classbeat.player.fake.FakeClasses.hash
import org.classbeat.player.fake.FakeClasses.id
import org.classbeat.player.fake.FakeClasses.page
import org.classbeat.player.fake.FakePorts
import org.classbeat.player.fake.FakeStore
import org.classbeat.player.fake.HeldWork
import org.classbeat.player.fake.Secrets
import org.classbeat.player.fake.TestDisk
import org.classbeat.player.pairing.PairingRecord
import org.classbeat.player.pairing.PairingService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * The rows kept beside the classes (issue #1215), as iOS's ClassRowFileTests: a list from them is the list the
 * classes themselves give, and one that is missing, old or damaged neither hides a class nor shows a wrong one.
 */
class ClassRowFileTest {
    private class Stopped : RuntimeException()

    @get:Rule
    val tmp = TemporaryFolder()

    private val alpha = doc("Alpha")
    private val bravo = doc("Bravo")

    /** What the disk does at the flush of the file with this name. */
    private var fault: Pair<String, () -> Unit>? = null
    private val disk = object : TestDisk() {
        override fun bytes(file: File, out: FileOutputStream) {
            fault?.let { (name, act) -> if (file.name == name) act() }
            super.bytes(file, out)
        }
    }
    private val cache by lazy { FileClassCache(tmp.root, disk).also { it.bind(Accounts.A) } }
    private val backend = FakeBackend()
    private val store = FakeStore(text = PairingRecord(FakeBackend.ORIGIN, Secrets.token(), null, Accounts.A).text())
    private val pairing = PairingService(FakeBackend.ORIGIN, false, "1.0.0", backend, store, FakePorts()).also { it.load() }
    private val work = HeldWork()
    private val sync by lazy { ClassSync(backend, work.watch(cache), work, pairing::credential, pairing::refused, pairing::checked) }
    private val intents by lazy { InstructorIntents(pairing, work.watch(cache), work, sync) }

    private fun hold(n: Int, doc: Any?) = cache.put(Accounts.A, id(n), hash(doc), CanonicalJson.write(doc))

    private fun classFile(n: Int) = File(tmp.root, "classes/${id(n)}.json")

    private fun rowFile(n: Int) = File(tmp.root, "classes/${id(n)}.row")

    private fun names() = File(tmp.root, "classes").list().orEmpty().toSet()

    private fun list(): Map<String, Any?> {
        var out: Map<String, Any?>? = null
        intents.listClasses { out = it }
        return out!!
    }

    private fun titles(list: Map<String, Any?> = list()) = (list["classes"] as List<*>).map { (it as Map<*, *>)["title"] }

    /** A row file that counts for the class file as it is, with another title: whoever shows it read no class. */
    private fun plant(n: Int, title: String) {
        val bytes = classFile(n).readBytes()
        rowFile(n).writeText(ClassRowFile.text(CanonicalJson.hash(bytes), bytes.size, ClassRows.Row(id(n), title, 1.0, 1, "none")))
    }

    /** A row file of an earlier app would be read by this rule, so what it holds is pinned: a change raises the version. */
    @Test
    fun `a row file is its version, the class file's size and hash, the row and a hash of them`() {
        hold(1, alpha)
        val bytes = classFile(1).readBytes()
        val lines = "1\n${bytes.size}\n${hash(alpha)}\n" +
            "{\"length_ms\":2700000,\"newer\":false,\"songs\":2,\"source\":\"none\",\"title\":\"Alpha\"}\n"
        assertEquals(lines + CanonicalJson.hash(lines.toByteArray()), rowFile(1).readText())
    }

    @Test
    fun `a list from the kept rows is the one the classes give`() {
        val docs = listOf(
            alpha, doc("Été\n\"\\ \uD83D\uDEB4", lengthMs = 1234.5, songs = 0), doc("Zulu", source = "tomorrow's source"),
            mapOf("format_version" to "2.0", "class" to mapOf("title" to "New", "length_ms" to 60_000.0)), mapOf("n" to 1.0),
        )
        docs.forEachIndexed { i, d -> hold(i + 1, d) }
        val kept = list()
        assertEquals(4, titles(kept).size)
        assertEquals(true, kept["incomplete"])
        val before = names()
        for (n in 1..docs.size) assertTrue(rowFile(n).delete())
        assertEquals(kept, list())
        assertEquals("they are written again", before, names())
        assertEquals(kept, list())
        assertEquals((1..docs.size).associate { id(it) to hash(docs[it - 1]) }, cache.held())
    }

    @Test
    fun `a class whose row counts is not parsed for a list, and is read in full to be opened`() {
        hold(1, alpha)
        plant(1, "Planted")
        assertEquals(listOf("Planted"), titles())
        assertEquals(CanonicalJson.write(alpha), cache.whole(id(1))?.text)
        // Nor does a row that counts for damaged bytes open them.
        classFile(1).writeText("{\"class\": 1}")
        plant(1, "Planted")
        assertNull(cache.whole(id(1)))
        var one: Map<String, Any?>? = null
        intents.getClass(id(1)) { one = it }
        assertEquals(mapOf("error" to "not_found"), one)
    }

    @Test
    fun `a row file damaged at any byte, cut short anywhere, of another version or class is as good as none`() {
        hold(1, alpha)
        hold(2, bravo)
        val good = rowFile(1).readBytes()
        val bad = good.indices.flatMap { i -> listOf(good.copyOf().also { it[i] = (it[i].toInt() xor 1).toByte() }, good.copyOf(i)) } +
            listOf(good + 10, rowFile(2).readBytes(), "2".toByteArray() + good.drop(1), ByteArray(300) { -1 })
        for (bytes in bad) {
            rowFile(1).writeBytes(bytes)
            assertEquals(listOf("Alpha", "Bravo"), titles())
            assertEquals("written again", String(good), rowFile(1).readText())
        }
        // Sealed as this version seals, but from a later one, or with a row that is not one.
        for ((from, to) in listOf("1\n" to "2\n", "\"title\":\"Alpha\"" to "\"title\":1", "\"songs\":2," to "", "{" to "[{")) {
            val lines = String(good).substringBeforeLast("\n") + "\n"
            val other = lines.replaceFirst(from, to)
            assertNotEquals(lines, other)
            rowFile(1).writeText(other + CanonicalJson.hash(other.toByteArray()))
            assertEquals(from, listOf("Alpha", "Bravo"), titles())
            assertEquals(from, String(good), rowFile(1).readText())
        }
    }

    @Test
    fun `a class file that changed or was damaged is noticed whatever its row file says`() {
        hold(1, alpha)
        hold(2, bravo)
        // Another class of the same size, as an app version from before the row files would leave it.
        classFile(1).writeText(CanonicalJson.write(doc("Alphb")))
        assertEquals(listOf("Alphb", "Bravo"), titles())
        assertEquals(hash(doc("Alphb")), cache.held()[id(1)])
        val good = classFile(1).readBytes()
        for (i in good.indices) {
            classFile(1).writeBytes(good.copyOf().also { it[i] = 1 })
            val list = list()
            assertEquals("$i", listOf("Bravo"), titles(list))
            assertEquals("$i", true, list["incomplete"])
            assertNull("$i", cache.held().getValue(id(1)))
        }
        classFile(1).writeBytes(good)
        assertEquals(listOf("Alphb", "Bravo"), titles())
    }

    @Test
    fun `a removal, a wipe and another account take the row files, and one with no class goes`() {
        for (n in 1..3) hold(n, alpha)
        cache.remove(Accounts.A, id(3))
        assertEquals(setOf(1, 2).flatMap { listOf("${id(it)}.json", "${id(it)}.row") }.toSet(), names())
        assertTrue(classFile(2).delete())
        File(tmp.root, "classes/${id(1)}.row.tmp").writeText("half")
        assertEquals(setOf(id(1)), cache.held().keys)
        assertEquals(setOf("${id(1)}.json", "${id(1)}.row"), names())
        assertTrue(cache.bind(Accounts.B))
        assertEquals(emptySet<String>(), names())
        cache.bind(Accounts.A)
        hold(1, alpha)
        cache.clear()
        assertEquals(emptyList<File>(), tmp.root.walkTopDown().filter(File::isFile).toList())
    }

    @Test
    fun `a row file that cannot be written or read is no failure`() {
        // Something else in its place: a folder that is not empty.
        assertTrue(File(rowFile(1), "x").mkdirs())
        hold(1, alpha)
        repeat(2) { assertEquals(listOf("Alpha"), titles()) }
        assertEquals(mapOf(id(1) to hash(alpha)), cache.held())
    }

    private fun synced(): Pair<String, List<String>> {
        backend.route = { r: BackendRequest ->
            when {
                "after=0" in r.path -> page(4, false, change(id(1), 2, alpha), change(id(2), 4, bravo))
                "after=" in r.path -> page(4, false)
                r.path.endsWith(id(1)) -> classAnswer(id(1), alpha)
                else -> classAnswer(id(2), bravo)
            }
        }
        backend.sent.clear()
        var out: Map<String, Any?>? = null
        intents.syncNow { out = it }
        backend.flush()
        return out!!["status"] as String to backend.sent.map { it.path }.filter { "/classes/" in it }.map { it.takeLast(36) }
    }

    @Test
    fun `the app stopped or the disk full at a row file loses no class and shows no other`() {
        // The class has its name by then, and its row file is that of the class before it.
        hold(2, doc("Older"))
        fault = "${id(2)}.row.tmp" to { throw Stopped() }
        assertThrows(Stopped::class.java) { hold(2, bravo) }
        assertFalse(File(tmp.root, "classes/${id(2)}.row.tmp").exists())
        fault = null
        assertEquals(listOf("Bravo"), titles())
        fault = "${id(1)}.row.tmp" to { throw IOException("full") }
        assertEquals("synced" to listOf(id(1)), synced())
        assertFalse(rowFile(1).exists())
        assertEquals(listOf("Alpha", "Bravo"), titles())
        fault = null
        assertEquals(listOf("Alpha", "Bravo"), titles())
        assertTrue(rowFile(1).exists())
        assertEquals("synced" to emptyList<String>(), synced())
    }
}
