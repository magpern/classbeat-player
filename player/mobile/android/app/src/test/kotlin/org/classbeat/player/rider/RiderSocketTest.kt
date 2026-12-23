package org.classbeat.player.rider

import java.io.InputStream
import java.io.OutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import org.classbeat.player.fake.LoopbackAddresses
import org.classbeat.player.fake.LoopbackHttps
import org.classbeat.player.fake.Lookup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

/**
 * The rider's connection against a server on the loopback address only, over TLS with a certificate
 * made for the run (LoopbackHttps): what goes out, what is refused, and that nothing is left behind.
 * Each runs on the JDK's TLS and on Conscrypt, the library Android has.
 */
@RunWith(Parameterized::class)
class RiderSocketTest(private val asAndroid: Boolean) {
    companion object {
        @JvmStatic
        @Parameterized.Parameters(name = "as Android: {0}")
        fun tls() = listOf(false, true)
    }

    private val said = LinkedBlockingQueue<String>()
    private val posted = LinkedBlockingQueue<Runnable>()

    private val events = object : RiderPipe.Events {
        override fun up() = said.put("up")

        override fun came(text: String?) = said.put("came $text")

        override fun over(code: Int) = said.put("over $code")
    }

    /** What the socket says next. Each posted event runs here, as it would on the main thread. */
    private fun next(): String {
        while (said.isEmpty()) (posted.poll(20, TimeUnit.SECONDS) ?: throw AssertionError("nothing posted")).run()
        return said.remove()
    }

    private fun head(input: InputStream): List<String> {
        val text = StringBuilder()
        while (!text.endsWith("\r\n\r\n")) text.append(input.read().also { if (it < 0) throw AssertionError("no request") }.toChar())
        return text.toString().removeSuffix("\r\n\r\n").split("\r\n")
    }

    /** Reads the request and answers it well, with [after] in the same write. */
    private fun accept(input: InputStream, output: OutputStream, after: ByteArray = ByteArray(0)): List<String> {
        val request = head(input)
        val key = request.first { it.startsWith("${RiderHandshake.KEY}: ") }.substringAfter(": ")
        val answer = "HTTP/1.1 101 X\r\nUpgrade: ${RiderHandshake.PROTOCOL}\r\nConnection: Upgrade\r\n${RiderHandshake.ACCEPT}: ${RiderHandshake.accept(key)}\r\n\r\n"
        output.write(answer.toByteArray() + after)
        output.flush()
        return request
    }

    private fun text(s: String) = byteArrayOf(0x81.toByte(), s.length.toByte()) + s.toByteArray()

    private fun closing(code: Int) = byteArrayOf(0x88.toByte(), 2) + RiderFrames.closePayload(code)

    /** A client's next frame, short and masked: its first byte and its payload. */
    private fun frame(input: InputStream): Pair<Int, String> {
        val first = input.read()
        val length = input.read()
        assertTrue("masked", length and 0x80 != 0)
        val mask = input.readNBytes(4)
        val payload = input.readNBytes(length and 0x7f)
        return first to String(ByteArray(payload.size) { (payload[it].toInt() xor mask[it % 4].toInt()).toByte() }, Charsets.ISO_8859_1)
    }

    /** Reads to the end of the connection: what came, as frames. A cut connection is an end too. */
    private fun untilEnd(input: InputStream) = try {
        while (input.read() >= 0) Unit
    } catch (e: java.io.IOException) {
        Unit
    }

    private fun socket(server: LoopbackHttps, origin: String = server.origin) =
        RiderSocket(origin, { posted += it }, if (asAndroid) server.trustingAsAndroid else server.trusting)

    private fun assertNoThreadLeft() {
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(20)
        fun left() = Thread.getAllStackTraces().keys.filter { it.name == "classbeat-live" }
        while (left().isNotEmpty() && System.nanoTime() < until) Thread.sleep(50)
        assertEquals(emptyList<Thread>(), left())
    }

