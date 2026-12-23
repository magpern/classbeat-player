package org.classbeat.player.classes

import org.classbeat.player.backend.BackendRequest
import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.HttpAnswer
import org.classbeat.player.backend.TooLong
import org.classbeat.player.classes.ClassCache.Saved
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
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * Every class this phone holds has a row, or the list says that it is incomplete (issue #1197), and a
 * file that cannot be read is never left out silently (issue #1179): on the real file cache, through
 * `listClasses`. A folder in a file's place stands for one that is there and cannot be read.
 */
class EveryClassTest {
    private val work = HeldWork()

    @get:Rule
    val tmp = TemporaryFolder()

    private val store = FakeStore(text = PairingRecord(ORIGIN, Secrets.token(), "coach@example.test", Accounts.A).text())
    private val bravo = doc("Bravo")
    private val backend = FakeBackend()
    private lateinit var cache: FileClassCache
    private lateinit var intents: InstructorIntents
    private val folder get() = File(tmp.root, "classes")

    @Before
    fun launch() {
        cache = FileClassCache(tmp.root, TestDisk())
        val ports = object : PairingPorts by FakePorts() {
            override fun forgetCache() = work.forget(cache)
        }
        val pairing = PairingService(ORIGIN, false, "1.0.0", backend, store, ports)
        intents = InstructorIntents(pairing, work.watch(cache), work, ClassSync(backend, work.watch(cache), work, pairing::credential, pairing::refused, pairing::checked))
        pairing.load()
        backend.flush()
        cache.bind(Accounts.A)
    }

    private fun list(): Map<String, Any?> {
        var out: Map<String, Any?>? = null
        intents.listClasses { out = it }
        return checkNotNull(out) { "the list was refused" }
    }

    private fun sync(): Map<String, Any?> {
        var out: Map<String, Any?>? = null
        intents.syncNow { out = it }
        backend.flush()
        return out!!
    }

    private fun rows(list: Map<String, Any?>) = (list["classes"] as List<*>).map { it as Map<*, *> }

    private fun ids(list: Map<String, Any?>) = rows(list).map { it["id"] }

    private fun hold(n: Int, doc: Any?) = cache.put(Accounts.A, id(n), FakeClasses.hash(doc), CanonicalJson.write(doc))

    private fun unreadable(n: Int) = File(folder, "${id(n)}.json").run { delete(); check(mkdirs()) }

    private fun damaged(n: Int) = File(folder, "${id(n)}.json").apply { parentFile!!.mkdirs() }.writeText("{\"class\":")

    /** The rule: [id]'s class has a row the page takes, or the list is incomplete; never both for one with no marker. */
    private fun accounted(label: String, n: Int, list: Map<String, Any?>) {
        val row = rows(list).singleOrNull { it["id"] == id(n) }
        assertEquals(label, if (row == null) true else null, list["incomplete"])
        if (row == null) return
        // What the page's strict reader asks of a row (modes/classes.ts): one that breaks it drops the whole list.
        assertTrue(label, (row["title"] as String).isNotEmpty())
        assertTrue(label, row["minutes"] as Long in 0..9_007_199_254_740_991)
    }

    private val full = doc("Alpha") + mapOf("format_version" to "1.4")

    /** [doc] with every value in it, one at a time, left out or made something else, with where that was. */
    private fun changed(doc: Any?, at: String = ""): List<Pair<String, Any?>> {
        val wrong = listOf(null, true, "", "rowing", -1.0, 1e300, 1e12, emptyList<Any>(), emptyMap<String, Any>(), "2.0")
        val here = wrong.map { "$at = $it" to it }
        val map = doc as? Map<*, *> ?: return here
        val within = map.keys.flatMap { key ->
            val without = listOf("$at/$key left out" to map - key)
            without + changed(map[key], "$at/$key").map { (label, value) -> label to map + (key to value) }
        }
        return if (at.isEmpty()) within + ("= {}" to emptyMap<String, Any>()) else here + within
    }

    @Test
    fun `whatever a stored document lacks or has wrong, its class has a row or the list the cue`() {
        hold(2, bravo)
        var without = 0
        for ((label, document) in changed(full) + listOf("not a class" to mapOf("n" to 1.0))) {
            hold(1, document)
            val list = list()
            assertTrue(label, id(2) in ids(list))
            accounted(label, 1, list)
            if (list["incomplete"] == true) without++
        }
        assertTrue("the table reaches documents with no row", without > 20)
        // The issue's two: a sport this app does not know, and JSON that is no class.
        for (document in listOf(doc("Alpha", sport = "rowing"), mapOf("n" to 1.0))) {
            hold(1, document)
            assertEquals(mapOf("status" to "waiting", "incomplete" to true), list() - "classes")
            assertEquals(listOf(id(2)), ids(list()))
        }
    }

    @Test
    fun `a class of a format this app does not know is listed as needing a newer player, as on the desktop`() {
        val told = mapOf("class" to mapOf("title" to "Alpha", "length_ms" to 2_700_000.0, "sport" to "rowing"))
        for ((document, title, minutes) in listOf(
            Triple(told + ("format_version" to "2.0"), "Alpha", 45L),
            Triple(mapOf("format_version" to "11.3", "class" to mapOf("title" to "", "length_ms" to -1.0)), "Untitled class", 0L),
            Triple(mapOf("format_version" to "0.9"), "Untitled class", 0L),
        )) {
            hold(1, document)
            val list = list()
            assertEquals(mapOf("id" to id(1), "title" to title, "minutes" to minutes, "songs" to 0, "needsNewer" to true), rows(list).single())
            assertNull(list["incomplete"])
        }
        // Major 1 is known, whatever its minor, and what is not a version says nothing.
        for (version in listOf("1.99", "01.0", "2", "two.0", "2.0\n")) {
            hold(1, full + ("format_version" to version))
            assertFalse(version, "needsNewer" in rows(list()).single())
        }
    }

    @Test
    fun `every kind of class file, with a marker or without, has a row or the cue, and so has every marker alone`() {
        hold(2, bravo)
        // One case for each kind there is: a new kind does not compile until it is given one here.
        val kinds = listOf(Saved.Whole("", null), Saved.Damaged, Saved.Unread)
        for (kind in kinds) for (marked in listOf(false, true)) {
            when (kind) {
                is Saved.Whole -> hold(1, full)
                Saved.Damaged -> damaged(1)
                Saved.Unread -> unreadable(1)
            }
            cache.commit(Accounts.A, 5, if (marked) setOf(id(1)) else emptySet())
            val list = list()
            accounted("${kind::class.simpleName} marked=$marked", 1, list)
            assertEquals(kind is Saved.Whole, id(1) in ids(list))
            assertEquals(if (marked && kind is Saved.Whole) true else null, rows(list).first()["notUpdated"])
            cache.remove(Accounts.A, id(1))
        }
        cache.commit(Accounts.A, 5, setOf(id(1)))
        accounted("a marker with no file", 1, list())
        assertEquals("every kind", kinds.map { it::class }.toSet(), Saved::class.java.declaredClasses.map { it.kotlin }.toSet())
    }

    @Test
    fun `whatever the server answers for a listed class, it has a row or the cue`() {
        val whole = classAnswer(id(1), full)
        val answers = listOf(
            whole, classAnswer(id(1), full, FakeClasses.hash(bravo)), classAnswer(id(1), doc("Alpha", sport = "rowing")), classAnswer(id(1), mapOf("n" to 1.0)),
            FakeBackend.ok(TooLong), FakeBackend.ok(null), FakeBackend.ok("text"), FakeBackend.status(500), FakeBackend.status(503), FakeBackend.status(400), FakeBackend.error(404, "other"),
        )
        for (older in listOf(false, true)) for (answer in answers) {
            cache.clear()
            cache.bind(Accounts.A)
            if (older) hold(1, doc("Older"))
            backend.route = { r: BackendRequest ->
                when {
                    r.path.contains("after=") -> page(5, false, change(id(1), 3, full), change(id(2), 5, bravo))
                    r.path.endsWith(id(1)) -> answer
                    else -> classAnswer(id(2), bravo)
                }
            }
            val label = "$answer older=$older"
            val list = sync()
            accounted(label, 1, list)
            assertTrue("$label: the other class", id(2) in ids(list))
            val readable = (answer as HttpAnswer.Http).let { it.status == 200 && (it.body == TooLong || it.body is Map<*, *>) }
            assertEquals(label, if (readable) "synced" else "waiting", list["status"])
            assertFalse(label, CanonicalJson.write(list).contains("rowing"))
        }
    }

    private val plate = mapOf("classes" to emptyList<Any>(), "status" to "unavailable")

    @Test
    fun `some files that cannot be read leave the other rows with the cue, all of them are the plate, and nothing is deleted`() {
        hold(1, full)
        hold(2, bravo)
        unreadable(1)
        assertEquals(listOf(id(2)), ids(list()))
        assertEquals(mapOf("status" to "waiting", "incomplete" to true), list() - "classes")
        unreadable(2)
        // Markers or none: the plate stands alone.
        for (skipped in listOf(emptySet(), setOf(id(1), id(7)))) {
            cache.commit(Accounts.A, 5, skipped)
            assertEquals(plate, list())
        }
        assertTrue(File(folder, "${id(1)}.json").exists() && File(folder, "${id(2)}.json").exists())
        // A read that works, also after a failed one, shows the list and the status it has by then.
        File(folder, "${id(1)}.json").delete()
        hold(1, full)
        assertEquals(listOf(id(1)), ids(list()))
        assertEquals("waiting", list()["status"])
    }

    @Test
    fun `a damaged file was read, so with none to list it is the cue and not the plate`() {
        damaged(1)
        assertEquals(mapOf("classes" to emptyList<Any>(), "status" to "waiting", "incomplete" to true), list())
        unreadable(2)
        assertEquals(mapOf("classes" to emptyList<Any>(), "status" to "waiting", "incomplete" to true), list())
        assertEquals("not damaged, so not asked for", mapOf(id(1) to null), cache.held())
    }

    @Test
    fun `a class folder or a state file that is there and cannot be read is the plate, none at all is an empty list`() {
        assertEquals(mapOf("classes" to emptyList<Any>(), "status" to "waiting"), list())
        folder.deleteRecursively()
        folder.writeText("in its place")
        assertEquals(plate, list())
        assertTrue(folder.isFile)
        check(folder.delete())
        hold(1, full)
        val state = File(tmp.root, "cursor")
        val text = state.readText()
        state.delete()
        state.mkdirs()
        assertEquals(plate, list())
        state.delete()
        state.writeText(text)
        assertEquals(listOf(id(1)), ids(list()))
    }

    @Test
    fun `a file that cannot be read is not asked for by a sync with nothing new, and its cue goes when it can be read`() {
        hold(1, full)
        hold(2, bravo)
        val text = File(folder, "${id(1)}.json").readText()
        unreadable(1)
        backend.route = { page(5, false) }
        backend.sent.clear()
        val list = sync()
        assertEquals("synced", list["status"])
        assertEquals(true, list["incomplete"])
        assertEquals(1, backend.sent.size)
        assertEquals("no marker", emptySet<String>(), cache.skipped())
        File(folder, "${id(1)}.json").run { delete(); writeText(text) }
        assertNull(list()["incomplete"])
        assertEquals(2, rows(list()).size)
    }

    @Test
    fun `a class the server no longer lists goes also when its file cannot be read then, and never comes back`() {
        val resync = HttpAnswer.Http(409, mapOf("error" to "resync_required", "cursor" to 0.0), null)
        val full = page(5, false, change(id(2), 3, bravo))
        // By a full sync that does not list it, or by its removal; with a marker or without; beside another class or alone.
        for (bySync in listOf(true, false)) for (marked in listOf(false, true)) for (alone in listOf(false, true)) {
            cache.clear()
            cache.bind(Accounts.A)
            hold(1, this.full)
            if (!alone) hold(2, bravo)
            unreadable(1)
            cache.commit(Accounts.A, 9, if (marked) setOf(id(1)) else emptySet())
            backend.route = { r: BackendRequest ->
                when {
                    r.path.contains("after=9") -> if (bySync) resync else page(10, false, change(id(1), 10))
                    r.path.contains("after=0") -> if (alone) page(5, false) else full
                    else -> page(if (bySync) 5 else 10, false)
                }
            }
            val label = "bySync=$bySync marked=$marked alone=$alone"
            val list = sync()
            val left = if (alone) emptyList() else listOf(id(2))
            assertEquals(label, mapOf("status" to "synced"), list - "classes")
            assertEquals(label, left, ids(list))
            assertFalse(label, File(folder, "${id(1)}.json").exists())
            assertEquals(label, left, ids(sync()))
        }
    }

    @Test
    fun `a row names the class's source as its document does, also one this app does not know, and a newer format's none`() {
        for (source in listOf("none", "local", "tomorrow's source")) {
            hold(1, doc("Alpha", source = source))
            assertEquals(source, rows(list()).single()["source"])
            assertFalse("needsNewer" in rows(list()).single())
        }
        hold(1, doc("Alpha", source = "local") + mapOf("format_version" to "2.0"))
        assertFalse("source" in rows(list()).single())
    }
}
