package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.HttpAnswer
import org.classbeat.player.backend.TooLong
import org.classbeat.player.fake.Accounts
import org.classbeat.player.fake.FakeBackend
import org.classbeat.player.fake.FakeBackend.Companion.ORIGIN
import org.classbeat.player.fake.FakeClasses
import org.classbeat.player.fake.FakeClasses.change
import org.classbeat.player.fake.FakeClasses.classAnswer
import org.classbeat.player.fake.FakeClasses.doc
import org.classbeat.player.fake.FakeClasses.id
import org.classbeat.player.fake.FakeClasses.page
import org.classbeat.player.fake.FakePorts
import org.classbeat.player.fake.FakeStore
import org.classbeat.player.fake.HeldWork
import org.classbeat.player.fake.Secrets
import org.classbeat.player.fake.TestDisk
import org.classbeat.player.pairing.PairingPorts
import org.classbeat.player.pairing.PairingRecord
import org.classbeat.player.pairing.PairingService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * The instructor list when a class could not be loaded (issue #1124, docs/design/class-list.md,
 * "The phone's class list (Android)"), on the real file cache, so a "restart" is a new set of objects
 * over the same folder.
 */
class IncompleteListTest {
    private val work = HeldWork()

    @get:Rule
    val tmp = TemporaryFolder()

    private val store = FakeStore(text = PairingRecord(ORIGIN, Secrets.token(), "coach@example.test", Accounts.A).text())
    private val v1 = doc("Alpha one")
    private val v2 = doc("Alpha two SECRETTITLE")
    private val v3 = doc("Alpha three")
    private val b = doc("Bravo")

    /** What the fake backend answers: pages by their `after`, classes by id. */
    private val pages = mutableMapOf<Long, HttpAnswer>()
    private val classes = mutableMapOf<String, HttpAnswer>()
    private var backend = FakeBackend()
    private lateinit var cache: FileClassCache
    private lateinit var pairing: PairingService
    private lateinit var intents: InstructorIntents

    /** A fresh app process over the same folder and the same stored pairing. */
    private fun launch() {
        backend = FakeBackend()
        cache = FileClassCache(tmp.root, TestDisk())
        val ports = object : PairingPorts by FakePorts() {
            override fun forgetCache() = work.forget(cache)
        }
        pairing = PairingService(ORIGIN, false, "1.0.0", backend, store, ports)
        intents = InstructorIntents(pairing, work.watch(cache), work, ClassSync(backend, work.watch(cache), work, pairing::credential, pairing::refused, pairing::checked))
        backend.route = { r: BackendRequest ->
            val after = Regex("after=(\\d+)").find(r.path)?.groupValues?.get(1)?.toLong()
            when {
                r.path == "/api/player/device" -> FakeBackend.device()
                after != null -> pages.getValue(after)
                else -> classes.getValue(r.path.substringAfterLast('/'))
            }
        }
        pairing.load()
        backend.flush()
    }

    private fun sync(): Map<String, Any?> {
        var out: Map<String, Any?>? = null
        intents.syncNow { out = it }
        backend.flush()
        return out!!
    }

    private fun rows(list: Map<String, Any?>) = (list["classes"] as List<*>).map { it as Map<*, *> }

    /** A class answer whose document does not match its stated hash: skipped as unusable. */
    private fun unusable(n: Int, doc: Any?) = classAnswer(id(n), doc, FakeClasses.hash(b))

    private fun verifiedA1() {
        pages[0] = page(2, false, change(id(1), 2, v1))
        classes[id(1)] = classAnswer(id(1), v1)
        launch()
        sync()
    }

    @Test
    fun `a verified copy stays playable with the older-copy cue, also after a restart and an empty page`() {
        verifiedA1()
        pages[2] = page(4, false, change(id(1), 4, v2))
        classes[id(1)] = unusable(1, v2)
        val list = sync()
        assertEquals("synced", list["status"])
        assertEquals(true, rows(list).single()["notUpdated"])
        assertNull(list["incomplete"])
        assertEquals(CanonicalJson.write(v1), CanonicalJson.write(intentsDocument(id(1))))
        assertFalse(CanonicalJson.write(list).contains("SECRETTITLE"))

        launch()
        pages[4] = page(4, false)
        val again = sync()
        assertEquals(true, rows(again).single()["notUpdated"])
        assertNull(again["incomplete"])
        assertEquals("Alpha one", rows(again).single()["title"])

        // A later verified replacement clears it.
        pages[4] = page(6, false, change(id(1), 6, v3))
        classes[id(1)] = classAnswer(id(1), v3)
        val cleared = sync()
        assertNull(rows(cleared).single()["notUpdated"])
        launch()
        pages[6] = page(6, false)
        assertNull(rows(sync()).single()["notUpdated"])
    }

