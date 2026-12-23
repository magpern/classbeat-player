package org.classbeat.player.classes

import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.fake.Accounts
import org.classbeat.player.fake.FakeBackend
import org.classbeat.player.fake.FakeClasses.doc
import org.classbeat.player.fake.FakeClasses.hash
import org.classbeat.player.fake.FakeClasses.id
import org.classbeat.player.fake.FakePorts
import org.classbeat.player.fake.FakeStore
import org.classbeat.player.fake.Secrets
import org.classbeat.player.fake.TestDisk
import org.classbeat.player.pairing.PairingRecord
import org.classbeat.player.pairing.PairingService
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * How long a large class list takes (issue #1215), printed for whoever reads it and never asserted: 200
 * classes of 45 KB. What matters to a person is how long the main thread stands still. This is a computer,
 * not a phone: only the two figures against each other say something.
 */
class ShownListTimeTest {
    @get:Rule
    val tmp = TemporaryFolder()

    /** A class of about 45 KB with the shape of a real one: many small songs with numbers and words. */
    private fun large() = doc("Large") + ("songs" to List(430) {
        mapOf("title" to "Song number $it", "artist" to "An artist", "at_ms" to it * 8_250.5, "cues" to listOf(mapOf("watts" to 180.0 + it, "text" to "Hold on")))
    })

    @Test
    fun `the time for two hundred classes is printed`() {
        val text = CanonicalJson.write(large())
        val cache = FileClassCache(tmp.root, TestDisk())
        cache.bind(Accounts.A)
        for (n in 1..200) cache.put(Accounts.A, id(n), hash(large()), text)
        // As an app version from before the row files leaves the folder: the first list below writes them.
        File(tmp.root, "classes").listFiles()!!.filter { it.name.endsWith(".row") }.forEach { it.delete() }
        val backend = FakeBackend()
        val store = FakeStore(text = PairingRecord(FakeBackend.ORIGIN, Secrets.token(), null, Accounts.A).text())
        val pairing = PairingService(FakeBackend.ORIGIN, false, "1.0.0", backend, store, FakePorts()).also { it.load() }
        val main = LinkedBlockingQueue<Runnable>()
        val work = ClassQueue(main::add)
        val intents = InstructorIntents(pairing, cache, work, ClassSync(backend, cache, work, pairing::credential, pairing::refused, pairing::checked))

        // The first reads every class in full. The JVM has not compiled the code yet, so the last is the one to read.
        for (kind in listOf("the first list", "the second list", "the third list")) {
            var list: Map<String, Any?>? = null
            val asked = System.nanoTime()
            intents.listClasses { list = it }
            val left = System.nanoTime()
            val answer = checkNotNull(main.poll(600, TimeUnit.SECONDS)) { "it hangs" }
            val back = System.nanoTime()
            answer.run()
            val end = System.nanoTime()
            assertEquals(200, (list!!["classes"] as List<*>).size)
            val still = maxOf(left - asked, end - back) / 1000
            println("class list time, $kind: 200 classes of ${text.length} bytes, main thread still for $still us, answered after ${(end - asked) / 1_000_000} ms")
        }
    }
}
