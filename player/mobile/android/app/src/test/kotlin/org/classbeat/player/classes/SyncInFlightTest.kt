package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.HttpAnswer
import org.classbeat.player.classes.ClassSync.Outcome
import org.classbeat.player.fake.Accounts
import org.classbeat.player.fake.FakeBackend
import org.classbeat.player.fake.FakeBackend.Companion.ORIGIN
import org.classbeat.player.fake.FakeClasses
import org.classbeat.player.fake.FakeClasses.change
import org.classbeat.player.fake.FakeClasses.classAnswer
import org.classbeat.player.fake.FakeClasses.doc
import org.classbeat.player.fake.FakeClasses.id
import org.classbeat.player.fake.FakeClasses.page
import org.classbeat.player.fake.HeldWork
import org.classbeat.player.fake.MemoryCache
import org.classbeat.player.fake.Secrets
import org.classbeat.player.pairing.PairingProtocol
import org.classbeat.player.pairing.PairingRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A sync still running when the phone is paired again, to another account or to the same one (issue #1138). */
class SyncInFlightTest {
    private val work = HeldWork()
    private val backend = FakeBackend()
    private val first = PairingRecord(ORIGIN, Secrets.token('A'), "first@example.test", Accounts.A)
    private val second = PairingRecord(ORIGIN, Secrets.token('C'), "second@example.test", Accounts.B)
    private var record: PairingRecord? = first
    private val cache = MemoryCache().apply { account = Accounts.A }
    private val refusals = mutableListOf<PairingProtocol.Refusal>()
    private val sync = ClassSync(backend, work.watch(cache), work, { record }, { refusals += it }, { _, _ -> error("the account is known") })
    private val a = doc("Alpha")

    private fun isList(r: BackendRequest) = "after=" in r.path

    @Test
    fun `a sync asked for after pairing again does not take the old pairing's outcome`() {
        // The first pairing's token is the one the backend now calls expired; the second is valid.
        backend.route = { r -> if (r.token == first.token) FakeBackend.TOKEN_EXPIRED else page(3, false) }
        val outs = mutableListOf<Outcome>()
        sync.run { outs += it }
        record = second
        sync.run { outs += it }
        backend.flush()
        assertEquals(listOf(Outcome.SUPERSEDED, Outcome.UP_TO_DATE), outs)
        assertTrue(refusals.isEmpty())
        assertEquals(3L, cache.position)
        assertEquals(Accounts.B, cache.account)
    }

    @Test
    fun `a second caller of the same pairing still joins`() {
        backend.route = { page(3, false) }
        val outs = mutableListOf<Outcome>()
        sync.run { outs += it }
        sync.run { outs += it }
        backend.flush()
        assertEquals(listOf(Outcome.UP_TO_DATE, Outcome.UP_TO_DATE), outs)
        assertEquals(1, backend.sent.size)
    }

    @Test
    fun `an account change during the list request stores and serves nothing of the old sync`() {
        backend.route = { r -> if (r.token == first.token) page(4, false, change(id(1), 2, a)) else page(1, false) }
        val outs = mutableListOf<Outcome>()
        sync.run { outs += it }
        record = second
        sync.run { outs += it }
        backend.flush()
        assertEquals(listOf(Outcome.SUPERSEDED, Outcome.UP_TO_DATE), outs)
        assertTrue(cache.docs.isEmpty())
        assertEquals(1L, cache.position)
        assertTrue(backend.sent.none { it.token == first.token && !isList(it) })
    }

    @Test
    fun `an account change during a class request stores and serves nothing of the old sync`() {
        val outs = mutableListOf<Outcome>()
        backend.route = { r ->
            when {
                r.token == second.token -> page(1, false)
                isList(r) -> page(4, false, change(id(1), 2, a))
                else -> {
                    // The phone is paired to another account while the class is being asked for.
                    record = second
                    sync.run { outs += it }
                    classAnswer(id(1), a)
                }
            }
        }
        sync.run { outs += it }
        backend.flush()
        assertEquals(listOf(Outcome.UP_TO_DATE, Outcome.SUPERSEDED).sorted(), outs.sorted())
        assertTrue(cache.docs.isEmpty())
        assertTrue(cache.document(id(1)) == null)
        assertEquals(1L, cache.position)
        assertEquals(Accounts.B, cache.account)
        assertTrue(CanonicalJson.write(a) !in cache.docs.values.map { it.second })
    }

    @Test
    fun `another account id for the same token ends the running sync, asks for nothing more of it and is not joined`() {
        backend.route = { page(4, false, change(id(1), 2, a)) }
        val outs = mutableListOf<Outcome>()
        sync.run { outs += it }
        record = first.withAccount(Accounts.B)
        backend.flush()
        assertEquals(listOf(Outcome.SUPERSEDED), outs)
        assertEquals(1, backend.sent.size)

        record = first
        sync.run { outs += it }
        record = first.withAccount(Accounts.B)
        backend.route = { page(1, false) }
        sync.run { outs += it }
        backend.flush()
        assertEquals(listOf(Outcome.SUPERSEDED, Outcome.SUPERSEDED, Outcome.UP_TO_DATE), outs)
        assertEquals(Accounts.B, cache.account)
    }

    @Test
    fun `a waiter that asks again from its answer is joined to the new sync and answered`() {
        backend.route = { page(3, false) }
        val outs = mutableListOf<String>()
        sync.run {
            outs += "old:$it"
            sync.run { again -> outs += "again:$again" }
        }
        record = second
        sync.run { outs += "new:$it" }
        backend.flush()
        assertEquals(listOf("old:SUPERSEDED", "new:UP_TO_DATE", "again:UP_TO_DATE"), outs)
    }

    @Test
    fun `an answer about the pairing before says nothing to the one held now`() {
        for (error in listOf("token_revoked", "token_expired")) {
            record = first
            backend.route = { FakeBackend.error(401, error) }
            val outs = mutableListOf<Outcome>()
            sync.run { outs += it }
            record = second
            backend.flush()
            assertEquals(listOf(Outcome.SUPERSEDED), outs)
            assertTrue(refusals.isEmpty())
        }
    }

    @Test
    fun `a sync whose pairing goes while its work is done asks for nothing more with the old token`() {
        backend.route = { page(4, false, change(id(1), 2, a)) }
        for (sent in 0..1) {
            record = first
            backend.sent.clear()
            val outs = mutableListOf<Outcome>()
            work.holds = true
            sync.run { outs += it }
            repeat(sent) {
                work.finish()
                backend.flush()
            }
            work.begin()
            record = second
            work.finish()
            assertEquals(listOf(Outcome.SUPERSEDED), outs)
            assertEquals(sent, backend.sent.size)
        }
    }

    @Test
    fun `a sync reading what is held stops at the file it is at when its pairing goes`() {
        for (n in 1..4) cache.put(Accounts.A, id(n), FakeClasses.hash(a), CanonicalJson.write(a))
        var read = 0
        val slow = object : ClassCache by cache {
            override fun held(going: () -> Unit): Map<String, String?> = cache.ids().associateWith {
                if (++read == 2) record = null
                going()
                null
            }
        }
        backend.route = { page(4, false) }
        val outs = mutableListOf<Outcome>()
        ClassSync(backend, slow, work, { record }, {}, { _, _ -> }).run { outs += it }
        backend.flush()
        assertEquals(2, read)
        assertEquals(listOf(Outcome.SUPERSEDED), outs)
    }
}