    @Test
    fun `with no verified copy the list says it is incomplete, shows nothing of the class, and keeps saying it after a restart`() {
        pages[0] = page(4, false, change(id(1), 4, v2))
        classes[id(1)] = unusable(1, v2)
        launch()
        val list = sync()
        assertEquals("synced", list["status"])
        assertTrue(rows(list).isEmpty())
        assertEquals(true, list["incomplete"])
        val text = CanonicalJson.write(list)
        assertFalse(text.contains("SECRETTITLE"))
        assertFalse(text.contains(id(1)))

        launch()
        pages[4] = page(4, false)
        val again = sync()
        assertEquals(true, again["incomplete"])
        assertTrue(rows(again).isEmpty())

        pages[4] = page(6, false, change(id(1), 6, v3))
        classes[id(1)] = classAnswer(id(1), v3)
        val recovered = sync()
        assertNull(recovered["incomplete"])
        assertEquals(1, rows(recovered).size)
        launch()
        assertNull(listNow()["incomplete"])
    }

    @Test
    fun `a genuinely empty list is not incomplete, and a skipped class shows beside others without a second cue`() {
        pages[0] = page(2, false)
        launch()
        assertNull(sync()["incomplete"])

        pages[2] = page(5, false, change(id(1), 3, v2), change(id(2), 5, b))
        classes[id(1)] = unusable(1, v2)
        classes[id(2)] = classAnswer(id(2), b)
        pages[0] = pages.getValue(2)
        val list = sync()
        assertEquals(listOf("Bravo"), rows(list).map { it["title"] })
        assertEquals(true, list["incomplete"])
        assertNull(rows(list).single()["notUpdated"])
    }

    @Test
    fun `a removal by the server clears the marker`() {
        pages[0] = page(4, false, change(id(1), 4, v2))
        classes[id(1)] = unusable(1, v2)
        launch()
        assertEquals(true, sync()["incomplete"])
        pages[4] = page(6, false, change(id(1), 6))
        assertNull(sync()["incomplete"])
        launch()
        pages[6] = page(6, false)
        assertNull(sync()["incomplete"])
    }

    @Test
    fun `a completed full resync that no longer lists the class clears it, one that is cut short clears nothing`() {
        pages[0] = page(4, false, change(id(1), 4, v2))
        classes[id(1)] = unusable(1, v2)
        launch()
        assertEquals(true, sync()["incomplete"])

        val gone = HttpAnswer.Http(409, mapOf("error" to "resync_required", "cursor" to 0.0), null)
        pages[4] = gone
        pages[0] = page(3, true, change(id(2), 2, b))
        classes[id(2)] = classAnswer(id(2), b)
        pages[3] = HttpAnswer.Unreachable
        val cut = sync()
        assertEquals("offline", cut["status"])
        assertEquals(true, cut["incomplete"])
        launch()
        assertEquals(true, listNow()["incomplete"])

        pages[3] = page(6, false)
        val done = sync()
        assertNull(done["incomplete"])
        assertEquals(1, rows(done).size)
        launch()
        assertNull(listNow()["incomplete"])
    }

    @Test
    fun `unpairing leaves no marker behind`() {
        pages[0] = page(4, false, change(id(1), 4, v2))
        classes[id(1)] = unusable(1, v2)
        launch()
        assertEquals(true, sync()["incomplete"])
        intents.unpair()
        assertTrue(cache.skipped().isEmpty())
        assertEquals(0L, cache.cursor())
        launch()
        assertNull(listNow()["incomplete"])
    }

    @Test
    fun `a rejected class with a cached copy that has no row is incomplete, not tagged`() {
        // A held document with no list shape has no row: the cue is the list's, not a row's.
        pages[0] = page(4, false, change(id(1), 4, v2))
        classes[id(1)] = unusable(1, v2)
        launch()
        cache.bind(Accounts.A)
        val bad = mapOf("class" to 1.0)
        cache.put(Accounts.A, id(1), FakeClasses.hash(bad), CanonicalJson.write(bad))
        val list = sync()
        assertTrue(rows(list).isEmpty())
        assertEquals(true, list["incomplete"])
    }

