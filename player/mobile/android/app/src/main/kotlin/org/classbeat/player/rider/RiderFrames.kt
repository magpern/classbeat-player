package org.classbeat.player.rider

/** What the bytes from the live process say. */
sealed class Inbound {
    /** One whole message, or null for one that was not text: that is no message for a rider. */
    data class Message(val text: String?) : Inbound()

    class Ping(val payload: ByteArray) : Inbound()

    /** The other side closed, with [code]. Nothing after it counts. */
    data class Close(val code: Int) : Inbound()

    /** The bytes break the protocol or a limit. Nothing after them counts. */
    object Broken : Inbound()
}

/**
 * Reads the frames the live process sends (RFC 6455, a client's side), as far as the live contract
 * needs them: text, ping, pong and close, with no extension. Pure: the bytes come in as they were
 * read, split anywhere, and a length is checked before anything of it is kept, so it never holds
 * more than one message of [MAX_MESSAGE_BYTES]. Anything else ends in [Inbound.Broken].
 */
class RiderFrames {
    /** The frame's first bytes, up to where its payload starts. */
    private val head = ByteArray(10)
    private var headSize = 0

    /** The payload bytes still to come, or -1 while the head is read. */
    private var left = -1
    private var fin = false
    private var opcode = 0

    /** The message its frames add up to: its first frame's opcode, or 0 for none begun. */
    private var begun = 0
    private var parts = 0
    private val message = Payload()
    private val control = Payload()
    private var over = false

    /** What the first [count] bytes of [bytes] complete, in order. */
    fun read(bytes: ByteArray, count: Int): List<Inbound> {
        val out = mutableListOf<Inbound>()
        var at = 0
        while (at < count && !over) {
            if (left < 0) {
                head[headSize++] = bytes[at++]
                if (headSize == headLength() && !begin()) add(out, Inbound.Broken)
            } else {
                val n = minOf(left, count - at)
                (if (opcode >= CLOSE) control else message).add(bytes, at, n)
                at += n
                left -= n
            }
            if (left == 0 && !over) end()?.let { add(out, it) }
        }
        return out
    }

    private fun add(out: MutableList<Inbound>, what: Inbound) {
        out += what
        over = what is Inbound.Broken || what is Inbound.Close
    }

    /** How long this head is, as far as its first two bytes tell. */
    private fun headLength(): Int = if (headSize < 2) 2 else when (head[1].toInt() and 0x7f) {
        126 -> 4
        127 -> 10
        else -> 2
    }

    /** The head is whole: false when it breaks a rule. The reserved bits and the mask are never set by a server here. */
    private fun begin(): Boolean {
        val first = head[0].toInt()
        fin = first and 0x80 != 0
        opcode = first and 0x0f
        if (first and 0x70 != 0 || head[1].toInt() and 0x80 != 0) return false
        val length = length()
        val ok = when (opcode) {
            CLOSE, PING, PONG -> fin && length in 0..MAX_CONTROL_BYTES
            TEXT, BINARY -> begun == 0 && length in 0..MAX_MESSAGE_BYTES
            MORE -> begun != 0 && ++parts < MAX_PARTS && length in 0..MAX_MESSAGE_BYTES - message.size
            else -> false
        }
        if (!ok) return false
        if (opcode == TEXT || opcode == BINARY) begun = opcode
        left = length.toInt()
        headSize = 0
        return true
    }

    /** The payload's length, or -1 when it is not written the one way it may be (the shortest). */
    private fun length(): Long {
        val short = head[1].toInt() and 0x7f
        if (short < 126) return short.toLong()
        val n = (2 until headLength()).fold(0L) { sum, i -> (sum shl 8) or (head[i].toLong() and 0xff) }
        return if (n > (if (short == 126) 125 else 0xffff)) n else -1
    }

    /** The frame's payload is whole: what it says, or null when nothing yet. */
    private fun end(): Inbound? {
        left = -1
        if (opcode >= CLOSE) {
            val payload = control.take()
            return when (opcode) {
                CLOSE -> closing(payload)
                PING -> Inbound.Ping(payload)
                else -> null
            }
        }
        if (!fin) return null
        val whole = message.take()
        val text = if (begun == TEXT) utf8(whole) ?: return Inbound.Broken else null
        begun = 0
        parts = 0
        return Inbound.Message(text)
    }

    private fun closing(payload: ByteArray): Inbound {
        if (payload.isEmpty()) return Inbound.Close(NO_CODE)
        if (payload.size == 1) return Inbound.Broken
        val code = (payload[0].toInt() and 0xff shl 8) or (payload[1].toInt() and 0xff)
        val told = utf8(payload.copyOfRange(2, payload.size)) != null
        return if (told && (code in 1000..1003 || code in 1007..1014 || code in 3000..4999)) Inbound.Close(code) else Inbound.Broken
    }

    companion object {
        const val MORE = 0x0
        const val TEXT = 0x1
        const val BINARY = 0x2
        const val CLOSE = 0x8
        const val PING = 0x9
        const val PONG = 0xa

        const val MAX_MESSAGE_BYTES = RiderSession.MAX_FRAME_CHARS
        const val MAX_CONTROL_BYTES = 125

        /** The most frames one message may come in, so that empty ones cannot go on for ever. */
        const val MAX_PARTS = 256

        /** A close that gave no code (RFC 6455, section 7.1.5). */
        const val NO_CODE = 1005
        const val NORMAL = 1000

        /** One whole frame to send, masked with [mask], four random bytes made for it alone. */
        fun write(opcode: Int, payload: ByteArray, mask: ByteArray): ByteArray {
            require(mask.size == 4 && payload.size <= 0xffff) { "not a frame this client sends" }
            val long = payload.size > MAX_CONTROL_BYTES
            val head = byteArrayOf((0x80 or opcode).toByte(), (0x80 or if (long) 126 else payload.size).toByte())
            val length = if (long) byteArrayOf((payload.size shr 8).toByte(), payload.size.toByte()) else ByteArray(0)
            return head + length + mask + ByteArray(payload.size) { (payload[it].toInt() xor mask[it % 4].toInt()).toByte() }
        }

        /** The payload of a close with [code] and no reason. */
        fun closePayload(code: Int): ByteArray = byteArrayOf((code shr 8).toByte(), code.toByte())

        /** The text, or null for bytes that are not UTF-8. */
        private fun utf8(bytes: ByteArray): String? = try {
            bytes.decodeToString(throwOnInvalidSequence = true)
        } catch (e: CharacterCodingException) {
            null
        }
    }
}

/** Payload bytes as they come: it grows with what is there, never with what was announced. */
private class Payload {
    private var bytes = ByteArray(0)
    var size = 0
        private set

    fun add(from: ByteArray, at: Int, count: Int) {
        if (size + count > bytes.size) bytes = bytes.copyOf(maxOf(size + count, size * 2))
        from.copyInto(bytes, size, at, at + count)
        size += count
    }

    /** All of it; the next starts empty. */
    fun take(): ByteArray = bytes.copyOf(size).also {
        bytes = ByteArray(0)
        size = 0
    }
}
