package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.HttpAnswer
import org.classbeat.player.fake.Accounts
import org.classbeat.player.fake.FakeBackend
import org.classbeat.player.fake.FakeBackend.Companion.ORIGIN
import org.classbeat.player.fake.FakeClasses.change
import org.classbeat.player.fake.FakeClasses.classAnswer
import org.classbeat.player.fake.FakeClasses.doc
import org.classbeat.player.fake.FakeClasses.id
import org.classbeat.player.fake.FakeClasses.page
import org.classbeat.player.fake.FakePorts
import org.classbeat.player.fake.FakeStore
import org.classbeat.player.fake.HeldWork
import org.classbeat.player.fake.MemoryCache
import org.classbeat.player.fake.Secrets
import org.classbeat.player.pairing.PairingPorts
import org.classbeat.player.pairing.PairingRecord
import org.classbeat.player.pairing.PairingService
import org.classbeat.player.pairing.PairingView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The pairing ran out and its sync ended "expired"; the phone is paired again (issue #1138). The word
 * belongs to the pairing it came from, so the new pairing starts at "waiting" at once, also for the same
 * account, and the classes of that account stay. The real pairing, intents and sync over a fake backend.
 */
class ExpiredThenPairedAgainTest {
    private val work = HeldWork()
    private val tokenA = Secrets.token('A')
    private val tokenB = Secrets.token('C')
    private val alpha = doc("Alpha")
    private val bravo = doc("Bravo")
    private val backend = FakeBackend()
    private val fake = FakePorts()
    private val cache = MemoryCache()
    private val ports = object : PairingPorts by fake {
        override fun forgetCache() = work.forget(cache)
    }
    private val store = FakeStore(text = PairingRecord(ORIGIN, tokenA, "a@example.test", Accounts.A).text())
    private val pairing = PairingService(ORIGIN, false, "1.0.0", backend, store, ports)
    private val intents = InstructorIntents(pairing, work.watch(cache), work, ClassSync(backend, work.watch(cache), work, pairing::credential, pairing::refused, pairing::checked))
    private var approves = Accounts.A
    private var online = true

    /** The backend's answer when the phone asks for the new token. */
    private var tokenAnswer: () -> HttpAnswer = { FakeBackend.token(tokenB, "a@example.test", approves) }

    /** The backend's answer when a pairing starts. */
    private var startAnswer: () -> HttpAnswer = { FakeBackend.started() }

    private fun route(r: BackendRequest): HttpAnswer = when {
        r.path == "/api/pairing/start" -> startAnswer()
        r.path == "/api/pairing/token" -> tokenAnswer()
        r.path == "/api/player/device" -> FakeBackend.device(accountId = if (r.token == tokenA) Accounts.A else approves)
        !online -> HttpAnswer.Unreachable
        r.path.contains("after=0") && r.token == tokenA -> page(4, false, change(id(1), 2, alpha))
        r.path.contains("after=0") -> page(9, false, change(id(3), 9, bravo))
        r.path.contains("after=") -> page(Regex("after=(\\d+)").find(r.path)!!.groupValues[1].toLong(), false)
        r.path.endsWith(id(1)) -> classAnswer(id(1), alpha)
        else -> classAnswer(id(3), bravo)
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

    private fun titles(m: Map<String, Any?>) = (m["classes"] as List<*>).map { (it as Map<*, *>)["title"] }

    private fun expired() {
        backend.route = ::route
        pairing.load()
        backend.flush()
        assertEquals("synced", sync()["status"])
        backend.expired = setOf(tokenA)
        assertEquals("expired", sync()["status"])
    }

    private fun pairAgain(account: String, unpairFirst: Boolean = false) {
        approves = account
        if (unpairFirst) pairing.unpair()
        pairing.begin()
        backend.flush()
        fake.fireNext()
        backend.flush()
        assertEquals(tokenB, pairing.credential()!!.token)
    }

    private fun check(account: String, unpairFirst: Boolean, offline: Boolean, kept: List<String>, after: List<String>) {
        expired()
        pairAgain(account, unpairFirst)
        val first = list()
        assertEquals("waiting", first["status"])
        assertEquals(kept, titles(first))
        online = !offline
        var during: Map<String, Any?>? = null
        intents.syncNow { during = it }
        assertEquals("syncing", list()["status"])
        backend.flush()
        assertEquals(if (offline) "offline" else "synced", during!!["status"])
        assertEquals(after, titles(during!!))
    }

    @Test
    fun `the same account paired again after expiring starts at waiting, online`() = check(Accounts.A, false, false, listOf("Alpha"), listOf("Alpha"))

    @Test
    fun `the same account paired again after expiring starts at waiting, offline, classes kept`() = check(Accounts.A, false, true, listOf("Alpha"), listOf("Alpha"))

    @Test
    fun `another account after expiring starts at waiting with none of the first's classes, online`() = check(Accounts.B, false, false, emptyList(), listOf("Bravo"))

    @Test
    fun `another account after expiring starts at waiting, offline`() = check(Accounts.B, false, true, emptyList(), emptyList())

    @Test
    fun `unpaired then paired again starts at waiting`() = check(Accounts.A, true, false, emptyList(), listOf("Bravo"))

    @Test
    fun `a cancelled pair again keeps the state expired, also in a second pair again`() {
        expired()
        pairing.begin()
        backend.flush()
        assertEquals("expired", list()["status"])
        pairing.cancel()
        assertEquals("expired", list()["status"])
        pairing.begin()
        backend.flush()
        assertEquals("expired", list()["status"])
        assertEquals(listOf("Alpha"), titles(list()))
    }

    /** A "pair again" that ends without a pairing: the old one is still held, expired, with its classes, and says so. */
    private fun failed(polls: Boolean) {
        expired()
        val held = pairing.holding()
        pairing.begin()
        backend.flush()
        if (polls) {
            fake.fireNext()
            backend.flush()
        }
        val view = pairing.view() as PairingView.Paired
        assertEquals(true, view.expired)
        assertNotNull(view.notice)
        assertEquals(held, pairing.holding())
        assertNull(pairing.credential())
        assertEquals("expired", list()["status"])
        assertEquals(listOf("Alpha"), titles(list()))
        assertEquals("expired", sync()["status"])
        assertEquals(listOf("Alpha"), titles(list()))
    }

    @Test
    fun `a pair again that the instructor denied keeps the state expired and the classes`() {
        tokenAnswer = { FakeBackend.error(400, "access_denied") }
        failed(polls = true)
    }

    @Test
    fun `a pair again whose code ran out keeps the state expired and the classes`() {
        tokenAnswer = { FakeBackend.error(400, "expired_token") }
        failed(polls = true)
    }

    @Test
    fun `a pair again that cannot start keeps the state expired and the classes`() {
        startAnswer = { HttpAnswer.Unreachable }
        failed(polls = false)
    }
}