    @Test
    fun `it opens the live path, carries text both ways, answers a ping and hands on the close code`() {
        val got = LinkedBlockingQueue<Any>()
        LoopbackHttps(talk = { input, output ->
            // The first message comes with the answer itself.
            got.put(accept(input, output, text("one")))
            got.put(frame(input))
            output.write(byteArrayOf(0x89.toByte(), 1, 0x7a) + text("two") + byteArrayOf(0x82.toByte(), 1, 0) + closing(4403))
            output.flush()
            got.put(frame(input))
            got.put(frame(input))
        }).use { server ->
            val socket = socket(server)
            assertTrue(socket.start(events))
            assertFalse("used once", socket.start(events))
            assertEquals("up", next())
            assertEquals("came one", next())
            socket.transmit("hello")
            assertEquals(listOf("came two", "came null", "over 4403"), List(3) { next() })
            val request = got.poll(20, TimeUnit.SECONDS) as List<*>
            assertEquals("GET /api/live/ws HTTP/1.1", request[0])
            assertTrue("Origin: ${server.origin}" in request)
            assertEquals(listOf("GET /api/live/ws HTTP/1.1", "Host", "Upgrade", "Connection", RiderHandshake.KEY, RiderHandshake.VERSION, "Origin"), request.map { (it as String).substringBefore(": ") })
            assertEquals(listOf<Any?>(0x81 to "hello", 0x8a to "z", 0x88 to "\u0011\u0033"), List(3) { got.poll(20, TimeUnit.SECONDS) })
        }
        assertNoThreadLeft()
    }

    @Test
    fun `leaving sends a close, and nothing is heard after it`() {
        val got = LinkedBlockingQueue<Any>()
        LoopbackHttps(talk = { input, output ->
            accept(input, output)
            got.put(frame(input))
            output.write(text("late") + closing(1000))
            output.flush()
            untilEnd(input)
            got.put("end")
        }).use { server ->
            val socket = socket(server)
            socket.start(events)
            assertEquals("up", next())
            socket.stop()
            assertEquals(0x88 to "\u0003\u00e8", got.poll(20, TimeUnit.SECONDS))
            assertEquals("end", got.poll(20, TimeUnit.SECONDS))
            assertNoThreadLeftWhilePosting()
            assertEquals(emptyList<String>(), said.toList())
        }
    }

    /** The main thread goes on running what is posted while the threads end. */
    private fun assertNoThreadLeftWhilePosting() {
        val main = Thread { try { while (true) posted.take().run() } catch (e: InterruptedException) { Unit } }.apply { start() }
        try {
            assertNoThreadLeft()
        } finally {
            main.interrupt()
            main.join()
        }
    }

    @Test
    fun `a server that says nothing, at any step, is left at once and holds no thread`() {
        val silent = CountDownLatch(1)
        val steps = listOf<(InputStream, OutputStream) -> Unit>(
            { _, _ -> silent.await() },
            // Half a head, then nothing.
            { input, output -> head(input); output.write("HTTP/1.1 101 X\r\nUpgr".toByteArray()); output.flush(); silent.await() },
            { input, output -> accept(input, output); silent.await() },
            { input, output -> accept(input, output); output.write(byteArrayOf(0x81.toByte(), 100, 1)); output.flush(); silent.await() },
        )
        val turn = LinkedBlockingQueue<(InputStream, OutputStream) -> Unit>()
        try {
            LoopbackHttps(talk = { input, output -> turn.take()(input, output) }).use { server ->
                for ((i, step) in steps.withIndex()) {
                    val reached = CountDownLatch(1)
                    turn.put { input, output -> reached.countDown(); step(input, output) }
                    val socket = socket(server)
                    socket.start(events)
                    if (i >= 2) assertEquals("up", next()) else assertTrue(reached.await(20, TimeUnit.SECONDS))
                    val before = System.nanoTime()
                    socket.stop()
                    assertTrue("stop never waits", System.nanoTime() - before < TimeUnit.MILLISECONDS.toNanos(500))
                    assertNoThreadLeftWhilePosting()
                    assertEquals("step $i", emptyList<String>(), said.toList())
                }
            }
        } finally {
            silent.countDown()
        }
    }

    @Test
    fun `a server that takes nothing is cut off, and sending never waits`() {
        val silent = CountDownLatch(1)
        try {
            LoopbackHttps(talk = { input, output -> accept(input, output); silent.await() }).use { server ->
                val socket = socket(server)
                socket.start(events)
                assertEquals("up", next())
                val big = "x".repeat(60_000)
                val before = System.nanoTime()
                repeat(1000) { socket.transmit(big) }
                assertTrue(System.nanoTime() - before < TimeUnit.SECONDS.toNanos(5))
                assertEquals("over 0", next())
                assertNoThreadLeft()
            }
        } finally {
            silent.countDown()
        }
    }

