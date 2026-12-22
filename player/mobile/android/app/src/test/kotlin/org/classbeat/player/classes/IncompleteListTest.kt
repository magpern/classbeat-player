package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.HttpAnswer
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
import org.classbeat.player.fake.Secrets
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

/**
 * The instructor list when a class could not be loaded (issue #1124, docs/design/class-list.md,
 * "The phone's class list (Android)"), on the real file cache, so a "restart" is a new set of objects
 * over the same folder.
 */
class IncompleteListTest {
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
        cache = FileClassCache(tmp.root)
        val ports = object : PairingPorts by FakePorts() {
            override fun forgetCache() = cache.clear()
        }
        pairing = PairingService(ORIGIN, false, "1.0.0", backend, store, ports)
        intents = InstructorIntents(pairing, cache, ClassSync(backend, cache, pairing::credential, pairing::refused, pairing::checked))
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
