package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.CanonicalJson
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
 * A paired phone and its account's stable id (issue #1137, contract #1134): learned when it is not
 * stored, missing or malformed (an older server), and answered differently from the one stored. The
 * real pairing, sync, intents and file cache over a fake backend; a "launch" is a new set of objects
 * over the same folder and store.
 */
class AccountIdTest {
    private val work = HeldWork()

    @get:Rule
    val tmp = TemporaryFolder()

    private val token = Secrets.token()
    private val alpha = doc("Alpha")

    /** As an earlier version stored it: no `account_id` key at all. */
    private val oldRecord = CanonicalJson.write(mapOf("v" to 1, "origin" to ORIGIN, "token" to token, "email" to "coach@example.test"))
    private val store = FakeStore(text = oldRecord)
    private var backend = FakeBackend()
    private lateinit var pairing: PairingService
    private lateinit var intents: InstructorIntents

    /** What `GET /api/player/device` answers. */
    private var device: HttpAnswer = FakeBackend.device()
    private var online = true

    /** Deletes one cached file; a test makes it stop the app. */
    private var delete: (File) -> Boolean = File::delete

    private class Stopped : Error()

    /** Starts the app; [flush] false leaves the start's own device check unanswered. */
    private fun launch(flush: Boolean = true) {
        backend = FakeBackend()
        val cache = FileClassCache(tmp.root, TestDisk()) { delete(it) }
        val ports = object : PairingPorts by FakePorts() {
            override fun forgetCache() = work.forget(cache)
        }
        pairing = PairingService(ORIGIN, false, "1.0.0", backend, store, ports)
        intents = InstructorIntents(pairing, work.watch(cache), work, ClassSync(backend, work.watch(cache), work, pairing::credential, pairing::refused, pairing::checked))
        backend.route = { r: BackendRequest ->
            when {
                !online -> HttpAnswer.Unreachable
                r.path == "/api/player/device" -> device
                r.path.contains("after=0") -> page(4, false, change(id(1), 2, alpha))
                r.path.contains("after=4") -> page(4, false)
                else -> classAnswer(id(1), alpha)
            }
        }
        pairing.load()
        if (flush) backend.flush()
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

    private fun titles(list: Map<String, Any?>) = (list["classes"] as List<*>).map { (it as Map<*, *>)["title"] }

    private fun storedId() = PairingRecord.parse(store.text!!, false)!!.accountId

    private fun classCalls() = backend.sent.filter { it.path != "/api/player/device" }

    /** Classes kept by an earlier version, under a key made from the email. */
    private fun oldCache() {
        File(tmp.root, "classes").mkdirs()
        File(tmp.root, "classes/${id(1)}.json").writeText(CanonicalJson.write(alpha))
        File(tmp.root, "cursor").writeText("${"7b".repeat(32)}\n4\n${id(2)}")
    }

    private fun nothing(answer: Map<String, Any?>, status: String) {
        assertEquals(mapOf("classes" to emptyList<Any>(), "status" to status), answer)
        var out: Map<String, Any?>? = null
        intents.getClass(id(1)) { out = it }
        assertEquals(mapOf("error" to "not_found"), out)
    }

    @Test
    fun `a phone paired by an earlier version serves nothing until it knows its account, then fetches again`() {
        oldCache()
        launch(flush = false)
        // Before any answer: the ordinary state while no sync runs.
        nothing(list(), "waiting")
        assertEquals(listOf("Alpha"), titles(sync()))
        assertEquals("synced", list()["status"])
        assertEquals(Accounts.A, storedId())
        // The old cursor was not adopted: the list was asked for from the start, and only once the id was known.
        assertTrue(classCalls().first().path.contains("after=0"))
        assertEquals("/api/player/device", backend.sent.first().path)
        // The next start knows the id, so it serves the classes offline too.
        online = false
        launch()
        assertEquals(listOf("Alpha"), titles(list()))
    }

    @Test
    fun `offline before the id is known, nothing cached is served or stored, at any start, and the next sync asks again`() {
        oldCache()
        online = false
        repeat(2) {
            launch()
            nothing(list(), "waiting")
            nothing(sync(), "offline")
            nothing(sync(), "offline")
            assertTrue("only the device is asked for", classCalls().isEmpty())
            assertNull(storedId())
        }
        online = true
        assertEquals(listOf("Alpha"), titles(sync()))
        assertEquals(Accounts.A, storedId())
    }

    @Test
    fun `an older server, or a malformed id, is an unknown account, asked for again at each sync`() {
        val bad = listOf(null, "", "coach@example.test", Accounts.A.uppercase(), Accounts.A + "\n", 7.0, listOf(Accounts.A), "11111111-1111-1111-8111-111111111111")
        for (id in bad) {
            store.text = oldRecord
            device = FakeBackend.device(accountId = id)
            launch()
            repeat(2) {
                backend.sent.clear()
                nothing(sync(), "waiting")
                assertEquals("$id", listOf("GET /api/player/device"), backend.paths)
            }
            assertNull("$id", storedId())
            // The rest of the answer holds: the pairing stays, with its email and its device name.
            assertEquals("$id", PairingView.Paired("coach@example.test", "Pixel", false, null), pairing.view())
        }
        // The server is brought up to date while the app runs.
        device = FakeBackend.device()
        assertEquals(listOf("Alpha"), titles(sync()))
    }

    @Test
    fun `an id once stored stays when a later answer has none`() {
        launch()
        sync()
        for (id in listOf(null, "not-an-id")) {
            device = FakeBackend.device(accountId = id)
            launch()
            assertEquals(listOf("Alpha"), titles(list()))
            assertEquals("synced", sync()["status"])
            assertEquals(Accounts.A, storedId())
        }
    }

    @Test
    fun `another id for the same token wipes everything stored and is kept`() {
        launch()
        sync()
        device = FakeBackend.device(accountId = Accounts.B)
        launch(flush = false)
        assertEquals(listOf("Alpha"), titles(list()))
        // A sync of the first id is running when the answer comes: it writes nothing more.
        nothing(sync(), "waiting")
        assertEquals(Accounts.B, storedId())
        assertFalse(File(tmp.root, "classes/${id(1)}.json").exists())
        backend.sent.clear()
        assertEquals(listOf("Alpha"), titles(sync()))
        assertTrue("from the start", classCalls().first().path.contains("after=0"))
    }

    @Test
    fun `the app stopping anywhere in the wipe after another id leaves nothing of the first to serve`() {
        for (at in 0..3) {
            tmp.root.listFiles()!!.forEach { it.deleteRecursively() }
            store.text = oldRecord
            device = FakeBackend.device()
            launch()
            assertEquals(listOf("Alpha"), titles(sync()))
            device = FakeBackend.device(accountId = Accounts.B)
            var left = at
            delete = { if (left-- == 0) throw Stopped() else it.delete() }
            assertTrue(runCatching { launch() }.exceptionOrNull() is Stopped)
            delete = File::delete
            online = false
            launch()
            nothing(list(), "waiting")
            online = true
        }
    }

    @Test
    fun `an answer refused while asking for the id ends or pauses the pairing`() {
        // The start's own check finds no server, so the sync is the one that hears it.
        device = HttpAnswer.Unreachable
        launch()
        device = FakeBackend.error(401, "token_expired")
        assertEquals("expired", sync()["status"])
        nothing(list(), "expired")
        device = HttpAnswer.Unreachable
        launch()
        device = FakeBackend.error(401, "token_revoked")
        nothing(sync(), "unpaired")
        assertNull(store.text)
    }

    @Test
    fun `the app stopping anywhere in the switch from the old key leaves nothing to serve`() {
        var stops = 0
        for (at in 0..20) {
            tmp.root.listFiles()!!.forEach { it.deleteRecursively() }
            store.text = oldRecord
            oldCache()
            online = true
            var left = at
            delete = { if (left-- == 0) throw Stopped() else it.delete() }
            val stopped = runCatching {
                launch()
                list()
            }.exceptionOrNull() is Stopped
            // The id was kept before the first file went.
            assertEquals(Accounts.A, storedId())
            delete = File::delete
            online = false
            launch()
            nothing(list(), "waiting")
            online = true
            assertEquals(listOf("Alpha"), titles(sync()))
            assertTrue(classCalls().first().path.contains("after=0"))
            if (!stopped) break
            stops++
        }
        assertEquals("the class, its folder and the state file", 3, stops)
    }

    @Test
    fun `an id the store cannot keep is used for this run and learned again at the next start`() {
        store.saves = false
        launch()
        assertEquals(listOf("Alpha"), titles(sync()))
        assertEquals("the pairing is not lost", oldRecord, store.text)
        online = false
        launch()
        nothing(list(), "waiting")
        online = true
        store.saves = true
        assertEquals(listOf("Alpha"), titles(sync()))
        assertEquals(Accounts.A, storedId())
    }

    @Test
    fun `no answer to the page, no view and no record's words hold the id`() {
        launch()
        val said = listOf(CanonicalJson.write(sync()), CanonicalJson.write(list()), pairing.view().toString(), pairing.state.toString(), pairing.holder().toString())
        assertEquals(Accounts.A, pairing.holder()!!.accountId)
        for (words in said) assertFalse(words, words.contains(Accounts.A))
    }
}
