package org.classbeat.player.rider

import org.classbeat.player.rider.RiderHandshake.Companion.ACCEPT
import org.classbeat.player.rider.RiderHandshake.Companion.PROTOCOL
import org.classbeat.player.rider.RiderHandshake.Companion.REFUSED
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** What opens the rider's live link and what may answer it (issue #1171). No network. */
class RiderHandshakeTest {
    // RFC 6455, section 1.3: this nonce, its key and the accept it must get.
    private val nonce = "the sample nonce".toByteArray()
    private val accept = "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
    private val origin = "https://classbeat.test:8443"

    private fun opening() = RiderHandshake.of(origin, nonce)!!

    private val good = listOf("HTTP/1.1 101 Switching Protocols", "Upgrade: $PROTOCOL", "Connection: Upgrade", "$ACCEPT: $accept")

    private fun bytes(lines: List<String>) = (lines.joinToString("\r\n") + "\r\n\r\n").toByteArray(Charsets.ISO_8859_1)

    /** Feeds [bytes] in two parts, cut at [cut], and gives the place where the head ended, or -1. */
    private fun read(bytes: ByteArray, cut: Int): Int {
        val h = opening()
        val first = h.answer(bytes.copyOfRange(0, cut), cut)
        if (first != 0) return first
        val second = h.answer(bytes.copyOfRange(cut, bytes.size), bytes.size - cut)
        return if (second > 0) cut + second else second
    }

    private fun read(bytes: ByteArray): Int {
        val whole = opening().answer(bytes, bytes.size)
        for (cut in 0..bytes.size) assertEquals("cut at $cut", whole, read(bytes, cut))
        return whole
    }

    private fun assertRefused(what: String, lines: List<String>) = assertEquals(what, -1, read(bytes(lines)))

    @Test
    fun `the request is the one fixed form, with the build's own origin and no credential`() {
        assertEquals(
            "GET /api/live/ws HTTP/1.1\r\nHost: classbeat.test:8443\r\nUpgrade: $PROTOCOL\r\nConnection: Upgrade\r\n" +
                "${RiderHandshake.KEY}: dGhlIHNhbXBsZSBub25jZQ==\r\n${RiderHandshake.VERSION}: 13\r\nOrigin: https://classbeat.test:8443\r\n\r\n",
            String(opening().request(), Charsets.US_ASCII),
        )
        assertEquals(accept, RiderHandshake.accept("dGhlIHNhbXBsZSBub25jZQ=="))
    }

    @Test
    fun `only the build's own HTTPS origin gives an address, plain HTTP to this machine included`() {
        fun address(o: String) = RiderHandshake.of(o, nonce)?.let { "${it.host} ${it.port}" }
        assertEquals("classbeat.test 443", address("https://classbeat.test"))
        assertEquals("classbeat.test 8443", address(origin))
        assertEquals("::1 8443", address("https://[::1]:8443"))
        for (o in listOf("", "http://localhost:8000", "http://127.0.0.1", "http://classbeat.test", "wss://classbeat.test", "https://classbeat.test/", "https://a@b.test", "https://b.test/x", "https://b.test:0", "https://b.test:70000", " https://b.test", "https://b.test\r\nX: y")) {
            assertNull(o, address(o))
        }
    }

    @Test
    fun `a good answer is taken wherever it is cut, and what follows it is left for the frames`() {
        for (lines in listOf(
            good,
            listOf("HTTP/1.1 101", "upgrade:${PROTOCOL.uppercase()}", "CONNECTION: keep-alive, upgrade ", "${ACCEPT.lowercase()}:\t$accept\t"),
            good + listOf("Connection: keep-alive", "Server: x", "X-Empty:", "Date: Tue, 22 Dec 2026 10:00:00 GMT"),
        )) {
            val head = bytes(lines)
            assertEquals(head.size, read(head))
            assertEquals(head.size, read(head + byteArrayOf(0x81.toByte(), 0, 13, 10, 13, 10)))
        }
        assertEquals("not whole yet", 0, read(bytes(good).dropLast(1).toByteArray()))
    }

    @Test
    fun `every other answer is refused`() {
        for (status in listOf("HTTP/1.1 200 OK", "HTTP/1.1 301 Moved", "HTTP/1.1 302 Found", "HTTP/1.1 307 X", "HTTP/1.1 400 X", "HTTP/1.1 403 X", "HTTP/1.0 101 X", "HTTP/2 101", "HTTP/1.1 1010", "HTTP/1.1  101", "http/1.1 101 X", "", "x")) {
            assertRefused(status, listOf(status, "Location: https://classbeat.test/") + good.drop(1))
        }
        for (i in 1..3) assertRefused("without ${good[i]}", good - good[i])
        assertRefused("another accept", good.dropLast(1) + "$ACCEPT: ${RiderHandshake.accept("AAAAAAAAAAAAAAAAAAAAAA==")}")
        assertRefused("the accept in other letters", good.dropLast(1) + "$ACCEPT: ${accept.lowercase()}")
        assertRefused("two accepts", good + good.last())
        assertRefused("two upgrades", good + good[1])
        assertRefused("another upgrade", good.map { it.replace(PROTOCOL, "h2c") })
        assertRefused("no upgrade in the connection", good.map { it.replace("Connection: Upgrade", "Connection: upgraded") })
        for (name in REFUSED) assertRefused(name, good + "$name: x")
        for (line in listOf("no colon", ": x", "X y: z", " folded", "X: a\nY: b", "X: a\rb", "X: \u0000", "X: \u007f")) assertRefused(line, good + line)
        assertEquals("lines that end in LF alone", -1, read((good.joinToString("\n") + "\n\n").toByteArray()))
    }

    @Test
    fun `an answer without an end is refused at 8 KiB`() {
        val h = opening()
        val line = "X: ${"y".repeat(1019)}\r\n".toByteArray()
        assertEquals(0, h.answer("HTTP/1.1 101 X\r\n".toByteArray(), 16))
        repeat(7) { assertEquals(0, h.answer(line, line.size)) }
        assertEquals(-1, h.answer(line, line.size))
        assertNotNull(opening())
    }
}
