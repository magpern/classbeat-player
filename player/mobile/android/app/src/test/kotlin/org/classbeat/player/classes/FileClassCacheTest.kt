package org.classbeat.player.classes

import org.classbeat.player.backend.CanonicalJson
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
    private val mine = "a".repeat(64)
    private val other = "b".repeat(64)
    private val state get() = File(tmp.root, "cursor")

    private fun cache() = FileClassCache(tmp.root).also { it.bind(mine) }

    @Test
    fun `keeps a class and the cursor across instances`() {
        cache().apply {
            put(id(1), hash(d), text)
            commit(42, emptySet())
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
        assertThrows(IllegalStateException::class.java) { c.put(id(1), hash(doc("Bravo")), text) }
        assertThrows(IllegalArgumentException::class.java) { c.put("../x", hash(d), text) }
        assertTrue(c.held().isEmpty())
    }

    @Test
    fun `a changed or stray file is deleted, never read`() {
        val c = cache()
        c.put(id(1), hash(d), text)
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
        c.put(id(1), hash(d), text)
        c.commit(3, setOf(id(2)))
        c.clear()
        assertTrue(c.held().isEmpty())
        assertEquals(0L, c.cursor())
        assertTrue(c.skipped().isEmpty())
        c.remove(id(2))
    }

    @Test
    fun `the skipped ids and the cursor are one write that a new instance reads back`() {
        cache().commit(7, setOf(id(2), id(1)))
        val again = FileClassCache(tmp.root)
        assertEquals(7L, again.cursor())
        assertEquals(setOf(id(1), id(2)), again.skipped())
        again.commit(9, emptySet())
        assertEquals(emptySet<String>(), FileClassCache(tmp.root).skipped())
        assertEquals(9L, FileClassCache(tmp.root).cursor())
    }

    /** A file that is not exactly an account, a cursor and class ids is nobody's: nothing of it is used. */
    private fun wiped(text: String) {
        cache().apply {
            put(id(1), hash(d), this@FileClassCacheTest.text)
            commit(12, setOf(id(2)))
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
        cache().put(id(1), hash(d), text)
        assertTrue(state.delete())
        val c = FileClassCache(tmp.root)
        assertTrue(c.bind(mine))
        assertTrue(c.held().isEmpty())
    }

    @Test
    fun `the same account keeps everything, another one finds nothing`() {
        cache().apply {
            put(id(1), hash(d), text)
            commit(12, setOf(id(2)))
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
        assertThrows(IllegalStateException::class.java) { c.put(id(1), hash(d), text) }
        assertThrows(IllegalStateException::class.java) { c.commit(1, emptySet()) }
        assertThrows(IllegalArgumentException::class.java) { c.bind("coach@example.test") }
        assertEquals(0, tmp.root.listFiles()!!.size)
    }

    @Test
    fun `a state file that is there but cannot be read decides nothing`() {
        cache().put(id(1), hash(d), text)
        assertTrue(state.delete())
        // A folder in its place: there, and not readable as a file.
        assertTrue(state.mkdir())
        assertThrows(IOException::class.java) { FileClassCache(tmp.root).bind(mine) }
        assertTrue(File(tmp.root, "classes/${id(1)}.json").exists())
    }

    @Test
    fun `only class ids can be stored as skipped`() {
        assertThrows(IllegalArgumentException::class.java) { cache().commit(1, setOf("../x\n5")) }
    }
}
