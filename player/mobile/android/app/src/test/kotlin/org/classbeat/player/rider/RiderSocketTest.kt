package org.classbeat.player.rider

import java.io.InputStream
import java.io.OutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import org.classbeat.player.fake.LoopbackHttps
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
