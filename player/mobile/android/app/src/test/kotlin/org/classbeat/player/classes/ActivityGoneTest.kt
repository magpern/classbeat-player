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
 * The activity destroyed while its sync or its pairing runs, and made anew in the same process (issue
 * #1137): what the first one asked for writes nothing when it is answered later. Two activities are two
 * sets of objects over one folder and one store, as on the phone.
 */
class ActivityGoneTest {
    private val work = HeldWork()

    @get:Rule
    val tmp = TemporaryFolder()

    private val tokenA = Secrets.token('A')
    private val tokenB = Secrets.token('C')
    private val alpha = doc("Alpha of A")
    private val bravo = doc("Bravo of B")
    private val store = FakeStore(text = PairingRecord(ORIGIN, tokenA, "coach@example.test", Accounts.A).text())

    /** One activity's objects. Each has its own backend, so a test answers its calls when it wants. */
    private inner class Activity {
        val backend = FakeBackend()
        val fake = FakePorts()
        val cache = FileClassCache(tmp.root, TestDisk())
        val ports = object : PairingPorts by fake {
            override fun forgetCache() = work.forget(cache)
        }
        val pairing = PairingService(ORIGIN, false, "1.0.0", backend, store, ports)
        val intents = InstructorIntents(pairing, work.watch(cache), work, ClassSync(backend, work.watch(cache), work, pairing::credential, pairing::refused, pairing::checked))
        val answers = mutableListOf<Map<String, Any?>?>()

        init {
            backend.route = ::route
            pairing.load()
        }

        fun sync() = intents.syncNow { answers += it }

        fun titles(): List<Any?> {
            var out: Map<String, Any?>? = null
            intents.listClasses { out = it }
            return (out!!["classes"] as List<*>).map { (it as Map<*, *>)["title"] }
        }

        fun pairAsB() {
            pairing.unpair()
            pairing.begin()
            backend.flush()
            fake.fireNext()
            backend.flush()
            assertEquals(tokenB, pairing.credential()!!.token)
        }
    }

    private fun route(r: BackendRequest): HttpAnswer = when {
        r.path == "/api/pairing/start" -> FakeBackend.started()
        // The same email as the first account's: only the id tells them apart.
        r.path == "/api/pairing/token" -> FakeBackend.token(tokenB, "coach@example.test", Accounts.B)
        r.path == "/api/player/device" -> FakeBackend.device(accountId = if (r.token == tokenA) Accounts.A else Accounts.B)
        r.path.contains("after=0") && r.token == tokenA -> page(4, false, change(id(1), 2, alpha))
        r.path.contains("after=0") -> page(9, false, change(id(3), 9, bravo))
        r.path.contains("after=") -> page(Regex("after=(\\d+)").find(r.path)!!.groupValues[1].toLong(), false)
        r.path.endsWith(id(1)) -> classAnswer(id(1), alpha)
        else -> classAnswer(id(3), bravo)
    }

    /** Every file under the folder, with its text: what a write would change. */
    private fun files() = tmp.root.walkTopDown().filter(File::isFile).associate { it.name to it.readText() }

    @Test
    fun `a sync stops with its activity, writes nothing more and asks for nothing more`() {
        val first = Activity()
        first.sync()
        first.intents.close()
        val before = files()
        val asked = first.backend.sent.size
        first.backend.flush()
        assertEquals(before, files())
        assertEquals("nothing more is asked for", asked, first.backend.sent.size)
        assertTrue("the page that asked is gone", first.answers.isEmpty())
        first.sync()
        assertEquals(asked, first.backend.sent.size)
    }

    @Test
    fun `an activity made anew during a sync starts its own, and the first one's answers change nothing`() {
        val first = Activity()
        first.sync()
        first.intents.close()
        val second = Activity()
        second.sync()
        second.backend.flush()
        assertEquals(listOf("Alpha of A"), second.titles())
        val before = files()
        first.backend.flush()
        assertEquals(before, files())
        assertEquals("synced", second.answers.single()!!["status"])
    }

    @Test
    fun `the first activity's sync stores nothing for the account paired in the second`() {
        val first = Activity()
        first.sync()
        first.intents.close()
        val second = Activity()
        second.pairAsB()
        second.sync()
        second.backend.flush()
        val before = files()
        val kept = store.text
        first.backend.flush()
        assertEquals(before, files())
        assertEquals(kept, store.text)
        assertEquals(listOf("Bravo of B"), second.titles())
        // Nothing the first one is still asked for binds, reads or wipes the cache either.
        assertEquals(emptyList<Any?>(), first.titles())
        assertEquals(listOf("Bravo of B"), second.titles())
    }

    @Test
    fun `a write for an account the cache is not bound to is refused, and the sync ends`() {
        // The second line of defence, without close(): the first sync still runs when the cache is B's.
        val outs = mutableListOf<ClassSync.Outcome>()
        val cache = FileClassCache(tmp.root, TestDisk())
        val record = PairingRecord(ORIGIN, tokenA, null, Accounts.A)
        val backend = FakeBackend().also { it.route = ::route }
        ClassSync(backend, work.watch(cache), work, { record }, {}, { _, _ -> }).run { outs += it }
        FileClassCache(tmp.root, TestDisk()).bind(Accounts.B)
        val before = files()
        backend.flush()
        assertEquals(listOf(ClassSync.Outcome.SUPERSEDED), outs)
        assertEquals(before, files())
    }

    @Test
    fun `the first activity's pairing neither ends nor overwrites the one made in the second`() {
        // Its device check is unanswered when it goes; the answer would forget the pairing, or keep an id.
        for (answer in listOf(FakeBackend.error(401, "token_revoked"), FakeBackend.device(accountId = Accounts.B))) {
            store.text = PairingRecord(ORIGIN, tokenA, "coach@example.test", Accounts.A).text()
            var forgotten = 0
            val held = FakeBackend().also { it.route = { answer } }
            val old = PairingService(ORIGIN, false, "1.0.0", held, store, Activity().ports)
            old.forgotten = { forgotten++ }
            old.load()
            old.close()
            val second = Activity()
            second.pairAsB()
            val kept = store.text
            val before = files()
            held.flush()
            assertEquals(kept, store.text)
            assertEquals(before, files())
            assertEquals(0, forgotten)
        }
    }

    @Test
    fun `a token that arrives after the activity is gone is given back, never kept`() {
        store.text = null
        val first = Activity()
        first.pairing.begin()
        first.backend.flush()
        first.fake.fireNext()
        // The poll is out when the activity goes.
        first.intents.close()
        first.backend.flush()
        assertNull(store.text)
        assertTrue(store.saved.isEmpty())
        val last = first.backend.sent.last()
        assertEquals("DELETE /api/player/device" to tokenB, "${last.method} ${last.path}" to last.token)
        // And a poll that is due later is not made.
        val asked = first.backend.sent.size
        while (first.fake.timers.isNotEmpty()) first.fake.fireNext()
        assertEquals(asked, first.backend.sent.size)
        assertFalse(first.pairing.credential() != null)
    }

    @Test
    fun `the activity closes the classes when it is destroyed, before anything else of it goes`() {
        // The one step no JVM test can run: MainActivity needs a real web view.
        val source = File("src/main/kotlin/org/classbeat/player/MainActivity.kt").readText()
        val destroy = source.substringAfter("override fun onDestroy() {").substringBefore("\n    }")
        assertEquals("classes?.close()", destroy.trim().lines().first().trim())
        assertTrue(source.contains("classes = intents\n"))
    }

    /** What closes the mode when the activity goes, and is not there in these sources: a check no JVM test can run. */
    private fun modeLeftOpen(activity: String, controller: String): List<String> {
        fun body(source: String, head: String) = source.substringAfter("$head {\n", "").substringBefore("\n    }").lines().map { it.trim() }
        fun one(source: String, what: String) = Regex(what).findAll(source).count() == 1
        return listOfNotNull(
            "MainActivity makes one controller and one holder, and starts the controller once".takeUnless {
                listOf("\\bModeController\\(", "\\bModeHolder\\(", "\\bcontroller\\.start\\(").all { one(activity, it) }
            },
            "MainActivity keeps its controller, before it starts it, and no other".takeUnless {
                activity.contains("\n        modes = controller\n        controller.start(holder, ") && one(activity, "\\bmodes\\s*=(?!=)")
            },
            "MainActivity.onDestroy ends every part".takeUnless {
                body(activity, "    override fun onDestroy()") ==
                    listOf("classes?.close()", "classes = null", "modes?.destroyed()", "rider?.drop()", "rider = null", "live = null", "super.onDestroy()")
            },
            "ModeController.start keeps the holder, and no other".takeUnless {
                controller.contains(", rider: RiderBridge) {\n        this.holder = holder\n") && one(controller, "\\bholder\\s*=(?!=)")
            },
            "ModeController.destroyed closes the holder".takeUnless {
                body(controller, "    fun destroyed()") == listOf("if (::holder.isInitialized) holder.close()", "externalDisplay.stop()")
            },
        )
    }

    @Test
    fun `the activity closes the mode when it is destroyed, so a drop still running opens nothing`() {
        // What a closed holder does is in ModeStartTest.
        val activity = File("src/main/kotlin/org/classbeat/player/MainActivity.kt").readText()
        val controller = File("src/main/kotlin/org/classbeat/player/mode/ModeController.kt").readText()
        assertEquals(emptyList<String>(), modeLeftOpen(activity, controller))
        // Each step taken out, or not certain to run, fails, and so does a second controller, holder or start.
        for ((from, to) in listOf(
            "        modes?.destroyed()\n" to "", "        modes?.destroyed()\n" to "        // modes?.destroyed()\n",
            "        modes?.destroyed()\n" to "        if (isFinishing) modes?.destroyed()\n", "        classes = null\n" to "        classes = null\n        if (!isFinishing) return\n",
            "        modes = controller\n" to "", "        modes?.stopped()\n" to "        modes?.stopped()\n        modes = null\n",
            "        pairing.load()\n" to "        pairing.load()\n        ModeController(this, lockPrompt)\n",
            "        pairing.load()\n" to "        pairing.load()\n        ModeHolder(store, device, controller, parts)\n",
            "        pairing.load()\n" to "        pairing.load()\n        controller.start(other, locked, webView, given, bridge)\n",
        )) {
            assertEquals(from, 2, activity.split(from).size)
            assertEquals("$from -> $to", 1, modeLeftOpen(activity.replace(from, to), controller).size)
        }
        for ((from, to) in listOf(
            "        if (::holder.isInitialized) holder.close()\n" to "", "        if (::holder.isInitialized) holder.close()\n" to "        // holder.close()\n",
            "        this.holder = holder\n" to "", "        this.locked = locked\n" to "        this.locked = locked\n        this.holder = other\n",
        )) {
            assertEquals(from, 2, controller.split(from).size)
            assertEquals("$from -> $to", 1, modeLeftOpen(activity, controller.replace(from, to)).size)
        }
    }
}
