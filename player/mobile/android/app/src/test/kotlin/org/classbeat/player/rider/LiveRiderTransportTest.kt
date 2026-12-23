package org.classbeat.player.rider

import java.io.File
import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.HttpAnswer
import org.classbeat.player.backend.Json
import org.classbeat.player.fake.FakeBackend
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Rider mode's real transport (issue #1171) under the real session, against the fake backend, a pipe
 * in memory and a clock moved by hand: joining, following, leaving, and every way a link is lost.
 */
class LiveRiderTransportTest {
    /** A pipe in memory: the test says what comes and reads what goes out. */
    private class FakePipe(private val starts: Boolean) : RiderPipe {
        lateinit var events: RiderPipe.Events
        val connecting get() = ::events.isInitialized
        val sent = mutableListOf<String>()
        var stops = 0

        override fun start(events: RiderPipe.Events): Boolean {
            this.events = events
            return starts
        }

        override fun transmit(text: String) {
            sent += text
        }

        override fun stop() {
            stops++
        }
    }

    private val token = "cbp_rdr_" + "Ab3_-".repeat(8) + "xyz"
    private val backend = FakeBackend().apply { route = { FakeBackend.ok(mapOf("riderToken" to token)) } }
    private val pipes = mutableListOf<FakePipe>()
    private var pipesStart = true
    private var time = 0
    private val timers = mutableListOf<Pair<Int, () -> Unit>>()
    private val transport = LiveRiderTransport(backend.origin, backend, { ms, run -> timers += time + ms to run }) { FakePipe(pipesStart).also { pipes += it } }
    private val session = RiderSession(transport)

    /** Every answer and event the page was given, written out, or "refused". */
    private val toPage = mutableListOf<String>()
    private val reply: RiderReply = { toPage += if (it == null) "refused" else CanonicalJson.write(it) }

    private fun example(path: String) = File("../../../../schema/live/v1/examples/$path").readText()

    private val hostIn = example("welcome-rider/valid/host-in.json")
    private val connected = example("host-status/valid/connected.json")
    private val openedEvent = """{"kind":"opened"}"""

    private fun closed(code: Int) = """{"code":$code,"kind":"closed"}"""

    /** Time goes on; what was due runs, in order. */
    private fun pass(ms: Int) {
        val until = time + ms
        while (true) {
            val next = timers.filter { it.first <= until }.minByOrNull { it.first } ?: break
            timers.remove(next)
            time = next.first
            next.second()
        }
        time = until
    }

    private fun join() {
        session.join("KXPD-RMTB", "Sam", reply)
        backend.flush()
        assertTrue(session.joined)
    }

    /** Opens a link and connects it. */
    private fun link(): FakePipe {
        session.open(reply)
        return pipes.last().also { it.events.up() }
    }

    /** The events the page was given since the last time, with those that waited. */
    private fun events(): List<String> {
        for (i in 0..RiderSession.MAX_QUEUED) {
            session.receive(reply)
            if (toPage.last() == "refused") break
        }
        return toPage.filter { "\"kind\":" in it }.also { toPage.clear() }
    }

    @Test
    fun `a join is the contract's one call, and nothing connects before the page asks`() {
        session.join("KXPD-RMTB", "Sam", reply)
        assertEquals("answered only when the backend has", emptyList<String>(), toPage)
        backend.flush()
        assertEquals(listOf("""{"result":"joined"}"""), toPage)
        val r = backend.sent.single()
        val body = Json.parse(example("join-request/valid/code-and-nickname.json")) as Map<*, *>
        assertEquals("POST /api/live/join", "${r.method} ${r.path}")
        assertEquals(body.keys, r.body!!.keys)
        assertEquals(mapOf("session" to "KXPD-RMTB", "nickname" to "Sam"), r.body)
        assertEquals(null, r.token)
        assertEquals(0, pipes.size)
    }

    @Test
    fun `a join refused or unreachable joins nothing`() {
        for (answer in listOf(FakeBackend.error(403, "cannot_join"), HttpAnswer.Unreachable)) {
            backend.route = { answer }
            session.join("KXPD-RMTB", "Sam", reply)
            backend.flush()
        }
        assertEquals(listOf("""{"body":{"error":"cannot_join"},"result":"answer","status":403}""", """{"result":"unreachable"}"""), toPage)
        assertFalse(session.joined)
    }

    @Test
    fun `a rider follows a class to its end, and hello is all that goes out`() {
        join()
        session.open(reply)
        val pipe = pipes.single()
        assertEquals("nothing goes out before it is connected", emptyList<String>(), pipe.sent)
        repeat(2) { pipe.events.up() }
        assertEquals(listOf(RiderSession.hello(token)), pipe.sent)
        val frames = listOf(hostIn, connected, example("rider-state/valid/running-three-coming.json"), example("ended/valid/host-ended.json"))
        for (frame in frames) pipe.events.came(frame)
        val read = events().map { Json.parse(it) as Map<*, *> }
        assertEquals(listOf("opened", "frame", "frame", "frame", "frame"), read.map { it["kind"] })
        assertEquals(frames, read.mapNotNull { it["text"] })
        assertEquals(1, pipe.sent.size)
        assertFalse("the token went with the class", session.joined)
        assertEquals(1, pipe.stops)
    }