    @Test
    fun `a class over the limit makes the list incomplete, or keeps its older copy with the cue, and names nothing`() {
        pages[0] = page(7, false, change(id(1), 3, v1), change(id(2), 5, b), change(id(3), 7, v2))
        classes[id(1)] = classAnswer(id(1), v1)
        classes[id(2)] = classAnswer(id(2), b)
        classes[id(3)] = FakeBackend.ok(TooLong)
        launch()
        val list = sync()
        assertEquals("synced", list["status"])
        assertEquals(listOf("Alpha one", "Bravo"), rows(list).map { it["title"] })
        assertEquals(true, list["incomplete"])
        assertTrue(rows(list).none { "notUpdated" in it })
        assertEquals(setOf("classes", "status", "incomplete"), list.keys)
        assertFalse(CanonicalJson.write(list).contains(id(3)))

        pages[7] = page(9, false, change(id(1), 9, v2))
        classes[id(1)] = FakeBackend.ok(TooLong)
        val older = sync()
        assertEquals(listOf("Alpha one" to true, "Bravo" to null), rows(older).map { it["title"] to it["notUpdated"] })
        assertEquals(CanonicalJson.write(v1), CanonicalJson.write(intentsDocument(id(1))))

        // Published again and small enough, each cue goes.
        pages[9] = page(12, false, change(id(1), 11, v3), change(id(3), 12, v2))
        classes[id(1)] = classAnswer(id(1), v3)
        classes[id(3)] = classAnswer(id(3), v2)
        val done = sync()
        assertEquals(setOf("classes", "status"), done.keys)
        assertEquals(3, rows(done).size)
        assertTrue(rows(done).none { "notUpdated" in it })
    }

    private fun damage(n: Int, text: String = "") = File(tmp.root, "classes/${id(n)}.json").writeText(text)

    @Test
    fun `a damaged class makes the list incomplete, also after a restart and offline, until it is fetched again`() {
        pages[0] = page(5, false, change(id(1), 3, v1), change(id(2), 5, b))
        classes[id(1)] = classAnswer(id(1), v1)
        classes[id(2)] = classAnswer(id(2), b)
        launch()
        sync()
        damage(1, "{\"SECRETTITLE\":")
        launch()
        pages[5] = HttpAnswer.Unreachable
        for (list in listOf(listNow(), sync(), listNow())) {
            assertEquals(listOf("Bravo"), rows(list).map { it["title"] })
            assertEquals(true, list["incomplete"])
            assertFalse(CanonicalJson.write(list).contains("SECRETTITLE"))
        }
        // The cursor is past it and the server has no change to tell: it is asked for all the same.
        pages[5] = page(5, false)
        classes[id(1)] = FakeBackend.status(503)
        assertEquals(true, sync()["incomplete"])
        classes[id(1)] = classAnswer(id(1), v1)
        val whole = sync()
        assertEquals("synced", whole["status"])
        assertEquals(listOf("Alpha one", "Bravo"), rows(whole).map { it["title"] })
        assertNull(whole["incomplete"])
        launch()
        assertNull(listNow()["incomplete"])
        val asked = backend.sent.size
        sync()
        assertEquals("only the change list", asked + 1, backend.sent.size)
    }

    @Test
    fun `an older copy that is damaged is incomplete, whatever the newer version is by then`() {
        for (newer in listOf(FakeBackend.ok(TooLong), classAnswer(id(1), v2))) {
            tmp.root.listFiles()!!.forEach { it.deleteRecursively() }
            verifiedA1()
            pages[2] = page(4, false, change(id(1), 4, v2))
            classes[id(1)] = unusable(1, v2)
            assertEquals(true, rows(sync()).single()["notUpdated"])
            damage(1)
            val list = listNow()
            assertTrue(rows(list).isEmpty())
            assertEquals(true, list["incomplete"])
            pages[4] = page(4, false)
            classes[id(1)] = newer
            repeat(2) {
                val after = sync()
                val fits = newer.let { it as HttpAnswer.Http }.body != TooLong
                assertEquals(if (fits) listOf("Alpha two SECRETTITLE") else emptyList(), rows(after).map { it["title"] })
                assertEquals(if (fits) null else true, after["incomplete"])
                assertTrue(rows(after).none { "notUpdated" in it })
                launch()
            }
        }
    }

    private fun listNow(): Map<String, Any?> {
        var out: Map<String, Any?>? = null
        intents.listClasses { out = it }
        return out!!
    }

    private fun intentsDocument(id: String): Any? {
        var out: Map<String, Any?>? = null
        intents.getClass(id) { out = it }
        return out!!["document"]
    }
}
