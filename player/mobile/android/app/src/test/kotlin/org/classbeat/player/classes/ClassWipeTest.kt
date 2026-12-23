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
import org.classbeat.player.fake.Secrets
import org.classbeat.player.fake.TestDisk
import org.classbeat.player.pairing.PairingPorts
import org.classbeat.player.pairing.PairingProtocol
import org.classbeat.player.pairing.PairingRecord
import org.classbeat.player.pairing.PairingService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

/**
 * A wipe that does not finish (issue #1184): wherever it stops or fails, the classes of the account paired
 * next all come back, the same account's too, and nobody is served what is left. As iOS's ClassWipeTests:
 * the real pairing, sync, intents and file cache, over a fake backend.
 */
class ClassWipeTest {
    private val work = HeldWork()

    @get:Rule
    val tmp = TemporaryFolder()

    /** What sets a wipe off. */
    private enum class Cause { UNPAIRED, REVOKED, ANOTHER_ACCOUNT, ANOTHER_ID }

    private class Stopped : IOException()

    private val tokenA = Secrets.token('A')
    private val tokenNext = Secrets.token('C')
    private val titles = mapOf(Accounts.A to listOf("One of A", "Three of A", "Two of A"), Accounts.B to listOf("One of B", "Two of B"))
    private val store = FakeStore()
    private var backend = FakeBackend()
    private var ports = FakePorts()
    private lateinit var pairing: PairingService
    private lateinit var intents: InstructorIntents

    /** Whose each token is, as the backend says. */
    private val owners = mutableMapOf<String, String>()
    private var approves = Accounts.B
    private var online = true

    /** False: forgetting the classes does nothing, as when the app stops right before it. */
    private var forgets = true

    /** How many deletions still work; after them every one fails, or the app stops at it. Null: all work. */
    private var deletesLeft: Int? = null
    private var throws = false
    private var stopped = false

    private fun delete(f: File): Boolean {
        val left = deletesLeft ?: return f.delete()
        if (left > 0) return f.delete().also { deletesLeft = left - 1 }
        stopped = true
        if (throws) throw Stopped()
        return false
    }

