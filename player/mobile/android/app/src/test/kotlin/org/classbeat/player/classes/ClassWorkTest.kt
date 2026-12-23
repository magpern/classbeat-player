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
import org.classbeat.player.fake.FakeClasses.hash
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * What changes while the classes are being read or stored (issue #1215), as iOS's ClassWorkTests: the phone
 * unpaired, paired again, or its activity gone, before the work is done and between the work and its answer.
 * Nothing of an earlier account is ever given, a page that is gone is not answered, and no write comes after
 * a wipe. The real pairing, sync, intents and file cache, over a fake backend and work held by hand.
 */
class ClassWorkTest {
    @get:Rule
    val tmp = TemporaryFolder()

    /** Before the work is done, or once it is done and not yet answered. */
    private enum class When { BEFORE, BETWEEN }

    private enum class Change { UNPAIRED, REVOKED, OTHER_ACCOUNT, SAME_ACCOUNT, ANOTHER_ID }

    private val tokenA = Secrets.token('A')
    private val tokenB = Secrets.token('C')
    private val alpha = doc("Alpha of A")
    private val bravo = doc("Bravo of B")
    private val notFound = mapOf("error" to "not_found")
    private var approves = Accounts.B
    private var work = HeldWork()

    /** What the cache is asked, and by whom it is wiped, in order. */
    private val asked = mutableListOf<String>()

    /** One activity's objects over the one folder and the process's one queue. */
    private inner class Activity(private val store: FakeStore) {
        val backend = FakeBackend()
        val fake = FakePorts()
        val cache = FileClassCache(tmp.root, TestDisk())
        private val seen = object : ClassCache by cache {
            override fun bind(account: String) = cache.bind(account).also { asked += "bind" }

            override fun eachSaved(visit: (String, ClassCache.Saved) -> Unit) = cache.eachSaved { id, saved ->
                asked += "read"
                visit(id, saved)
            }
        }
        val ports = object : PairingPorts by fake {
            override fun forgetCache() = work.forget(cache)
        }
        val pairing = PairingService(ORIGIN, false, "1.0.0", backend, store, ports)
        val intents = InstructorIntents(pairing, work.watch(seen), work, ClassSync(backend, work.watch(cache), work, pairing::credential, pairing::refused, pairing::checked))

        init {
            backend.route = ::route
            pairing.load()
            backend.flush()
        }

        fun pair() {
            pairing.begin()
            backend.flush()
            fake.fireNext()
            backend.flush()
            assertEquals(tokenB, pairing.credential()!!.token)
        }

        fun list() = answers { intents.listClasses(it) }.single()!!

        /** Syncs with nothing held, and gives the list it ends with. */
        fun sync() = answers {
            intents.syncNow(it)
            backend.flush()
        }.single()!!

        private fun answers(ask: (Reply) -> Unit) = mutableListOf<Map<String, Any?>?>().also { all -> ask { all += it } }

        fun change(change: Change) {
            approves = if (change == Change.SAME_ACCOUNT) Accounts.A else Accounts.B
            when (change) {
                // The backend names another account for the same pairing.
                Change.ANOTHER_ID -> pairing.checked(tokenA, PairingProtocol.Device.Ok("Phone", Accounts.B))
                Change.REVOKED -> pairing.refused(PairingProtocol.Refusal.GONE)
                else -> pairing.unpair()
            }
            if (change == Change.OTHER_ACCOUNT || change == Change.SAME_ACCOUNT) pair()
        }
    }

    private fun route(r: BackendRequest): HttpAnswer {
        val account = if (r.token == tokenA) Accounts.A else approves
        return when {
            r.path == "/api/pairing/start" -> FakeBackend.started()
            r.path == "/api/pairing/token" -> FakeBackend.token(tokenB, "coach@example.test", approves)
            r.path == "/api/player/device" -> FakeBackend.device(accountId = account)
            r.path.contains("after=0") && account == Accounts.A -> page(4, false, change(id(1), 2, alpha))
            r.path.contains("after=0") -> page(9, false, change(id(3), 9, bravo))
            r.path.contains("after=") -> page(Regex("after=(\\d+)").find(r.path)!!.groupValues[1].toLong(), false)
            r.path.endsWith(id(1)) -> classAnswer(id(1), alpha)
            else -> classAnswer(id(3), bravo)
        }
    }

    private fun titles(list: Map<String, Any?>?) = (list!!["classes"] as List<*>).map { (it as Map<*, *>)["title"] }

    private fun files() = tmp.root.walkTopDown().filter(File::isFile).associate { it.name to it.readText() }

    private fun record() = PairingRecord(ORIGIN, tokenA, "coach@example.test", Accounts.A)

    /** A phone paired as A, with A's class on it when [synced], whose work is held from now on. */
    private fun start(synced: Boolean = true): Activity {
        tmp.root.listFiles()!!.forEach { it.deleteRecursively() }
        work = HeldWork()
        val phone = Activity(FakeStore(text = record().text()))
        if (synced) assertEquals(listOf("Alpha of A"), titles(phone.sync()))
        asked.clear()
        work.holds = true
        return phone
    }

    /** Makes the change at [at], then does everything left. */
    private fun pass(at: When, change: () -> Unit) {
        if (at == When.BETWEEN) work.begin()
        change()
        work.finish()
    }

    /** Every moment with every change. */
    private fun each(check: (When, Change) -> Unit) = When.entries.forEach { at -> Change.entries.forEach { check(at, it) } }

    @Test
    fun `a list asked for before the pairing changed has nothing of the earlier one`() = each { at, change ->
        val phone = start()
        val lists = mutableListOf<Map<String, Any?>?>()
        phone.intents.listClasses { lists += it }
        assertTrue("never answered from inside the call", lists.isEmpty())
        pass(at) { phone.change(change) }
        val what = "$at $change"
        assertEquals(what, 1, lists.size)
        assertEquals(what, emptyList<Any?>(), titles(lists.single()))
        assertEquals(what, if (change == Change.UNPAIRED || change == Change.REVOKED) "unpaired" else "waiting", lists.single()!!["status"])
        assertNull(what, lists.single()!!["incomplete"])
        assertFalse(what, "${id(1)}.json" in files())
    }

    @Test
    fun `a class asked for before the pairing changed is not given`() = each { at, change ->
        val phone = start()
        val answers = mutableListOf<Map<String, Any?>?>()
        phone.intents.getClass(id(1)) { answers += it }
        pass(at) { phone.change(change) }
        assertEquals("$at $change", listOf(notFound), answers)
    }

    @Test
    fun `work whose pairing went before it started asks the cache nothing for that pairing`() {
        val phone = start()
        phone.intents.listClasses {}
        phone.intents.getClass(id(1)) {}
        phone.change(Change.UNPAIRED)
        work.finish()
        assertEquals(emptyList<String>(), asked)
    }

    @Test
    fun `a read whose pairing goes ends at the next file`() {
        val phone = start()
        for (n in 2..5) phone.cache.put(Accounts.A, id(n), hash(alpha), CanonicalJson.write(alpha))
        var files = 0
        val cache = object : ClassCache by phone.cache {
            override fun eachSaved(visit: (String, ClassCache.Saved) -> Unit) = phone.cache.eachSaved { id, saved ->
                // The phone is unpaired while the second file is being read.
                if (++files == 2) phone.pairing.unpair()
                visit(id, saved)
            }
        }
        val answers = mutableListOf<Map<String, Any?>?>()
        InstructorIntents(phone.pairing, cache, work, ClassSync(phone.backend, cache, work, { null }, {}, { _, _ -> })).listClasses { answers += it }
        work.finish()
        assertEquals(2, files)
        assertEquals(listOf(mapOf("classes" to emptyList<Any>(), "status" to "unpaired")), answers)
        assertTrue(files().isEmpty())
    }

    @Test
    fun `a list read for the earlier account is read anew for the one held now`() {
        val phone = start()
        val lists = mutableListOf<Map<String, Any?>?>()
        phone.intents.listClasses { lists += it }
        work.begin()
        phone.change(Change.OTHER_ACCOUNT)
        work.begin()
        // Its classes are here by the time of the answer: they are what is given.
        phone.cache.bind(Accounts.B)
        phone.cache.put(Accounts.B, id(3), hash(bravo), CanonicalJson.write(bravo))
        work.finish()
        assertEquals(listOf(listOf("Bravo of B")), lists.map(::titles))
    }

    @Test
    fun `an activity that is gone is not answered, and its work changes nothing`() {
        for (at in When.entries) {
            val phone = start()
            val before = files()
            phone.intents.listClasses { error("the page is gone: $at") }
            phone.intents.getClass(id(1)) { error("the page is gone: $at") }
            pass(at) { phone.intents.close() }
            assertEquals(before, files())
        }
    }

    /** Lets a sync go [steps] pieces of work far, with their answers and the backend's. */
    private fun Activity.advance(steps: Int) = repeat(steps) {
        work.begin()
        work.deliver()
        backend.flush()
    }

    @Test
    fun `a sync cut off at any piece of its work leaves nothing to the next pairing, of either account`() {
        for (at in When.entries) for (change in listOf(Change.OTHER_ACCOUNT, Change.SAME_ACCOUNT, Change.ANOTHER_ID)) for (steps in 0..4) {
            val phone = start(synced = false)
            val what = "$at $change after $steps"
            val words = mutableListOf<Any?>()
            phone.intents.syncNow { words += it!!["status"] }
            phone.advance(steps)
            pass(at) { phone.change(change) }
            phone.backend.flush()
            work.finish()
            assertFalse(what, "expired" in words)
            work.holds = false
            assertEquals(what, emptyList<Any?>(), titles(phone.list()))
            // By now the backend's word for the first token is the new account too.
            if (change == Change.ANOTHER_ID) continue
            val list = phone.sync()
            assertEquals(what, listOf(if (change == Change.SAME_ACCOUNT) "Alpha of A" else "Bravo of B"), titles(list))
            assertEquals(what, "synced", list["status"])
        }
    }

    @Test
    fun `an activity that goes during a sync stores only the piece under way, and the next one starts from it`() {
        for (at in When.entries) for (steps in 0..4) {
            val first = start(synced = false)
            var answers = 0
            first.intents.syncNow { answers++ }
            first.advance(steps)
            val told = answers
            if (at == When.BETWEEN) work.begin()
            first.intents.close()
            val before = files()
            first.advance(5)
            val what = "$at after $steps"
            assertEquals(what, before, files())
            assertEquals(what, told, answers)
            val second = Activity(FakeStore(text = record().text()))
            work.holds = false
            assertEquals(what, listOf("Alpha of A"), titles(second.sync()))
        }
    }

    @Test
    fun `a wipe asked for by an activity that is gone is done before the next one's first read`() {
        val first = start()
        first.change(Change.UNPAIRED)
        first.intents.close()
        val second = Activity(FakeStore(text = record().text()))
        val lists = mutableListOf<Map<String, Any?>?>()
        second.intents.listClasses { lists += it }
        assertTrue("nobody waited for it", "${id(1)}.json" in files())
        work.finish()
        assertEquals(listOf(emptyList<Any?>()), lists.map(::titles))
        assertFalse("${id(1)}.json" in files())
    }

    /** The app stopped once the token was deleted and before the wipe began: its store, and the next start's work. */
    private fun killedAfterUnpairing(): FakeStore {
        val store = FakeStore(text = record().text())
        start()
        Activity(store).pairing.unpair()
        // What was asked for and not begun is gone with the process.
        work = HeldWork().apply { holds = true }
        assertNull(store.text)
        assertTrue("${id(1)}.json" in files())
        return store
    }

    @Test
    fun `the app stopped just after unpairing removes the classes at its next start, off the main thread`() {
        val store = killedAfterUnpairing()
        val phone = Activity(store)
        assertTrue("the start does not wait for it", "${id(1)}.json" in files())
        val lists = mutableListOf<Map<String, Any?>?>()
        phone.intents.listClasses { lists += it }
        assertEquals(listOf<Any?>("unpaired"), lists.map { it!!["status"] })
        work.finish()
        assertTrue(files().isEmpty())
    }

    @Test
    fun `a start that cannot read its pairing removes nothing, and the next one has it all`() {
        start()
        val store = FakeStore(text = record().text()).apply { reads = false }
        val before = files()
        val phone = Activity(store)
        work.finish()
        assertEquals("unpaired", phone.list()["status"])
        assertEquals(before, files())
        store.reads = true
        val next = Activity(store)
        val lists = mutableListOf<Map<String, Any?>?>()
        next.intents.listClasses { lists += it }
        work.finish()
        assertEquals(listOf(listOf("Alpha of A")), lists.map(::titles))
        // Nor when it was deleted before, and the store cannot say so now.
        val ended = killedAfterUnpairing().apply { reads = false }
        Activity(ended)
        work.finish()
        assertEquals(before, files())
    }

    @Test
    fun `a pairing made while the start still wipes keeps all of its own, of either account`() {
        for (account in listOf(Accounts.A, Accounts.B)) for (at in When.entries) {
            val store = killedAfterUnpairing()
            approves = account
            val phone = Activity(store)
            val lists = mutableListOf<Map<String, Any?>?>()
            pass(at) {
                phone.pair()
                phone.intents.syncNow { lists += it }
            }
            repeat(8) {
                phone.backend.flush()
                work.finish()
            }
            val mine = listOf(if (account == Accounts.A) "Alpha of A" else "Bravo of B")
            assertEquals("$account $at", listOf(mine), lists.map(::titles))
            assertEquals("synced", lists.single()!!["status"])
            assertTrue("it began from nothing", phone.backend.sent.first { "after=" in it.path }.path.contains("after=0"))
            // The next start has a pairing, and wipes nothing.
            val next = Activity(store)
            work.finish()
            next.intents.listClasses { lists += it }
            work.finish()
            assertEquals(mine, titles(lists.last()))
        }
    }

    @Test
    fun `a list asked for at any point of a sync is not called up to date`() {
        for (steps in 0..3) {
            val phone = start(synced = false)
            val words = mutableListOf<String>()
            phone.intents.syncNow { words += "sync ${it!!["status"]}" }
            phone.advance(steps)
            assertEquals(emptyList<String>(), words)
            // Its answer comes after the sync's own last one when it is asked for last.
            phone.intents.listClasses { words += "list ${it!!["status"]}" }
            phone.advance(8)
            assertEquals("after $steps", setOf("list syncing", "sync synced"), words.toSet())
        }
    }

    @Test
    fun `a list asks for every class file once and for nothing else`() {
        val phone = start()
        phone.cache.put(Accounts.A, id(2), hash(bravo), CanonicalJson.write(bravo))
        var list: Map<String, Any?>? = null
        phone.intents.listClasses { list = it }
        work.finish()
        assertEquals(listOf("Alpha of A", "Bravo of B"), titles(list))
        assertEquals(listOf("bind", "read", "read"), asked)
    }
}
