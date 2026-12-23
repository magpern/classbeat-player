package org.classbeat.player.rider

import java.util.Random
import org.classbeat.player.rider.RiderFrames.Companion.MAX_MESSAGE_BYTES
import org.classbeat.player.rider.RiderFrames.Companion.MAX_PARTS
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The frames of the rider's live link, byte by byte (RFC 6455, issue #1171). No network. */
class RiderFramesTest {
    private fun hex(text: String) = text.split(" ").filter { it.isNotEmpty() }.map { it.toInt(16).toByte() }.toByteArray()

    /** A server's frame: [first] is its first byte, the length written the shortest way. */
    private fun frame(first: Int, payload: ByteArray): ByteArray {
        val n = payload.size
        val length = when {
            n < 126 -> byteArrayOf(n.toByte())
            n < 65536 -> byteArrayOf(126, (n shr 8).toByte(), n.toByte())
            else -> byteArrayOf(127) + ByteArray(8) { (n.toLong() shr (56 - 8 * it)).toByte() }
        }
        return byteArrayOf(first.toByte()) + length + payload
    }

    private fun frame(first: Int, text: String) = frame(first, text.toByteArray(Charsets.UTF_8))

    private fun written(what: Inbound) = when (what) {
        is Inbound.Message -> if (what.text == null) "no text" else "text ${what.text}"
        is Inbound.Ping -> "ping ${what.payload.joinToString(" ") { "%02x".format(it) }}"
        is Inbound.Close -> "close ${what.code}"
        Inbound.Broken -> "broken"
    }

    private fun read(parts: List<ByteArray>): List<String> = RiderFrames().let { r -> parts.flatMap { r.read(it, it.size) }.map(::written) }

    /** Reads [bytes] whole, cut in two at every place, and one by one: always the same. */
    private fun read(bytes: ByteArray): List<String> {
        val whole = read(listOf(bytes))
        val cuts = if (bytes.size <= 1024) 0..bytes.size else listOf(1, 2, 3, 4, 5, 9, 10, 11, bytes.size - 1)
        for (cut in cuts) {
            val halves = listOf(bytes.copyOfRange(0, cut), bytes.copyOfRange(cut, bytes.size))
            assertEquals("cut at $cut", whole, read(halves))
        }
        assertEquals("one by one", whole, read(bytes.map { byteArrayOf(it) }))
        return whole
    }

    @Test
    fun `the examples of RFC 6455 section 5_7 read as it says`() {
        assertEquals(listOf("text Hello"), read(hex("81 05 48 65 6c 6c 6f")))
        assertEquals(listOf("text Hello"), read(hex("01 03 48 65 6c 80 02 6c 6f")))
        assertEquals(listOf("ping 48 65 6c 6c 6f"), read(hex("89 05 48 65 6c 6c 6f")))
        assertEquals(listOf("no text"), read(hex("82 7e 01 00") + ByteArray(256)))
        assertEquals(listOf("no text"), read(hex("82 7f 00 00 00 00 00 01 00 00") + ByteArray(65536)))
        // The masked ones are a client's: what this one sends, and what it takes from no server.
        assertArrayEquals(hex("81 85 37 fa 21 3d 7f 9f 4d 51 58"), RiderFrames.write(RiderFrames.TEXT, "Hello".toByteArray(), hex("37 fa 21 3d")))
        assertArrayEquals(hex("8a 85 37 fa 21 3d 7f 9f 4d 51 58"), RiderFrames.write(RiderFrames.PONG, "Hello".toByteArray(), hex("37 fa 21 3d")))
        assertEquals(listOf("broken"), read(hex("81 85 37 fa 21 3d 7f 9f 4d 51 58")))
    }

    @Test
    fun `text comes whole, with control frames between its parts, and pongs and other data say nothing of it`() {
        assertEquals(listOf("text "), read(hex("81 00")))
        assertEquals(listOf("ping ", "text aé€😀b", "text c"), read(frame(0x01, "aé€") + hex("89 00") + frame(0x00, "") + hex("8a 01 7a") + frame(0x80, "😀b") + frame(0x81, "c")))
        // A character cut between two frames.
        assertEquals(listOf("text €"), read(hex("01 01 e2 00 01 82 80 01 ac")))
        assertEquals(listOf("no text", "text x"), read(hex("02 01 ff 80 01 fe") + frame(0x81, "x")))
    }

