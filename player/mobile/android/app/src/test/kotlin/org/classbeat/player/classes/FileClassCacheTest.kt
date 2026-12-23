package org.classbeat.player.classes

import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.fake.Accounts
import org.classbeat.player.fake.FakeClasses.doc
import org.classbeat.player.fake.FakeClasses.hash
import org.classbeat.player.fake.FakeClasses.id
import org.classbeat.player.fake.TestDisk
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

    private fun cache() = FileClassCache(tmp.root, TestDisk()).also { it.bind(mine) }

    @Test
    fun `keeps a class and the cursor across instances`() {
        cache().apply {
            put(mine, id(1), hash(d), text)
            commit(mine, 42, emptySet())
        }
        val again = FileClassCache(tmp.root, TestDisk())
        assertEquals(mapOf(id(1) to hash(d)), again.held())
        assertEquals(text, again.document(id(1)))
        assertEquals(42L, again.cursor())
        assertFalse(File(tmp.root, "classes").listFiles()!!.any { it.name.endsWith(".tmp") })
    }

    @Test
    fun `a read told to end does so at that file and deletes nothing`() {
        val c = cache()
        for (n in 1..3) c.put(mine, id(n), hash(d), text)
        var asked = 0
        assertThrows(IllegalStateException::class.java) { c.held { if (++asked == 2) error("another pairing") } }
        assertEquals(2, asked)
        assertEquals(3, c.held().size)
    }

    @Test
    fun `refuses a text that is not the class`() {
        val c = cache()
        assertThrows(IllegalStateException::class.java) { c.put(mine, id(1), hash(doc("Bravo")), text) }
        assertThrows(IllegalArgumentException::class.java) { c.put(mine, "../x", hash(d), text) }
        assertTrue(c.held().isEmpty())
    }

    @Test
    fun `a damaged file is never read and stays as the mark until its class is stored anew or removed, a stray one is deleted`() {
        val accented = CanonicalJson.write(doc("Été")).toByteArray()
        val damaged = listOf(
            "{ \"class\": 1 }".toByteArray(),
            ByteArray(0),
            ByteArray(40),
            text.toByteArray().copyOf(30),
            // One byte of an accented letter gone wrong: still JSON once read as text, and not what was stored.
            accented.copyOf().also { it[accented.indexOfFirst { b -> b < 0 }] = 0xff.toByte() },
        )
        for (bytes in damaged) {
            val c = cache()
            c.put(mine, id(1), hash(d), text)
            c.put(mine, id(2), hash(d), text)
            val f = File(tmp.root, "classes/${id(1)}.json")
            f.writeBytes(bytes)
            File(tmp.root, "classes/stray.txt").writeText("x")
            for (again in listOf(c, FileClassCache(tmp.root, TestDisk()))) {
                assertNull(again.document(id(1)))
                assertEquals(mapOf(id(1) to null, id(2) to hash(d)), again.held())
            }
            assertTrue(f.exists())
            assertFalse(File(tmp.root, "classes/stray.txt").exists())
            c.put(mine, id(1), hash(d), text)
            assertEquals(mapOf(id(1) to hash(d), id(2) to hash(d)), c.held())
            f.writeBytes(bytes)
            c.remove(mine, id(1))
            assertEquals(mapOf(id(2) to hash(d)), c.held())
        }
    }

    @Test
    fun `a wipe that fails at any step leaves nobody's cache, of the same account too, until it is done`() {
        val names = { tmp.root.walkTopDown().filter(File::isFile).map { it.name }.toSet() }
        for (works in 0..5) {
            var left = Int.MAX_VALUE
            val c = FileClassCache(tmp.root, TestDisk()) { if (left == 0) false else it.delete().also { left-- } }
            assertTrue(c.bind(mine))
            c.put(mine, id(1), hash(d), text)
            c.put(mine, id(2), hash(d), text)
            c.commit(mine, 12, setOf(id(3)))
            left = works
            val before = names()
            assertThrows(IOException::class.java) { c.clear() }
            if (works == 0) assertEquals(before, names()) else assertFalse(state.exists())
            repeat(2) { assertThrows(IOException::class.java) { c.bind(mine) } }
            assertEquals(0L, c.cursor())
            assertTrue(c.skipped().isEmpty())
            assertThrows(ClassCache.NotThisAccount::class.java) { c.put(mine, id(1), hash(d), text) }
            assertThrows(ClassCache.NotThisAccount::class.java) { c.commit(mine, 13, emptySet()) }
            left = Int.MAX_VALUE
            assertTrue(c.bind(mine))
            assertTrue(c.held().isEmpty())
            assertFalse(c.bind(mine))
            c.clear()
        }
    }

    @Test
    fun `when only the state file cannot go, no class goes either`() {
        val c = FileClassCache(tmp.root, TestDisk()) { it.name != "cursor" && it.delete() }
        c.bind(mine)
        c.put(mine, id(1), hash(d), text)
        assertThrows(IOException::class.java) { c.clear() }
        assertTrue(File(tmp.root, "classes/${id(1)}.json").exists())
        assertTrue(state.exists())
    }

    @Test
    fun `a wipe takes a half-written state file too, and no file of the app beside the cache`() {
        val c = cache()
        File(tmp.root, "cursor.tmp").writeText(mine)
        File(tmp.root, "other").writeText("x")
        c.clear()
        assertEquals(listOf("other"), tmp.root.list()!!.toList())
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
        val again = FileClassCache(tmp.root, TestDisk())
        assertEquals(7L, again.cursor())
        assertEquals(setOf(id(1), id(2)), again.skipped())
        again.commit(mine, 9, emptySet())
        assertEquals(emptySet<String>(), FileClassCache(tmp.root, TestDisk()).skipped())
        assertEquals(9L, FileClassCache(tmp.root, TestDisk()).cursor())
    }

    /** A file that is not exactly an account, a cursor and class ids is nobody's: nothing of it is used. */
    private fun wiped(text: String) {
        cache().apply {
            put(mine, id(1), hash(d), this@FileClassCacheTest.text)
            commit(mine, 12, setOf(id(2)))
        }
        state.writeText(text)
        val c = FileClassCache(tmp.root, TestDisk())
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
        val c = FileClassCache(tmp.root, TestDisk())
        assertTrue(c.bind(mine))
        assertTrue(c.held().isEmpty())
    }

    @Test
    fun `the same account keeps everything, another one finds nothing`() {
        cache().apply {
            put(mine, id(1), hash(d), text)
            commit(mine, 12, setOf(id(2)))
        }
        val c = FileClassCache(tmp.root, TestDisk())
        assertFalse(c.bind(mine))
        assertEquals(text, c.document(id(1)))
        assertEquals(12L, c.cursor())
        assertEquals(setOf(id(2)), c.skipped())
        assertTrue(c.bind(other))
        assertTrue(c.held().isEmpty())
        assertEquals(0L, c.cursor())
        assertTrue(c.skipped().isEmpty())
        assertFalse(FileClassCache(tmp.root, TestDisk()).bind(other))
    }

    @Test
    fun `nothing is kept before the cache has an account, and only a key names one`() {
        val c = FileClassCache(tmp.root, TestDisk())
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
        assertThrows(IOException::class.java) { FileClassCache(tmp.root, TestDisk()).bind(mine) }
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
