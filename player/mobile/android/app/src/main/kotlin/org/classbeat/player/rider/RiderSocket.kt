package org.classbeat.player.rider

import java.net.InetSocketAddress
import java.net.Socket
import java.security.SecureRandom
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.Semaphore
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import org.classbeat.player.backend.TransportContract

/**
 * The rider's one connection to the live process (issue #1171): a WebSocket over TLS to the backend
 * origin fixed in the build, on its one live path, and nothing else.
 *
 * This is the second and last Kotlin file the network guard lets reach the network (owner,
 * 2026-11-26; ADR 0011 §8; `player/app/test/unit/rider-socket-rules.test.ts` pins it). It keeps the
 * system's certificate checks and switches its host name check on; [RiderHandshake] and [RiderFrames]
 * say what may go out and come in. It never throws and never logs. [start], [transmit] and [stop] are
 * called on the main thread and never wait: the connection has a thread that reads and one that
 * writes, and both end with it. Every event goes through [post] (the main thread).
 */
class RiderSocket internal constructor(
    private val buildOrigin: String,
    private val post: (Runnable) -> Unit,
    /** Null in the app: the system's trust store. Only the loopback tests pass their own. */
    private val tls: SSLSocketFactory?,
) : RiderPipe {
    constructor(buildOrigin: String, post: (Runnable) -> Unit) : this(buildOrigin, post, null)

    /** Main thread only. Null before the start and after the stop. */
    private var events: RiderPipe.Events? = null
    private var started = false

    /** The connection under TLS: closing it ends whatever waits on it, at once. */
    private val line = Socket()

    /** The frames to send. Few by nature; a peer that takes none is cut off, not waited for. */
    private val outbox = ArrayBlockingQueue<Outgoing>(OUTBOX)

    /** Handed back when the main thread has taken an event: one is read only after the last. */
    private val taken = Semaphore(0)

    /** TLS over [line], once there is any. */
    @Volatile private var secured: SSLSocket? = null

    @Volatile private var open = false

    private class Outgoing(val opcode: Int, val payload: ByteArray)

    override fun start(events: RiderPipe.Events): Boolean {
        val opening = RiderHandshake.of(buildOrigin, random(RiderHandshake.KEY_BYTES))
        if (started || opening == null) return false
        started = true
        this.events = events
        worker.execute { run(opening) }
        return true
    }

    override fun transmit(text: String) = send(Outgoing(RiderFrames.TEXT, text.toByteArray(Charsets.UTF_8)))

    /** The close goes out if it can; soon after, the connection is gone whatever the other side does. */
    override fun stop() {
        events = null
        if (open) send(closing(RiderFrames.NORMAL))
        timer.schedule(::cut, if (open) CLOSE_WITHIN_MS else 0, TimeUnit.MILLISECONDS)
    }

    private fun send(frame: Outgoing) {
        if (!outbox.offer(frame)) timer.execute(::cut)
    }

    /** Ends the connection now. [line] first: closing TLS may wait for a write, and that ends with it. */
    private fun cut() {
        for (socket in listOf(line, secured)) {
            try {
                socket?.close()
            } catch (e: Exception) {
                // It is closed as far as it can be.
            }
        }
    }

    private fun run(opening: RiderHandshake) {
        val code = try {
            talk(connect(opening), opening)
        } catch (e: Exception) {
            0
        }
        // The server closed: its code goes back to it if it can, as the protocol asks.
        if (code != 0) {
            outbox.offer(closing(if (code == RiderFrames.NO_CODE) RiderFrames.NORMAL else code))
            timer.schedule(::cut, CLOSE_WITHIN_MS, TimeUnit.MILLISECONDS)
        } else {
            cut()
        }
        // Lets the writer go when nothing is queued; else its next write fails, or was the close.
        outbox.offer(LAST)
        tell { it.over(code) }
    }

    /** TLS with the system's certificate checks, and the host name check a plain TLS socket leaves out. */
    private fun connect(opening: RiderHandshake): SSLSocket {
        line.soTimeout = TransportContract.TIMEOUT_MS
        line.tcpNoDelay = true
        line.connect(InetSocketAddress(opening.host, opening.port), TransportContract.TIMEOUT_MS)
        val factory = tls ?: SSLSocketFactory.getDefault() as SSLSocketFactory
        val socket = factory.createSocket(line, opening.host, opening.port, true) as SSLSocket
        secured = socket
        socket.soTimeout = TransportContract.TIMEOUT_MS
        socket.sslParameters = socket.sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }
        socket.startHandshake()
        return socket
    }

    /** The whole conversation: the code the server closed it with, or 0 for none. */
    private fun talk(socket: SSLSocket, opening: RiderHandshake): Int {
        val input = socket.inputStream
        val output = socket.outputStream
        output.write(opening.request())
        output.flush()
        val chunk = ByteArray(CHUNK)
        var count: Int
        var used: Int
        do {
            count = input.read(chunk)
            used = if (count < 0) -1 else opening.answer(chunk, count)
        } while (used == 0)
        if (used < 0) return 0
        // From here a class may be quiet for long: LiveLink gives up on a connection that should not be.
        socket.soTimeout = 0
        open = true
        worker.execute { write(socket) }
        tell { it.up() }
        taken.acquire()
        return follow(socket, chunk.copyOfRange(used, count))
    }

    private fun follow(socket: SSLSocket, first: ByteArray): Int {
        val input = socket.inputStream
        val frames = RiderFrames()
        var chunk = first
        var count = first.size
        while (count >= 0) {
            for (what in frames.read(chunk, count)) {
                when (what) {
                    is Inbound.Message -> {
                        tell { it.came(what.text) }
                        taken.acquire()
                    }
                    // A pong too many is dropped: an answer to a later ping will do.
                    is Inbound.Ping -> outbox.offer(Outgoing(RiderFrames.PONG, what.payload))
                    is Inbound.Close -> return what.code
                    Inbound.Broken -> return 0
                }
            }
            if (chunk.size < CHUNK) chunk = ByteArray(CHUNK)
            count = input.read(chunk)
        }
        return 0
    }

    /** Sends what is queued, up to a close or the end of the connection. */
    private fun write(socket: SSLSocket) {
        try {
            val output = socket.outputStream
            while (true) {
                val next = outbox.take()
                if (next === LAST) return
                output.write(RiderFrames.write(next.opcode, next.payload, random(4)))
                output.flush()
                if (next.opcode == RiderFrames.CLOSE) return
            }
        } catch (e: Exception) {
            cut()
        }
    }

    private fun tell(what: (RiderPipe.Events) -> Unit) = post(
        Runnable {
            try {
                events?.let(what)
            } finally {
                taken.release()
            }
        },
    )

    private companion object {
        const val OUTBOX = 8
        const val CHUNK = 8 * 1024
        const val CLOSE_WITHIN_MS = 1000L
        const val IDLE_S = 1L
        val LAST = Outgoing(RiderFrames.CLOSE, ByteArray(0))
        val secure = SecureRandom()

        fun closing(code: Int) = Outgoing(RiderFrames.CLOSE, RiderFrames.closePayload(code))

        fun random(size: Int) = ByteArray(size).also(secure::nextBytes)

        // Shared by every connection; a thread with nothing to do is gone after [IDLE_S].
        val daemon = ThreadFactory { r -> Thread(r, "classbeat-live").apply { isDaemon = true } }
        val worker = ThreadPoolExecutor(0, Int.MAX_VALUE, IDLE_S, TimeUnit.SECONDS, SynchronousQueue(), daemon)
        val timer = ScheduledThreadPoolExecutor(1, daemon).apply {
            setKeepAliveTime(IDLE_S, TimeUnit.SECONDS)
            allowCoreThreadTimeOut(true)
        }
    }
}
