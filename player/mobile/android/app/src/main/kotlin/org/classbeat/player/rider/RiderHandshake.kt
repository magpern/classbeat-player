package org.classbeat.player.rider

import java.security.MessageDigest
import java.util.Base64
import org.classbeat.player.backend.Calls
import org.classbeat.player.policy.OriginPolicy

/**
 * How the rider's live link is opened (RFC 6455, section 4, a client's side). Pure: what goes out
 * and what may come back, with no network. It asks for no extension and no subprotocol, so an
 * answer that has one is refused; so is a redirect, as every answer but a 101 is.
 */
class RiderHandshake private constructor(val host: String, val port: Int, private val origin: String, private val key: String) {
    /** The request, in full. The server takes a rider only with its own origin (ADR 0002, section 8). */
    fun request(): ByteArray = listOf(
        "GET ${Calls.LIVE_PATH} HTTP/1.1",
        "Host: ${origin.removePrefix(SCHEME)}",
        "Upgrade: $PROTOCOL",
        "Connection: Upgrade",
        "$KEY: $key",
        "$VERSION: 13",
        "Origin: $origin",
    ).joinToString("") { it + END }.plus(END).toByteArray(Charsets.US_ASCII)

    private val head = StringBuilder()

    /** How much of [BLANK] the bytes read last make up. */
    private var matched = 0

    /**
     * Reads the answer, split anywhere: the number of [bytes] it took when its head is whole and
     * good (what follows is the first frames), 0 when it is not whole yet, or -1 for one to refuse.
     */
    fun answer(bytes: ByteArray, count: Int): Int {
        for (i in 0 until count) {
            val b = bytes[i].toInt()
            // Only CR LF ends a line, and no other control character may come at all.
            val awaited = BLANK[matched].code
            if (b != awaited && (matched % 2 == 1 || b == LF || b in 0..31 && b != TAB || b == DEL)) return -1
            matched = if (b == awaited) matched + 1 else 0
            head.append((b and 0xff).toChar())
            if (matched == BLANK.length) return if (good(head.toString())) i + 1 else -1
            if (head.length >= MAX_HEAD_BYTES) return -1
        }
        return 0
    }

    private fun good(text: String): Boolean {
        val lines = text.removeSuffix(BLANK).split(END)
        if (!STATUS.matches(lines[0])) return false
        val headers = lines.drop(1).map { HEADER.matchEntire(it)?.destructured ?: return false }
            .groupBy({ (name, _) -> name.lowercase() }, { (_, value) -> value.trim(' ', '\t') })
        val connection = headers["connection"].orEmpty().flatMap { it.split(',') }.map { it.trim(' ', '\t').lowercase() }
        return headers["upgrade"]?.map { it.lowercase() } == listOf(PROTOCOL) && "upgrade" in connection &&
            headers[ACCEPT.lowercase()] == listOf(accept(key)) && REFUSED.none { it.lowercase() in headers }
    }

    companion object {
        private const val SCHEME = "https://"
        const val PROTOCOL = "websocket"
        const val KEY = "Sec-WebSocket-Key"
        const val VERSION = "Sec-WebSocket-Version"
        const val ACCEPT = "Sec-WebSocket-Accept"
        val REFUSED = listOf("Sec-WebSocket-Extensions", "Sec-WebSocket-Protocol")
        const val MAX_HEAD_BYTES = 8 * 1024
        const val KEY_BYTES = 16

        private const val END = "\r\n"
        private const val BLANK = END + END
        private const val LF = 10
        private const val TAB = 9
        private const val DEL = 127
        private const val GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        private val PORT = Regex(":[0-9]+$")
        private val STATUS = Regex("^HTTP/1\\.1 101( .*)?$")
        private val HEADER = Regex("^([!#$%&'*+.^_`|~0-9A-Za-z-]+):(.*)$")

        /** For the build's own origin, HTTPS only, and [random] of [KEY_BYTES] bytes; null for any other. */
        fun of(origin: String, random: ByteArray): RiderHandshake? {
            if (!origin.startsWith(SCHEME) || OriginPolicy.parseBackendOrigin(origin, false) != origin) return null
            require(random.size == KEY_BYTES) { "not a key" }
            val authority = origin.removePrefix(SCHEME)
            val port = PORT.find(authority)?.value.orEmpty()
            val host = authority.removeSuffix(port).removeSurrounding("[", "]")
            return RiderHandshake(host, if (port.isEmpty()) 443 else port.drop(1).toInt(), origin, Base64.getEncoder().encodeToString(random))
        }

        /** What the server must answer to [key] (RFC 6455, section 4.2.2). */
        fun accept(key: String): String =
            Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-1").digest((key + GUID).toByteArray(Charsets.US_ASCII)))
    }
}