    @Test
    fun `whatever breaks the protocol ends it, and nothing after it is read`() {
        val more = frame(0x81, "after")
        val table = mapOf(
            "a masked frame" to hex("81 80 00 00 00 00"),
            "a masked close" to hex("88 80 00 00 00 00"),
            "the first reserved bit" to hex("c1 00"),
            "the second reserved bit" to hex("a1 00"),
            "the third reserved bit" to hex("91 00"),
            "a split ping" to hex("09 00"),
            "a split pong" to hex("0a 00"),
            "a split close" to hex("08 00"),
            "a ping over 125 bytes" to frame(0x89, ByteArray(126)),
            "a close over 125 bytes" to frame(0x88, hex("03 e8") + ByteArray(124) { 97 }),
            "a next part of nothing" to hex("80 00"),
            "a second text before the first is whole" to frame(0x01, "a") + frame(0x81, "b"),
            "other data before the text is whole" to frame(0x01, "a") + frame(0x82, "b"),
            "a length in two bytes that fits in one" to hex("81 7e 00 7d") + ByteArray(125),
            "a length in eight bytes that fits in two" to hex("81 7f 00 00 00 00 00 00 ff ff") + ByteArray(65535),
            "a length of no size at all" to hex("81 7f ff ff ff ff ff ff ff ff"),
            "bytes that are not UTF-8" to hex("81 01 ff"),
            "a character left half" to hex("81 02 e2 82"),
            "a character written too long" to hex("81 02 c0 af"),
            "half a surrogate pair" to hex("81 03 ed a0 80"),
            "a character past the last" to hex("81 04 f4 90 80 80"),
            "a close of one byte" to hex("88 01 03"),
            "a close whose reason is not UTF-8" to hex("88 03 03 e8 ff"),
        )
        for ((what, bytes) in table) assertEquals(what, listOf("broken"), read(bytes + more))
        for (opcode in listOf(3, 4, 5, 6, 7, 0xb, 0xc, 0xd, 0xe, 0xf)) assertEquals("opcode $opcode", listOf("broken"), read(byteArrayOf((0x80 or opcode).toByte(), 0) + more))
        assertEquals(listOf("text a", "broken"), read(frame(0x81, "a") + hex("83 00") + more))
    }

    @Test
    fun `a close gives its code, and one no server may send breaks the link`() {
        fun closed(code: Int) = read(frame(0x88, RiderFrames.closePayload(code) + "bye".toByteArray()) + frame(0x81, "after"))
        for (code in listOf(1000, 1001, 1002, 1003, 1007, 1008, 1009, 1011, 1014, 3000, 4401, 4403, 4409, 4999)) assertEquals(listOf("close $code"), closed(code))
        for (code in listOf(0, 999, 1004, 1005, 1006, 1015, 1016, 2999, 5000, 65535)) assertEquals("$code", listOf("broken"), closed(code))
        assertEquals(listOf("close 1005"), read(hex("88 00")))
    }

    @Test
    fun `a message is at most 64 KiB, in one frame or in many, and its length alone ends the link`() {
        val most = "x".repeat(MAX_MESSAGE_BYTES)
        assertEquals(65536, MAX_MESSAGE_BYTES)
        assertEquals(listOf("text $most", "text $most"), read(listOf(frame(0x81, most), frame(0x81, most))))
        // Refused at the last byte of the length: not one byte of the message is needed.
        assertEquals(listOf("broken"), read(hex("81 7f 00 00 00 00 00 01 00 01")))
        assertEquals(listOf("broken"), read(hex("82 7f 00 00 00 00 7f ff ff ff")))
        assertEquals(listOf("broken"), read(listOf(frame(0x01, most), hex("80 01"))))
        assertEquals(listOf("text $most"), read(listOf(frame(0x01, most), hex("80 00"))))
    }

