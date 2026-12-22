package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.HttpAnswer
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
import org.classbeat.player.pairing.PairingView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * The phone paired again with another account (issue #1132): nothing the first account cached is ever
 * served under the second, wherever the app stopped in between. The real pairing, sync, intents and
 * file cache, over a fake backend; a "launch" is a new set of objects over the same folder and store.
 */
class AccountChangeTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val tokenA = Secrets.token('A')
    private val tokenB = Secrets.token('C')
    private val store = FakeStore(text = PairingRecord(ORIGIN, tokenA, A).text())
    private val alpha = doc("Alpha of A")
    private val bravo = doc("Bravo of B")

    private var backend = FakeBackend()
    private var ports = FakePorts()
    private lateinit var pairing: PairingService
    private lateinit var intents: InstructorIntents

    /** Who approves the next pairing, and whether the class calls reach the backend. */
    private var approves: String? = B
    private var online = true

    /** Deletes one cached file; a test makes it fail or stop the app. */
    private var delete: (File) -> Boolean = File::delete
    private var forgets = true

    private class Stopped : Error()

    private fun launch() {
        backend = FakeBackend()
        val fake = FakePorts()
        ports = fake
        val cache = FileClassCache(tmp.root) { delete(it) }
        val edge = object : PairingPorts by fake {
            override fun forgetCache() {
                if (forgets) cache.clear()
            }
        }
        pairing = PairingService(ORIGIN, false, "1.0.0", backend, store, edge)
        intents = InstructorIntents(pairing, cache, ClassSync(backend, cache, pairing::credential, pairing::refused))
        backend.route = ::route
        pairing.load()
        backend.flush()
    }

    /** Account A: one class kept, one it could not check, cursor 4. Account B: one class of its own. */
    private fun route(r: BackendRequest): HttpAnswer = when {
        r.path == "/api/pairing/start" -> FakeBackend.started()
        r.path == "/api/pairing/token" -> FakeBackend.token(tokenB, approves)
        r.path == "/api/player/device" -> FakeBackend.device()
        !online -> HttpAnswer.Unreachable
        r.path.contains("after=0") && r.token == tokenA -> page(4, false, change(id(1), 2, alpha), change(id(2), 4, bravo))
        r.path.contains("after=0") -> page(9, false, change(id(3), 9, bravo))
        r.path.contains("after=4") -> page(4, false)
        r.path.endsWith(id(1)) -> classAnswer(id(1), alpha)
        r.path.endsWith(id(2)) -> classAnswer(id(2), alpha, FakeClasses.hash(bravo))
        r.path.endsWith(id(3)) -> classAnswer(id(3), bravo)
        else -> error("not asked for: ${r.path}")
    }

    /** A paired, synced, then expired. */
    private fun expiredA() {
        launch()
        val first = sync()
        assertEquals("Alpha of A", titles(first).single())
        assertEquals(true, first["incomplete"])
        expire()
    }

    private fun expire() {
        backend.expired = setOf(tokenA)
        assertEquals("expired", sync()["status"])
    }

    private fun pairAs(email: String?) {
        approves = email
        pairing.begin()
        backend.flush()
        ports.fireNext()
        backend.flush()
        assertEquals(tokenB, pairing.credential()!!.token)
    }

    private fun list(): Map<String, Any?> {
        var out: Map<String, Any?>? = null
        intents.listClasses { out = it }
        return out!!
    }

    private fun sync(): Map<String, Any?> {
        var out: Map<String, Any?>? = null
        intents.syncNow { out = it }
        backend.flush()
        return out!!
    }

    private fun get(id: String): Map<String, Any?>? {
        var out: Map<String, Any?>? = null
        intents.getClass(id) { out = it }
        return out
    }

    private fun titles(list: Map<String, Any?>) = (list["classes"] as List<*>).map { (it as Map<*, *>)["title"] }

    private fun nothingOfA(list: Map<String, Any?>) {
        assertFalse(CanonicalJson.write(list).contains("of A"))
        assertNull(list["incomplete"])
        assertEquals(mapOf("error" to "not_found"), get(id(1)))
    }

    /** Offline, then online: B sees nothing of A, and its first sync starts at 0, not at A's cursor. */
    private fun onlyB() {
        online = false
        val first = list()
        nothingOfA(first)
        assertEquals(emptyList<Any>(), first["classes"])
        nothingOfA(sync())
        online = true
        backend.sent.clear()
        val synced = sync()
        assertTrue(backend.sent.first().path.contains("after=0"))
        assertEquals(listOf("Bravo of B"), titles(synced))
        assertEquals("synced", synced["status"])
        nothingOfA(synced)
        launch()
        assertEquals(listOf("Bravo of B"), titles(list()))
    }

    @Test
    fun `paired again with another account, nothing of the first is served, offline or online`() {
        expiredA()
        pairAs(B)
        assertEquals("the last sync's word was A's", "syncing", list()["status"])
        onlyB()
    }

    @Test
    fun `the first thing asked for under the other account may be a class or a sync`() {
        expiredA()
        pairAs(B)
        assertEquals(mapOf("error" to "not_found"), get(id(1)))
        onlyB()
    }

    @Test
    fun `a sync first of all wipes before it asks, and starts from the beginning`() {
        expiredA()
        pairAs(B)
        backend.sent.clear()
        assertEquals(listOf("Bravo of B"), titles(sync()))
        assertTrue(backend.sent.first().path.contains("after=0"))
    }

    @Test
    fun `paired again with the same account, its classes, cues and cursor are kept`() {
        expiredA()
        // While the code waits, the expired pairing is still the one held.
        pairing.begin()
        backend.flush()
        assertTrue(pairing.view() is PairingView.Waiting)
        assertEquals(listOf("Alpha of A"), titles(list()))
        pairing.cancel()
        ports.timers.clear()

        pairAs(A)
        online = false
        val kept = sync()
        assertEquals(listOf("Alpha of A"), titles(kept))
        assertEquals(true, kept["incomplete"])
        assertEquals(CanonicalJson.write(alpha), CanonicalJson.write(get(id(1))!!["document"]))
        online = true
        backend.sent.clear()
        assertEquals(true, sync()["incomplete"])
        assertTrue(backend.sent.first().path.contains("after=4"))
        launch()
        assertEquals(listOf("Alpha of A"), titles(list()))
    }

    @Test
    fun `accounts with no email never share a cache`() {
        store.text = PairingRecord(ORIGIN, tokenA, null).text()
        expiredA()
        pairAs(null)
        onlyB()
    }

    @Test
    fun `the app stopping after the new pairing was saved leaves nothing of the first`() {
        expiredA()
        pairAs(B)
        launch()
        onlyB()
    }

    @Test
    fun `the app stopping between deleting the token and clearing the cache leaves nothing to serve`() {
        launch()
        sync()
        forgets = false
        intents.unpair()
        assertNull(store.text)
        assertTrue(File(tmp.root, "classes/${id(1)}.json").exists())
        // Unpaired: nobody's classes are served, before and after a relaunch.
        nothingOfA(list())
        launch()
        nothingOfA(list())
        nothingOfA(sync())
        pairAs(B)
        onlyB()
    }

    @Test
    fun `the app stopping at any file of the wipe leaves nothing to serve`() {
        var stops = 0
        for (at in 0..20) {
            tmp.root.listFiles()!!.forEach { it.deleteRecursively() }
            store.text = PairingRecord(ORIGIN, tokenA, A).text()
            online = true
            delete = File::delete
            expiredA()
            pairAs(B)
            var left = at
            delete = { if (left-- == 0) throw Stopped() else it.delete() }
            val stopped = runCatching { list() }.exceptionOrNull() is Stopped
            delete = File::delete
            launch()
            onlyB()
            if (!stopped) break
            stops++
        }
        // The class, its folder and the state file.
        assertEquals(3, stops)
    }

    @Test
    fun `a wipe that fails serves nothing, asks nothing, and is tried again`() {
        expiredA()
        pairAs(B)
        backend.sent.clear()
        // Every file, then only the class's own: the cache is never made B's with a class of A left in it.
        for (fails in listOf<(File) -> Boolean>({ false }, { !it.path.contains("classes") && it.delete() })) {
            delete = fails
            for (answer in listOf(list(), sync(), list())) {
                nothingOfA(answer)
                assertEquals("unavailable", answer["status"])
            }
        }
        assertTrue(backend.sent.isEmpty())
        delete = File::delete
        onlyB()
    }

    @Test
    fun `a cache of an earlier version, with no account, is wiped and fetched again`() {
        launch()
        sync()
        File(tmp.root, "cursor").writeText("4\n${id(2)}")
        launch()
        nothingOfA(list())
        backend.sent.clear()
        assertEquals(listOf("Alpha of A"), titles(sync()))
        assertTrue(backend.sent.first().path.contains("after=0"))
    }

    private companion object {
        const val A = "coach@example.test"
        const val B = "other@example.test"
    }
}
