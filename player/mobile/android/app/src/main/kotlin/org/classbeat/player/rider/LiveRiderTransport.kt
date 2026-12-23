package org.classbeat.player.rider

import org.classbeat.player.backend.BackendTransport
import org.classbeat.player.backend.Calls
import org.classbeat.player.backend.HttpAnswer
import org.classbeat.player.backend.Json
import org.classbeat.player.backend.TransportContract

/**
 * Rider mode's real transport (issue #1171, ADR 0011 sections 3 and 8): the join is one of the fixed
 * backend calls ([Calls.liveJoin]), and each live link runs on one [RiderPipe], which carries text
 * and decides nothing. What a link does with it is here: when it counts as open, lost or quiet, and
 * what the session hears. Pure: the network is in BackendTransport.kt and RiderSocket.kt. Every
 * method runs on the main thread.
 *
 * [later] runs something after so many milliseconds; [pipe] makes a new pipe for each link.
 */
class LiveRiderTransport(
    private val origin: String,
    private val calls: BackendTransport,
    private val later: (Int, () -> Unit) -> Unit,
    private val pipe: () -> RiderPipe,
) : RiderTransport {
    private var link: LiveLink? = null
    private var away = false

    override fun join(session: String, nickname: String, answer: (HttpAnswer) -> Unit) =
        calls.send(Calls.liveJoin(origin, session, nickname), answer)

    /** While the app is in the background the link waits, and connects once the app is back. */
    override fun open(listener: RiderLink.Listener): RiderLink {
        val opened = LiveLink(listener, pipe(), later)
        link = opened
        if (!away) opened.begin()
        return opened
    }

    /** The app left the screen: the link is lost, and nothing connects until [shown]. */
    fun hidden() {
        away = true
        link?.lose()
    }

    /** The app is back: a link asked for meanwhile connects now. */
    fun shown() {
        if (!away) return
        away = false
        link?.begin()
    }
}

/** One connection's text: the platform's in the app (RiderSocket.kt), a fake in the tests. Used once. */
interface RiderPipe {
    /**
     * Starts to connect, for [events], which hears of it only later. False when this build may not:
     * then nothing was started and nothing follows.
     */
    fun start(events: Events): Boolean

    /** Puts out one text message. */
    fun transmit(text: String)

    /** Closes it, whatever it was doing; no event follows. */
    fun stop()

    interface Events {
        fun up()

        /** A message came: its text, or null when it was not text. */
        fun came(text: String?)

        /** It is over, with the code the server closed it with, or any other number for none. */
        fun over(code: Int)
    }
}

/** One live link on its pipe. Its listener hears of its end once, and nothing after [close]. */
class LiveLink(
    /** Null once the link is over. */
    private var listener: RiderLink.Listener?,
    private val pipe: RiderPipe,
    private val later: (Int, () -> Unit) -> Unit,
) : RiderLink, RiderPipe.Events {
    private var begun = false
    private var isUp = false
    private var hostIn = true

    /** Counts the messages, so that a wait can tell whether one came meanwhile. */
    private var heard = 0

    /** Connects, within the time every backend call has. */
    internal fun begin() {
        if (begun || listener == null) return
        begun = true
        if (!pipe.start(this)) return later(0) { lose() }
        later(TransportContract.TIMEOUT_MS) { if (!isUp) lose() }
    }

    override fun send(text: String) {
        if (isUp && listener != null) pipe.transmit(text)
    }

    override fun close() {
        listener = null
        pipe.stop()
    }

    override fun up() {
        if (isUp) return
        isUp = true
        expect()
        listener?.opened()
    }

    override fun came(text: String?) {
        if (!isUp || text == null) return
        heard++
        hostIn = hostIn(text) ?: hostIn
        expect()
        listener?.text(text)
    }

    override fun over(code: Int) = end(if (code in 1000..4999) code else RiderTransport.CLOSE_LOST)

    internal fun lose() = end(RiderTransport.CLOSE_LOST)

    /** Waits for the next message while there should be one: with the instructor away there need not be. */
    private fun expect() {
        if (!hostIn) return
        val before = heard
        later(QUIET_MS) { if (heard == before) lose() }
    }

    private fun end(code: Int) {
        val told = listener ?: return
        close()
        told.closed(code)
    }

    companion object {
        /**
         * While the instructor is in, a state comes at least every 2 s (ADR 0007, section 7): a link
         * that brings nothing for this long is lost, though nothing said so. The web page's rule.
         */
        const val QUIET_MS = 10_000

        /** Whether the instructor is in, where the message says so (a state comes only from one who is). */
        private fun hostIn(text: String): Boolean? {
            val m = Json.tryParse(text).getOrNull() as? Map<*, *> ?: return null
            return when (m["type"]) {
                "welcome" -> m["hostConnected"] as? Boolean
                "host_status" -> m["connected"] as? Boolean
                "rider_state" -> true
                else -> null
            }
        }
    }
}
