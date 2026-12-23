package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.BackendTransport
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
import org.classbeat.player.pairing.PairingProtocol
import org.classbeat.player.pairing.PairingRecord
import org.classbeat.player.pairing.PairingService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A sync of the first pairing still running when the phone is paired again (issue #1138), seen by the
 * page: the real pairing, intents and sync over a fake backend. The page never reads "expired" for a
 * pairing that is valid, whether a new sync is asked for or not, and nothing of the first sync is kept.
 */
class PairedAgainInFlightTest {
    private val work = HeldWork()
    private val tokenA = Secrets.token('A')
    private val tokenB = Secrets.token('C')

    /** Holds the first pairing's class calls (all of them, or only a class request) until [release]. */
    private class Gate(private val backend: FakeBackend, private val token: String, private val onlyClass: Boolean) : BackendTransport {
        private val held = mutableListOf<Pair<BackendRequest, (HttpAnswer) -> Unit>>()

        override fun send(request: BackendRequest, answer: (HttpAnswer) -> Unit) {
            val mine = request.token == token && request.path != "/api/player/device" && (!onlyClass || "after=" !in request.path)
            if (mine) held += request to answer else backend.send(request, answer)
        }

        fun release() {
            held.forEach { (r, a) -> backend.send(r, a) }
            held.clear()
            backend.flush()
        }
    }

    private enum class Change { SAME_ACCOUNT, OTHER_ACCOUNT, UNPAIR_THEN_PAIR }

    private fun case(change: Change, onlyClass: Boolean, newSync: Boolean, oldFirst: Boolean) {
        val label = "$change classOnly=$onlyClass newSync=$newSync oldFirst=$oldFirst"
        val alpha = doc("Alpha of A")
        val bravo = doc("Bravo of B")
        val backend = FakeBackend()
        val fake = FakePorts()
        val cache = MemoryCache()
        val store = FakeStore(text = PairingRecord(ORIGIN, tokenA, "a@example.test", Accounts.A).text())
        val ports = object : PairingPorts by fake {
            override fun forgetCache() = work.forget(cache)
        }
        val gate = Gate(backend, tokenA, onlyClass)
        val pairing = PairingService(ORIGIN, false, "1.0.0", gate, store, ports)
        val intents = InstructorIntents(pairing, work.watch(cache), work, ClassSync(gate, work.watch(cache), work, pairing::credential, pairing::refused, pairing::checked))
        // Every account here has the same email: only the id tells them apart.
        val second = if (change == Change.SAME_ACCOUNT) Accounts.A else Accounts.B
        backend.route = { r: BackendRequest ->
            when {
                r.path == "/api/pairing/start" -> FakeBackend.started()
                r.path == "/api/pairing/token" -> FakeBackend.token(tokenB, "a@example.test", second)
                r.path == "/api/player/device" -> FakeBackend.device(accountId = if (r.token == tokenA) Accounts.A else second)
                r.path.contains("after=0") && r.token == tokenA -> page(4, false, change(id(1), 2, alpha))
                r.path.contains("after=0") -> page(9, false, change(id(3), 9, bravo))
                r.path.contains("after=") -> page(Regex("after=(\\d+)").find(r.path)!!.groupValues[1].toLong(), false)
                r.path.endsWith(id(1)) -> classAnswer(id(1), alpha)
                else -> classAnswer(id(3), bravo)
            }
        }
        pairing.load()
        backend.flush()

        val statuses = mutableListOf<String?>()
        fun asked(reply: Map<String, Any?>?) {
            statuses += reply?.get("status") as String?
        }
        intents.syncNow(::asked)
        backend.flush() // the list answer arrives; with onlyClass the class request is then held
        // "Pair again" is offered once the pairing ran out (another call was refused); else the phone is unpaired first.
        if (change == Change.UNPAIR_THEN_PAIR) pairing.unpair() else pairing.refused(PairingProtocol.Refusal.EXPIRED)
        pairing.begin()
        backend.flush()
        fake.fireNext()
        backend.flush()
        assertEquals(label, tokenB, pairing.credential()!!.token)
        intents.listClasses(::asked)
        if (oldFirst) gate.release()
        if (newSync) intents.syncNow(::asked)
        backend.flush()
        if (!oldFirst) gate.release()
        intents.listClasses(::asked)

        assertFalse("$label: $statuses", "expired" in statuses)
        assertFalse(label, id(1) in cache.held().keys)
        assertEquals(label, if (newSync) "synced" else "waiting", statuses.last())
        if (newSync) assertEquals(label, setOf(id(3)), cache.held().keys)
        assertTrue(label, cache.held().keys.none { it == id(1) })
    }

    @Test
    fun `paired again to the same account, another account, or after unpairing, the page never reads expired`() {
        for (change in Change.values()) for (onlyClass in listOf(false, true)) for (newSync in listOf(false, true)) for (oldFirst in listOf(false, true)) {
            case(change, onlyClass, newSync, oldFirst)
        }
    }
}