    /** The close a client answers with, after whatever it sent before. */
    private fun closeOf(input: InputStream): String {
        while (true) frame(input).let { (first, payload) -> if (first == 0x88) return payload }
    }

    private fun pings(count: Int) = ByteArray(count * 3) { byteArrayOf(0x89.toByte(), 1, 0x7a)[it % 3] }

    @Test
    fun `a close behind more pings than the queue holds is answered, and ends the writing thread`() {
        val got = LinkedBlockingQueue<String>()
        val rounds = 60
        LoopbackHttps(talk = { input, output ->
            accept(input, output, pings(200) + closing(4403))
            got.put(closeOf(input))
        }).use { server ->
            repeat(rounds) {
                socket(server).start(events)
                assertEquals(listOf("up", "over 4403"), List(2) { next() })
                assertEquals("round $it", "\u0011\u0033", got.poll(20, TimeUnit.SECONDS))
            }
            // The server's side is still up: only the client's own end can have ended its threads.
            assertNoThreadLeft()
        }
    }

    /** Where the writing thread is; it is waited for, since it may only be starting. */
    private fun writer(): Array<StackTraceElement> {
        repeat(2000) {
            Thread.sleep(10)
            val all = Thread.getAllStackTraces().filterKeys { it.name == "classbeat-live" }.values
            all.singleOrNull { s -> s.any { it.className == RiderSocket::class.java.name && it.methodName == "write" } }?.let { return it }
        }
        throw AssertionError("no writing thread")
    }

    /** Fills the connection until the writing thread is held by the write itself, then its queue. */
    private fun fill(socket: RiderSocket) {
        val big = "x".repeat(60_000)
        // In a write, and not waiting for something to send, for 20 looks on end.
        fun held() = (1..20).all { writer().none { it.methodName == "take" } }
        var sent = 0
        while (!held()) {
            socket.transmit(big)
            assertTrue("the server reads nothing", ++sent < 1000)
        }
        repeat(8) { socket.transmit("x") }
    }

    @Test
    fun `a server that stops reading holds no thread, whether it closes or the rider leaves`() {
        for (leaves in listOf(false, true)) {
            val full = CountDownLatch(1)
            val done = CountDownLatch(1)
            try {
                LoopbackHttps(talk = { input, output ->
                    accept(input, output)
                    full.await()
                    if (!leaves) output.write(pings(200) + closing(4403))
                    output.flush()
                    done.await()
                }).use { server ->
                    val socket = socket(server)
                    socket.start(events)
                    assertEquals("up", next())
                    fill(socket)
                    full.countDown()
                    if (leaves) socket.stop() else assertEquals("over 4403", next())
                    assertNoThreadLeftWhilePosting()
                    assertEquals(emptyList<String>(), said.toList())
                }
            } finally {
                full.countDown()
                done.countDown()
            }
        }
    }

    /** One whose host has the addresses of [lookup]; the opening has [withinMs] for all of them. */
    private fun withAddresses(server: LoopbackHttps, withinMs: Int, origin: String, lookup: Lookup) =
        RiderSocket(origin, { posted += it }, if (asAndroid) server.trustingAsAndroid else server.trusting, withinMs, lookup)

    @Test
    fun `each address of the host is tried in turn, past one that refuses and ones that never answer`() {
        LoopbackHttps(talk = { input, output -> accept(input, output); untilEnd(input) }).use { server ->
            LoopbackAddresses(server).use { at ->
                val socket = withAddresses(server, 9_000, server.origin) { arrayOf(at.refuses, at.unreachable, at.silent, at.here) }
                socket.start(events)
                assertEquals("up", next())
                assertEquals(1, server.connections.get())
                socket.stop()
                assertNoThreadLeftWhilePosting()
            }
        }
    }