    @Test
    fun `a message that is malformed or not for a rider never reaches the page, and does not end the link`() {
        join()
        val pipe = link()
        val long = "x".repeat(RiderSession.MAX_FRAME_CHARS)
        val bad = listOf(
            null, "", "x", "null", "[]", "{", """{"v":1}""", """{"type":"ended"}""", """{"v":2,"type":"ended","reason":"host_ended"}""",
            """{"v":1,"type":"welcome","role":"host"}""", """{"v":1,"type":"host_status","connected":true,"pad":"$long"}""",
        )
        for (text in bad + listOf("rider-joined", "rider-left", "companion-state", "join-code", "ack", "command-forwarded").flatMap { dir ->
            File("../../../../schema/live/v1/examples/$dir/valid").listFiles()!!.map { it.readText() }
        }) pipe.events.came(text)
        assertEquals(listOf(openedEvent), events())
        assertTrue(session.joined)
        assertEquals(0, pipe.stops)
    }

    @Test
    fun `leaving closes the connection, also while it still connects, and nothing is heard after it`() {
        for (up in listOf(true, false)) {
            join()
            val pipe = if (up) link() else session.open(reply).let { pipes.last() }
            session.leave(reply)
            assertEquals(1, pipe.stops)
            assertFalse(session.joined)
            pipe.events.up()
            pipe.events.came(connected)
            pipe.events.over(4403)
            pass(60_000)
            assertEquals(emptyList<String>(), events())
            assertEquals(if (up) 1 else 0, pipe.sent.size)
        }
    }

    @Test
    fun `a lost connection keeps the token, and the next one says hello again`() {
        join()
        val first = link()
        first.events.over(0)
        assertEquals(listOf(openedEvent, closed(1006)), events())
        assertTrue(session.joined)
        assertEquals(1, first.stops)
        val second = link()
        assertNotSame(first, second)
        assertEquals(listOf(RiderSession.hello(token)), second.sent)
        first.events.over(4401)
        assertEquals("the first one's late words go nowhere", listOf(openedEvent), events())
        assertTrue(session.joined)
    }

    @Test
    fun `a close code is passed on, and a final one ends the class`() {
        for ((code, told, stays) in listOf(Triple(1009, 1009, true), Triple(999, 1006, true), Triple(5000, 1006, true), Triple(4401, 4401, false), Triple(4403, 4403, false), Triple(4409, 4409, false))) {
            if (!session.joined) join()
            val pipe = link()
            pipe.events.over(code)
            pipe.events.over(0)
            assertEquals("$code", listOf(openedEvent, closed(told)), events())
            assertEquals("$code", stays, session.joined)
            pass(60_000)
            assertEquals("$code", emptyList<String>(), events())
        }
    }

    @Test
    fun `a connection that does not open is given up after ten seconds`() {
        join()
        session.open(reply)
        pass(9999)
        assertEquals(0, pipes[0].stops)
        pass(1)
        assertEquals(1, pipes[0].stops)
        assertEquals(listOf(closed(1006)), events())
        assertTrue(session.joined)
    }

    @Test
    fun `a pipe that may not start is a lost link, told later`() {
        pipesStart = false
        join()
        toPage.clear()
        session.open(reply)
        assertEquals(listOf("""{"result":"opening"}"""), toPage)
        pass(0)
        assertEquals(listOf(closed(1006)), events())
    }

    @Test
    fun `a quiet connection is lost only while the instructor is in`() {
        join()
        val pipe = link()
        pipe.events.came(hostIn)
        repeat(5) {
            pass(9000)
            pipe.events.came(connected)
        }
        // What is no message does not count as one.
        pass(9000)
        pipe.events.came(null)
        assertEquals(0, pipe.stops)
        pipe.events.came(example("host-status/valid/away.json"))
        pass(600_000)
        assertEquals("with the instructor away nothing need come", 0, pipe.stops)
        pipe.events.came(connected)
        pass(LiveLink.QUIET_MS - 1)
        assertEquals(0, pipe.stops)
        pass(1)
        assertEquals(1, pipe.stops)
        assertEquals(closed(1006), events().last())
        assertTrue(session.joined)
    }

    @Test
    fun `a connection that never says welcome is lost`() {
        join()
        val pipe = link()
        pipe.events.came(null)
        pass(LiveLink.QUIET_MS)
        assertEquals(1, pipe.stops)
        assertEquals(listOf(openedEvent, closed(1006)), events())
    }

    @Test
    fun `in the background nothing is connected, and back in the app the rider gets in again`() {
        join()
        val first = link()
        transport.hidden()
        assertEquals(1, first.stops)
        assertEquals(listOf(openedEvent, closed(1006)), events())
        assertTrue(session.joined)
        // The page's next try waits for the app to be back.
        session.open(reply)
        pass(600_000)
        assertFalse(pipes[1].connecting)
        assertEquals(emptyList<String>(), events())
        transport.shown()
        assertTrue(pipes[1].connecting)
        pipes[1].events.up()
        assertEquals(listOf(RiderSession.hello(token)), pipes[1].sent)
        transport.shown()
        assertEquals(2, pipes.size)
        assertEquals(listOf(openedEvent), events())
    }

    @Test
    fun `a link left while it waited for the app never connects`() {
        join()
        transport.hidden()
        session.open(reply)
        session.leave(reply)
        transport.shown()
        pass(60_000)
        assertFalse(pipes.single().connecting)
    }
}
