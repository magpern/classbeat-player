package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.fake.Accounts
import org.classbeat.player.fake.FakeBackend
import org.classbeat.player.fake.FakeBackend.Companion.ORIGIN
import org.classbeat.player.fake.FakeClasses.change
import org.classbeat.player.fake.FakeClasses.classAnswer
import org.classbeat.player.fake.FakeClasses.doc
import org.classbeat.player.fake.FakeClasses.hash
import org.classbeat.player.fake.FakeClasses.id
import org.classbeat.player.fake.FakeClasses.page
import org.classbeat.player.fake.HeldWork
import org.classbeat.player.fake.Secrets
import org.classbeat.player.fake.TestDisk
import org.classbeat.player.pairing.PairingRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
 * The order in which the class cache's files reach the disk (issue #1215), as iOS's ClassFlushTests. A power
 * loss keeps what was flushed and may keep or lose the rest, so each step here must be flushed before the
 * next one is made.
 */
class ClassFlushTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val mine = Accounts.A
    private val d = doc("Alpha")
    private val bravo = doc("Bravo")

    /** Every flush and deletion in order: "+" is flushed, "-" is deleted. */
    private val steps = mutableListOf<String>()
    private var failing: String? = null

    /** For each file flushed, whether its own name was taken by then. */
    private val early = mutableListOf<Boolean>()

    private fun name(f: File) = if (f == tmp.root) "the folder" else f.relativeTo(tmp.root).path

    private fun flushed(f: File) {
        if (name(f) == failing) throw IOException("full")
        steps += "+" + name(f)
    }

    private val disk = object : TestDisk() {
        override fun bytes(file: File, out: FileOutputStream) {
            flushed(file)
            early += File(file.path.removeSuffix(".tmp")).exists()
            super.bytes(file, out)
        }

        override fun names(folder: File) {
            flushed(folder)
            super.names(folder)
        }
    }

    private fun cache() = FileClassCache(tmp.root, disk) {
        steps += "-" + name(it)
        it.delete()
    }

    private fun ClassCache.keep(n: Int, doc: Map<String, Any?>) = put(mine, id(n), hash(doc), CanonicalJson.write(doc))

    private fun file(n: Int, end: String = ".json") = File(tmp.root, "classes/${id(n)}$end")

    private fun files() = tmp.root.walkTopDown().filter(File::isFile).associate { name(it) to it.readText() }

    @Test
    fun `classes and their names are on the disk before the state that counts them, and its name after it`() {
        val c = cache()
        c.bind(mine)
        steps.clear()
        c.keep(1, d)
        c.keep(2, d)
        c.remove(mine, id(2))
        c.commit(mine, 7, emptySet())
        assertEquals((1..2).flatMap { listOf("+classes/${id(it)}.json.tmp", "+classes/${id(it)}.row.tmp") } + listOf("+classes", "+the folder", "+cursor.tmp", "+the folder"), steps)
        // The first state written, the two classes with their rows, and the state written over the first.
        assertEquals(listOf(false, false, false, false, false, true), early)
        assertEquals(setOf("cursor", "classes/${id(1)}.json", "classes/${id(1)}.row"), files().keys)
    }

    @Test
    fun `a state is not written when the names of the classes did not reach the disk`() {
        val c = cache()
        c.bind(mine)
        c.keep(1, d)
        for (part in listOf("classes", "the folder")) {
            failing = part
            assertThrows(IOException::class.java) { c.commit(mine, 7, emptySet()) }
            assertEquals(part, 0L, c.cursor())
        }
        failing = null
        c.commit(mine, 7, emptySet())
        assertEquals(7L, c.cursor())
    }

    @Test
    fun `a file whose flush fails takes no name, what was there stays, and nothing half-done is left`() {
        val c = cache()
        c.bind(mine)
        c.keep(1, d)
        c.commit(mine, 7, emptySet())
        val before = files()
        for (n in 1..2) {
            failing = "classes/${id(n)}.json.tmp"
            assertThrows(IOException::class.java) { c.keep(n, bravo) }
            assertEquals(before, files())
        }
        failing = "cursor.tmp"
        assertThrows(IOException::class.java) { c.commit(mine, 8, setOf(id(3))) }
        assertEquals(before, files())
    }

    @Test
    fun `a temporary file left when the app stopped is never read, and goes`() {
        val c = cache()
        c.bind(mine)
        c.keep(1, d)
        c.commit(mine, 7, emptySet())
        val clean = files()
        val state = File(tmp.root, "cursor.tmp")
        fun plant() {
            file(2, ".json.tmp").writeText(CanonicalJson.write(d))
            state.writeText("${Accounts.B}\n9")
        }
        plant()
        assertEquals(mapOf(id(1) to hash(d)), c.held())
        assertNull(c.whole(id(2)))
        assertFalse(file(2, ".json.tmp").exists())
        assertEquals(7L, cache().cursor())
        assertFalse(c.bind(mine))
        c.commit(mine, 7, emptySet())
        assertEquals(clean, files())
        plant()
        c.clear()
        assertEquals(emptyMap<String, String>(), files())
        state.writeText("${Accounts.B}\n9")
        assertTrue("a state that never got its name is nobody's", c.bind(Accounts.B))
    }

    /** Else a power loss could bring back the state of classes that are gone. */
    @Test
    fun `a wiped state is off the disk before a class goes, and the wipe before the next account's state`() {
        val c = cache()
        c.bind(mine)
        c.keep(1, d)
        c.commit(mine, 7, emptySet())
        failing = "the folder"
        assertThrows(IOException::class.java) { c.clear() }
        assertTrue(file(1).exists())
        assertThrows(IOException::class.java) { c.bind(mine) }
        failing = null
        c.bind(mine)
        c.keep(1, d)
        steps.clear()
        c.bind(Accounts.B)
        val gone = setOf("-classes/${id(1)}.json", "-classes/${id(1)}.row")
        assertEquals(listOf("-cursor", "+the folder", "-classes", "+the folder", "+cursor.tmp", "+the folder"), steps - gone)
        assertEquals("both between the state and their folder", gone, steps.subList(2, 4).toSet())
    }

    /** A paired phone whose backend has two classes, over the real cache. */
    private val work = HeldWork()
    private val backend = FakeBackend()
    private val phone by lazy {
        val record = PairingRecord(ORIGIN, Secrets.token(), null, mine)
        backend.route = { r: BackendRequest ->
            when {
                "after=0" in r.path -> page(4, false, change(id(1), 2, d), change(id(2), 4, bravo))
                "after=" in r.path -> page(4, false)
                r.path.endsWith(id(1)) -> classAnswer(id(1), d)
                else -> classAnswer(id(2), bravo)
            }
        }
        val c = cache()
        c to ClassSync(backend, work.watch(c), work, { record }, {}, { _, _ -> })
    }

    /** Syncs with the flush of [bad] failing, or none: the outcome, and which classes were fetched. */
    private fun sync(bad: String?): Pair<ClassSync.Outcome, List<String>> {
        failing = bad
        backend.sent.clear()
        var out: ClassSync.Outcome? = null
        phone.second.run { out = it }
        backend.flush()
        return out!! to backend.sent.map { it.path }.filter { "/classes/" in it }.map { it.takeLast(36) }
    }

    @Test
    fun `a class whose flush failed is fetched and written again before the cursor moves`() {
        repeat(2) {
            assertEquals(ClassSync.Outcome.STORAGE, sync("classes/${id(2)}.json.tmp").first)
            assertEquals(0L, phone.first.cursor())
            assertEquals("the other is not counted", mapOf(id(1) to hash(d)), phone.first.held())
        }
        assertEquals(ClassSync.Outcome.UP_TO_DATE to listOf(id(2)), sync(null))
        assertEquals(4L, phone.first.cursor())
        assertEquals(mapOf(id(1) to hash(d), id(2) to hash(bravo)), phone.first.held())
    }

    /** The damaged file stays as the mark until the class that takes its place is on the disk. */
    @Test
    fun `a damaged class whose flush failed is fetched and written again`() {
        assertEquals(ClassSync.Outcome.UP_TO_DATE, sync(null).first)
        file(1).writeBytes(ByteArray(2))
        repeat(2) {
            assertEquals(ClassSync.Outcome.STORAGE to listOf(id(1)), sync("classes/${id(1)}.json.tmp"))
            assertEquals(mapOf(id(1) to null, id(2) to hash(bravo)), phone.first.held())
        }
        assertEquals(ClassSync.Outcome.UP_TO_DATE to listOf(id(1)), sync(null))
        assertEquals(mapOf(id(1) to hash(d), id(2) to hash(bravo)), phone.first.held())
    }

    /** The classes are on the disk by then and only their names are not, which the next state's flush covers. */
    @Test
    fun `names that did not reach the disk are flushed again before the cursor moves`() {
        assertEquals(ClassSync.Outcome.STORAGE, sync("classes").first)
        assertEquals(0L, phone.first.cursor())
        assertEquals(ClassSync.Outcome.UP_TO_DATE to emptyList<String>(), sync(null))
        assertEquals(4L, phone.first.cursor())
    }
}