    @Test
    fun `the opening has one limit for all addresses, and leaving ends it at any of them`() {
        LoopbackHttps(talk = { input, _ -> untilEnd(input) }).use { server ->
            LoopbackAddresses(server).use { at ->
                val silent = listOf(at.unreachable, at.silent)
                // Eight that would take 8 s one after the other; and one that is reached, and then never answers the request.
                for (all in listOf(List(4) { silent }.flatten(), listOf(at.here))) {
                    val before = System.nanoTime()
                    withAddresses(server, 1_000, server.origin) { all.toTypedArray() }.start(events)
                    assertEquals("over 0", next())
                    val took = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - before)
                    assertTrue("took $took ms", took in 900..5_000)
                    assertNoThreadLeft()
                }
                // The limit of the app's own form is far off: only the stop can end these.
                for (first in silent) {
                    val socket = withAddresses(server, 60_000, server.origin) { arrayOf(first, at.here) }
                    socket.start(events)
                    Thread.sleep(200)
                    socket.stop()
                    assertNoThreadLeftWhilePosting()
                }
                assertEquals("no address is tried after the stop", 1, server.connections.get())
                assertEquals(emptyList<String>(), said.toList())
            }
        }
    }

    @Test
    fun `the certificate and the name are checked at every address`() {
        val got = LinkedBlockingQueue<Any>()
        LoopbackHttps(talk = { input, _ -> got.put(head(input)) }).use { server ->
            LoopbackAddresses(server).use { at ->
                val name = server.origin.replace("127.0.0.1", "localhost")
                withAddresses(server, 10_000, name) { arrayOf(at.refuses, at.here, at.here) }.start(events)
                assertEquals("over 0", next())
                RiderSocket(server.origin, { posted += it }, null, 10_000) { arrayOf(at.refuses, at.here, at.here) }.start(events)
                assertEquals("over 0", next())
                assertEquals(4, server.connections.get())
                assertTrue(got.isEmpty())
            }
        }
    }

    @Test
    fun `an answer that is not the right one, a redirect among them, and a broken frame end it`() {
        val talks = listOf<Pair<List<String>, (InputStream, OutputStream) -> Unit>>(
            listOf("over 0") to { input, output -> head(input); output.write("HTTP/1.1 302 X\r\nLocation: /elsewhere\r\nContent-Length: 0\r\n\r\n".toByteArray()) },
            listOf("over 0") to { input, output -> head(input); output.write("HTTP/1.1 101 X\r\nUpgrade: ${RiderHandshake.PROTOCOL}\r\nConnection: Upgrade\r\n${RiderHandshake.ACCEPT}: x\r\n\r\n".toByteArray()) },
            listOf("over 0") to { input, _ -> head(input) },
            listOf("up", "came a", "over 0") to { input, output -> accept(input, output, text("a") + byteArrayOf(0xc1.toByte(), 0) + text("b")); untilEnd(input) },
            listOf("up", "over 0") to { input, output -> accept(input, output) },
        )
        val turn = LinkedBlockingQueue(talks.map { it.second })
        LoopbackHttps(talk = { input, output -> turn.take()(input, output); output.flush() }).use { server ->
            for ((i, row) in talks.withIndex()) {
                socket(server).start(events)
                assertEquals("row $i", row.first, List(row.first.size) { next() })
                assertEquals("row $i: one connection", i + 1, server.connections.get())
            }
        }
        assertNoThreadLeft()
    }

    @Test
    fun `a server the system does not trust, or trusted under another name, gets no request`() {
        val got = LinkedBlockingQueue<Any>()
        LoopbackHttps(talk = { input, _ -> got.put(head(input)) }).use { server ->
            // The app's own form: the system's trust store, which does not know this certificate.
            RiderSocket(server.origin, { posted += it }).start(events)
            assertEquals("over 0", next())
            // The certificate is trusted here and is for 127.0.0.1: the same server by another name is refused.
            socket(server, server.origin.replace("127.0.0.1", "localhost")).start(events)
            assertEquals("over 0", next())
            assertEquals(2, server.connections.get())
            assertTrue(got.isEmpty())
        }
    }

    @Test
    fun `an origin this build may not call starts nothing`() {
        LoopbackHttps(talk = { _, _ -> }).use { server ->
            for (origin in listOf("", server.origin.replace("https", "http"), "${server.origin}/", "wss://127.0.0.1")) assertFalse(origin, socket(server, origin).start(events))
            assertEquals(0, server.connections.get())
            assertEquals(0, posted.size)
        }
    }
}