    private fun launch() {
        backend = FakeBackend()
        val fake = FakePorts()
        ports = fake
        val cache = FileClassCache(tmp.root, TestDisk(), ::delete)
        val edge = object : PairingPorts by fake {
            // As AndroidPairingPorts: a wipe that did not finish is left to the next bind.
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

    /** Account A's classes are 1, 2 and 3, account B's 11 and 12; each cursor is past the last of them. */
    private fun classes(account: String?) = titles[account].orEmpty().mapIndexed { i, t -> id((if (account == Accounts.B) 11 else 1) + i) to doc(t) }

    private fun route(r: BackendRequest): HttpAnswer {
        val account = owners[r.token]
        when (r.path) {
            "/api/pairing/start" -> return FakeBackend.started()
            "/api/pairing/token" -> return FakeBackend.token(tokenNext, null, approves).also { owners[tokenNext] = approves }
            "/api/player/device" -> return FakeBackend.device(accountId = account)
        }
        if (!online) return HttpAnswer.Unreachable
        val all = classes(account)
        val after = Regex("after=(\\d+)").find(r.path)?.groupValues?.get(1)?.toLong()
        if (after != null) {
            val end = all.size.toLong()
            return if (after >= end) page(after, false) else page(end, false, *all.mapIndexed { i, c -> change(c.first, i + 1L, c.second) }.toTypedArray())
        }
        return all.firstOrNull { r.path.endsWith(it.first) }?.let { classAnswer(it.first, it.second) } ?: FakeBackend.error(404, "not_found")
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

    private fun shown(list: Map<String, Any?>) = (list["classes"] as List<*>).map { (it as Map<*, *>)["title"] }

    /** A phone paired with A, with all of A's classes, on an empty folder. */
    private fun synced() {
        tmp.root.listFiles()!!.forEach { it.deleteRecursively() }
        store.text = PairingRecord(ORIGIN, tokenA, "coach@example.test", Accounts.A).text()
        owners.clear()
        owners[tokenA] = Accounts.A
        online = true
        launch()
        assertEquals(titles[Accounts.A], shown(sync()))
    }

    private fun pair(account: String) {
        approves = account
        pairing.begin()
        backend.flush()
        ports.fireNext()
        backend.flush()
        assertEquals(tokenNext, pairing.credential()!!.token)
    }

    /** Sets the wipe off, with [deletes] deletions that still work. */
    private fun wipe(cause: Cause, deletes: Int) {
        when (cause) {
            Cause.UNPAIRED -> {
                deletesLeft = deletes
                intents.unpair()
            }
            Cause.REVOKED -> {
                deletesLeft = deletes
                pairing.refused(PairingProtocol.Refusal.GONE)
            }
            Cause.ANOTHER_ACCOUNT -> {
                backend.expired = setOf(tokenA)
                assertEquals("expired", sync()["status"])
                pair(Accounts.B)
                deletesLeft = deletes
                list()
            }
            Cause.ANOTHER_ID -> {
                owners[tokenA] = Accounts.B
                deletesLeft = deletes
                launch()
                list()
            }
        }
    }

    private fun recover() {
        deletesLeft = null
        stopped = false
    }

    private fun files() = tmp.root.walkTopDown().filter(File::isFile).associate { it.name to it.readText() }

    /** One wipe of [cause] cut short after [stops] deletions, then [account] paired; true when it was cut short. */
    private fun comesBack(cause: Cause, stops: Int, account: String, relaunched: Boolean): Boolean {
        val what = "$cause after $stops, throws $throws, then ${if (account == Accounts.A) "the same" else "another"}, relaunched $relaunched"
        synced()
        wipe(cause, stops)
        val cut = stopped
        recover()
        // The pairing held now ends, and the app stops before that wipes anything.
        forgets = false
        intents.unpair()
        forgets = true
        if (relaunched) launch()
        pair(account)

        // Offline first: all that was there, when the wipe did not reach the first file, or nothing.
        online = false
        val whole = stops == 0 && account == Accounts.A && relaunched
        assertEquals(what, if (whole) titles[account] else emptyList<String>(), shown(list()))
        online = true
        backend.sent.clear()
        val list = sync()
        assertEquals(what, titles[account], shown(list))
        assertEquals(what, "synced", list["status"])
        assertNull(what, list["incomplete"])
        assertTrue(what, backend.sent.first().path.contains(if (whole) "after=3" else "after=0"))
        return cut
    }

    @Test
    fun `wherever a wipe stops or fails, every class of the account paired next comes back`() {
        for (cause in Cause.entries) for (kind in listOf(true, false)) for (account in listOf(Accounts.A, Accounts.B)) for (relaunched in listOf(true, false)) {
            throws = kind
            var stops = 0
            while (stops < 20 && comesBack(cause, stops, account, relaunched)) stops++
            assertEquals("the state file, three classes and their folder", 5, stops)
        }
    }

    @Test
    fun `when the state file cannot go nothing goes, nothing is served or asked, and the wipe is tried again`() {
        for (account in listOf(Accounts.A, Accounts.B)) {
            synced()
            val before = files()
            assertEquals(4, before.size)
            wipe(Cause.UNPAIRED, 0)
            assertEquals(before, files())
            pair(account)
            backend.sent.clear()
            for (answer in listOf(list(), sync(), list())) {
                assertEquals(emptyList<Any>(), shown(answer))
                assertEquals("unavailable", answer["status"])
            }
            var one: Map<String, Any?>? = null
            intents.getClass(id(1)) { one = it }
            assertEquals(mapOf("error" to "not_found"), one)
            assertTrue(backend.sent.isEmpty())
            assertEquals(before, files())
            recover()
            assertEquals(titles[account], shown(sync()))
            assertEquals(titles[account], shown(list()))
        }
    }
}
