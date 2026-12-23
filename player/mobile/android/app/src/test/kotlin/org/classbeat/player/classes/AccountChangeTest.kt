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
import org.classbeat.player.fake.HeldWork
import org.classbeat.player.fake.Secrets
import org.classbeat.player.fake.TestDisk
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
    private val work = HeldWork()

    @get:Rule
    val tmp = TemporaryFolder()

    private val tokenA = Secrets.token('A')
    private val tokenB = Secrets.token('C')
    private val store = FakeStore(text = PairingRecord(ORIGIN, tokenA, A.email, Accounts.A).text())
    private val alpha = doc("Alpha of A")
    private val bravo = doc("Bravo of B")

    private var backend = FakeBackend()
    private var ports = FakePorts()
    private lateinit var pairing: PairingService
    private lateinit var intents: InstructorIntents

    /** Who approves the next pairing, and whether the class calls reach the backend. */
    private var approves = B
    private var online = true

    /** Deletes one cached file; a test makes it fail or stop the app. */
    private var delete: (File) -> Boolean = File::delete
    private var forgets = true

    private class Stopped : Error()

    /** An account as the backend answers it: what is shown, and what tells it apart. */
    private data class Who(val email: String?, val id: String)

    private fun launch() {
        backend = FakeBackend()
        val fake = FakePorts()
        ports = fake
        val cache = FileClassCache(tmp.root, TestDisk()) { delete(it) }
        val edge = object : PairingPorts by fake {
            override fun forgetCache() {
                if (forgets) work.forget(cache)
            }
        }
        pairing = PairingService(ORIGIN, false, "1.0.0", backend, store, edge)
        intents = InstructorIntents(pairing, work.watch(cache), work, ClassSync(backend, work.watch(cache), work, pairing::credential, pairing::refused, pairing::checked))
        backend.route = ::route
        pairing.load()
        backend.flush()
    }

    /** Account A: one class kept, one it could not check, cursor 4. Account B: one class of its own. */
    private fun route(r: BackendRequest): HttpAnswer = when {
        r.path == "/api/pairing/start" -> FakeBackend.started()
        r.path == "/api/pairing/token" -> FakeBackend.token(tokenB, approves.email, approves.id)
        r.path == "/api/player/device" -> FakeBackend.device(accountId = if (r.token == tokenA) Accounts.A else approves.id)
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

    private fun pairAs(who: Who) {
        approves = who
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
        assertEquals("the last sync's word was A's", "waiting", list()["status"])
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
    fun `two accounts with the same email, or with none, never share a cache`() {
        for (email in listOf(A.email, null)) {
            tmp.root.listFiles()!!.forEach { it.deleteRecursively() }
            store.text = PairingRecord(ORIGIN, tokenA, email, Accounts.A).text()
            online = true
            expiredA()
            pairAs(Who(email, Accounts.B))
            assertEquals("the email is for display only", email, (pairing.view() as PairingView.Paired).email)
            assertEquals("waiting", list()["status"])
            onlyB()
        }
    }

    @Test
    fun `one account whose email changed keeps its classes`() {
        expiredA()
        pairAs(Who("renamed@example.test", Accounts.A))
        assertEquals("renamed@example.test", (pairing.view() as PairingView.Paired).email)
        online = false
        assertEquals(listOf("Alpha of A"), titles(sync()))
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
            store.text = PairingRecord(ORIGIN, tokenA, A.email, Accounts.A).text()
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
        // The state file, the class, its row and its folder.
        assertEquals("the state file, the class, its row and its folder", 4, stops)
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
    fun `a cache of an earlier version, bound to an email's key or to nothing, is wiped once and fetched again`() {
        launch()
        sync()
        for (old in listOf("4\n${id(2)}", "${"7b".repeat(32)}\n4\n${id(2)}")) {
            File(tmp.root, "cursor").writeText(old)
            launch()
            nothingOfA(list())
            assertFalse(File(tmp.root, "classes/${id(1)}.json").exists())
            backend.sent.clear()
            assertEquals(listOf("Alpha of A"), titles(sync()))
            assertTrue(backend.sent.first().path.contains("after=0"))
            // Once: the next start keeps what was fetched, and goes on from its cursor.
            launch()
            assertEquals(listOf("Alpha of A"), titles(list()))
            backend.sent.clear()
            sync()
            assertTrue(backend.sent.first().path.contains("after=4"))
        }
    }

    private companion object {
        val A = Who("coach@example.test", Accounts.A)
        val B = Who("other@example.test", Accounts.B)
    }
}
