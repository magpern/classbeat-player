package org.classbeat.player.classes

import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.fake.Accounts
import org.classbeat.player.fake.FakeClasses.doc
import org.classbeat.player.fake.FakeClasses.hash
import org.classbeat.player.fake.FakeClasses.id
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

class FileClassCacheTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val d = doc("Alpha")
    private val text = CanonicalJson.write(d)
    private val mine = Accounts.A
    private val other = Accounts.B
    private val state get() = File(tmp.root, "cursor")

    private fun cache() = FileClassCache(tmp.root).also { it.bind(mine) }

    @Test
    fun `keeps a class and the cursor across instances`() {
        cache().apply {
            put(mine, id(1), hash(d), text)
            commit(mine, 42, emptySet())
        }
        val again = FileClassCache(tmp.root)
        assertEquals(mapOf(id(1) to hash(d)), again.held())
        assertEquals(text, again.document(id(1)))
        assertEquals(42L, again.cursor())
        assertFalse(File(tmp.root, "classes").listFiles()!!.any { it.name.endsWith(".tmp") })
    }

    @Test
    fun `refuses a text that is not the class`() {
        val c = cache()
        assertThrows(IllegalStateException::class.java) { c.put(mine, id(1), hash(doc("Bravo")), text) }
        assertThrows(IllegalArgumentException::class.java) { c.put(mine, "../x", hash(d), text) }
        assertTrue(c.held().isEmpty())
    }

    @Test
    fun `a changed or stray file is deleted, never read`() {
        val c = cache()
        c.put(mine, id(1), hash(d), text)
        val f = File(tmp.root, "classes/${id(1)}.json")
        f.writeText("{ \"class\": 1 }")
        File(tmp.root, "classes/stray.txt").writeText("x")
        assertNull(c.document(id(1)))
        assertFalse(f.exists())
        assertTrue(c.held().isEmpty())
        assertFalse(File(tmp.root, "classes/stray.txt").exists())
    }

    @Test
    fun `clear deletes every class and the cursor`() {
        val c = cache()
        c.put(mine, id(1), hash(d), text)
        c.commit(mine, 3, setOf(id(2)))
        c.clear()
        assertTrue(c.held().isEmpty())
        assertEquals(0L, c.cursor())
        assertTrue(c.skipped().isEmpty())
    }

    @Test
    fun `the skipped ids and the cursor are one write that a new instance reads back`() {
        cache().commit(mine, 7, setOf(id(2), id(1)))
        val again = FileClassCache(tmp.root)
        assertEquals(7L, again.cursor())
        assertEquals(setOf(id(1), id(2)), again.skipped())
        again.commit(mine, 9, emptySet())
        assertEquals(emptySet<String>(), FileClassCache(tmp.root).skipped())
        assertEquals(9L, FileClassCache(tmp.root).cursor())
    }

    /** A file that is not exactly an account, a cursor and class ids is nobody's: nothing of it is used. */
    private fun wiped(text: String) {
        cache().apply {
            put(mine, id(1), hash(d), this@FileClassCacheTest.text)
            commit(mine, 12, setOf(id(2)))
        }
        state.writeText(text)
        val c = FileClassCache(tmp.root)
        assertEquals(text, 0L, c.cursor())
        assertTrue(text, c.skipped().isEmpty())
        assertTrue(text, c.bind(mine))
        assertTrue(text, c.held().isEmpty())
        assertNull(text, c.document(id(1)))
        assertEquals(text, 0L, c.cursor())
        assertTrue(text, c.skipped().isEmpty())
    }

    @Test
    fun `a state file of the earlier format, with no account, is wiped`() {
        wiped("12")
        wiped("12\n${id(2)}")
    }

    @Test
    fun `a damaged state file is wiped, also when only an id line after a valid cursor is`() {
        wiped("")
        wiped("junk\n${id(2)}")
        wiped(mine)
        wiped("$mine\n-1")
        wiped("$mine\njunk\n${id(2)}")
        wiped("$mine\n12\n${id(2)}\n../x")
        wiped("$mine\n12\n${id(2).dropLast(1)}")
        wiped("$mine\n12\n")
    }

    @Test
    fun `a lost state file leaves classes of nobody, which are wiped`() {
        cache().put(mine, id(1), hash(d), text)
        assertTrue(state.delete())
        val c = FileClassCache(tmp.root)
        assertTrue(c.bind(mine))
        assertTrue(c.held().isEmpty())
    }

    @Test
    fun `the same account keeps everything, another one finds nothing`() {
        cache().apply {
            put(mine, id(1), hash(d), text)
            commit(mine, 12, setOf(id(2)))
        }
        val c = FileClassCache(tmp.root)
        assertFalse(c.bind(mine))
        assertEquals(text, c.document(id(1)))
        assertEquals(12L, c.cursor())
        assertEquals(setOf(id(2)), c.skipped())
        assertTrue(c.bind(other))
        assertTrue(c.held().isEmpty())
        assertEquals(0L, c.cursor())
        assertTrue(c.skipped().isEmpty())
        assertFalse(FileClassCache(tmp.root).bind(other))
    }

    @Test
    fun `nothing is kept before the cache has an account, and only a key names one`() {
        val c = FileClassCache(tmp.root)
        assertThrows(IllegalStateException::class.java) { c.put(mine, id(1), hash(d), text) }
        assertThrows(IllegalStateException::class.java) { c.commit(mine, 1, emptySet()) }
        for (key in listOf("coach@example.test", "a".repeat(64), "", Accounts.A.uppercase(), Accounts.A + "\n")) assertThrows(IllegalArgumentException::class.java) { c.bind(key) }
        assertEquals(0, tmp.root.listFiles()!!.size)
    }

    @Test
    fun `a state file that is there but cannot be read decides nothing`() {
        cache().put(mine, id(1), hash(d), text)
        assertTrue(state.delete())
        // A folder in its place: there, and not readable as a file.
        assertTrue(state.mkdir())
        assertThrows(IOException::class.java) { FileClassCache(tmp.root).bind(mine) }
        assertTrue(File(tmp.root, "classes/${id(1)}.json").exists())
    }

    @Test
    fun `only class ids can be stored as skipped`() {
        assertThrows(IllegalArgumentException::class.java) { cache().commit(mine, 1, setOf("../x\n5")) }
    }

    @Test
    fun `every write for another account than the cache's is refused and changes nothing`() {
        val c = cache()
        c.put(mine, id(1), hash(d), text)
        c.commit(mine, 12, setOf(id(2)))
        val before = tmp.root.walkTopDown().filter(File::isFile).associate { it.name to it.readText() }
        val refused = ClassCache.NotThisAccount::class.java
        assertThrows(refused) { c.put(other, id(3), hash(d), text) }
        assertThrows(refused) { c.remove(other, id(1)) }
        assertThrows(refused) { c.commit(other, 20, emptySet()) }
        assertEquals(before, tmp.root.walkTopDown().filter(File::isFile).associate { it.name to it.readText() })
        // After a wipe it is nobody's, and nobody's writes are kept.
        c.clear()
        assertThrows(refused) { c.put(mine, id(1), hash(d), text) }
        assertThrows(refused) { c.remove(mine, id(1)) }
        assertThrows(refused) { c.commit(mine, 1, emptySet()) }
        assertFalse(assertThrows(refused) { c.commit(mine, 1, emptySet()) }.toString().contains(mine))
    }

    @Test
    fun `a state file bound to a key made from an email is wiped`() {
        wiped("${"7b".repeat(32)}\n12\n${id(2)}")
        wiped("coach@example.test\n12")
    }
}