    @Test
    fun `parts without end are refused, empty ones too`() {
        val parts = List(MAX_PARTS - 2) { hex("00 00") }
        assertEquals(listOf("text a"), read(listOf(frame(0x01, "a")) + parts + listOf(hex("80 00"))))
        assertEquals(listOf("broken"), read(listOf(frame(0x01, "a")) + parts + listOf(hex("00 00"), hex("80 00"))))
        // Each message counts its own.
        assertEquals(listOf("text a", "text a"), read((listOf(frame(0x01, "a")) + parts + listOf(hex("80 00"))).let { it + it }))
    }

    @Test
    fun `what is sent is one whole masked frame, and only of a size this client sends`() {
        for (size in listOf(0, 1, 125, 126, 1000, 65535)) {
            val payload = ByteArray(size) { it.toByte() }
            val mask = hex("01 80 ff 00")
            val out = RiderFrames.write(RiderFrames.TEXT, payload, mask)
            assertEquals(0x81, out[0].toInt() and 0xff)
            assertTrue("masked", out[1].toInt() and 0x80 != 0)
            val head = if (size < 126) 2 else 4
            if (size < 126) assertEquals(size, out[1].toInt() and 0x7f) else assertEquals(listOf(126, size shr 8, size and 0xff), listOf(out[1].toInt() and 0x7f, out[2].toInt() and 0xff, out[3].toInt() and 0xff))
            assertArrayEquals(mask, out.copyOfRange(head, head + 4))
            assertArrayEquals(payload, ByteArray(size) { (out[head + 4 + it].toInt() xor mask[it % 4].toInt()).toByte() })
            assertEquals(head + 4 + size, out.size)
        }
        assertThrows(IllegalArgumentException::class.java) { RiderFrames.write(RiderFrames.TEXT, ByteArray(65536), ByteArray(4)) }
        assertThrows(IllegalArgumentException::class.java) { RiderFrames.write(RiderFrames.TEXT, ByteArray(1), ByteArray(3)) }
    }

    @Test
    fun `random bytes and random cuts never throw, and good messages come through them all`() {
        val random = Random(1171)
        repeat(3000) {
            val noise = ByteArray(random.nextInt(200)).also(random::nextBytes)
            // Half of them start as a frame would.
            if (noise.size > 1 && random.nextBoolean()) {
                noise[0] = listOf(0x81, 0x01, 0x82, 0x88, 0x89).random(kotlin.random.Random(random.nextLong())).toByte()
                noise[1] = random.nextInt(128).toByte()
            }
            val said = read(cut(noise, random))
            assertEquals(read(listOf(noise)), said)
            assertTrue(said.dropLast(1).none { it == "broken" || it.startsWith("close") })
        }
        repeat(300) {
            val texts = List(1 + random.nextInt(5)) { "é€x".repeat(random.nextInt(300)) }
            val bytes = texts.fold(ByteArray(0)) { all, text -> all + split(text.toByteArray(), random) }
            assertEquals(texts.map { "text $it" }, read(cut(bytes, random)).filter { !it.startsWith("ping") })
        }
    }

    private fun cut(bytes: ByteArray, random: Random): List<ByteArray> {
        val out = mutableListOf<ByteArray>()
        var at = 0
        while (at < bytes.size) {
            val to = minOf(bytes.size, at + 1 + random.nextInt(40))
            out += bytes.copyOfRange(at, to)
            at = to
        }
        return out
    }

    /** A text in up to five frames, a ping before each. */
    private fun split(text: ByteArray, random: Random): ByteArray {
        val cuts = (List(random.nextInt(5)) { random.nextInt(text.size + 1) } + 0 + text.size).sorted()
        return cuts.zipWithNext().foldIndexed(ByteArray(0)) { i, all, (from, to) ->
            val last = i == cuts.size - 2
            all + frame(0x89, "p") + frame((if (last) 0x80 else 0) or (if (i == 0) 1 else 0), text.copyOfRange(from, to))
        }
    }
}
