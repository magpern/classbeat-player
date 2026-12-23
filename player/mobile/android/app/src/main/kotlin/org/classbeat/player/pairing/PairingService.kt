package org.classbeat.player.pairing

import org.classbeat.player.backend.BackendTransport
import org.classbeat.player.backend.Calls
import org.classbeat.player.pairing.PairingMachine.Effect
import org.classbeat.player.pairing.PairingMachine.Event
import org.classbeat.player.pairing.PairingMachine.State
import org.classbeat.player.pairing.PairingProtocol.Device

/** What the pairing needs from the device, each one small enough to fake in a test. */
interface PairingPorts {
    fun now(): Long

    /** Runs [run] once, on the main thread, at [time] (a later call for the same pairing replaces nothing: the machine ignores stale wakes). */
    fun at(time: Long, run: () -> Unit)

    /**
     * Opens the pairing page in the system browser or a Custom Tab, never in the app's web view. False when none could open it.
     * Called only by "Open the site" on the pairing screen, never when the code arrives.
     */
    fun openPage(page: String): Boolean

    /** Deletes every cached class: the pairing that fetched them is gone. */
    fun forgetCache()
}

/** What a screen may show of the pairing: never the token, never the device code. */
sealed class PairingView {
    data class Unpaired(val notice: PairingMachine.Notice?) : PairingView()

    object Starting : PairingView()

    data class Waiting(val userCode: String, val page: String, val expiresAt: Long) : PairingView()

    /** [notice] says why a "pair again" ended without a new pairing. */
    data class Paired(val email: String?, val deviceName: String?, val expired: Boolean, val notice: PairingMachine.Notice?) : PairingView()
}

/**
 * Runs [PairingMachine] against the device (ADR 0011 §5): the transport, the Keystore-backed store
 * and the timer. It never opens the pairing page: only the screen's "Open the site" does. Pure:
 * every side effect goes through a port. Not thread-safe: called on the main thread only (but see
 * [state]), and the transport and the timer answer there.
 *
 * [origin] is the backend fixed in the build (null when the build holds none it may call); a stored
 * record from any other backend is deleted, never used.
 */
class PairingService(
    private val origin: String?,
    private val allowLoopbackHttp: Boolean,
    private val version: String,
    private val transport: BackendTransport,
    private val store: SecretStore,
    private val ports: PairingPorts,
) {
    /**
     * Changed on the main thread only. Volatile, as is [closed]: the class cache's work asks which pairing is
     * held when it starts, off the main thread (issue #1215), by [credential], [holder] and [holding] and by
     * nothing else here. A [State] never changes, and each of them reads it once.
     */
    @Volatile
    var state: State = PairingMachine.INITIAL
        private set

    /** After every change, for the screen. */
    var changed: () -> Unit = {}

    /** The token was deleted (unpaired here, revoked or unknown on the site): instructor mode closes. */
    var forgotten: () -> Unit = {}

    private val queue = ArrayDeque<Event>()
    private var running = false

    /** The activity is gone ([close]). */
    @Volatile
    private var closed = false

    /**
     * Reads the stored pairing once, at start. A record that is not one or is for another backend is deleted.
     * With no pairing for certain the classes go again: the app may have been stopped after the last one was
     * deleted and before its classes were (issue #1215). A store that cannot be read says nothing, and nothing goes.
     */
    fun load() {
        val text = store.load()
        val record = text?.let { PairingRecord.parse(it, allowLoopbackHttp) }?.takeIf { it.origin == origin }
        if (text != null && record == null) {
            store.delete()
            ports.forgetCache()
        } else if (text == null && store.unpaired()) {
            ports.forgetCache()
        }
        dispatch(Event.Loaded(record))
    }

    /** Pair, or pair again after the token expired. */
    fun begin() = dispatch(Event.Begin(origin, store.available()))

    /** Unpair when paired; Cancel while pairing. */
    fun unpair() = dispatch(Event.Unpair)

    /** Cancel (or Back) on a pairing screen: stops an attempt, never ends a pairing held. */
    fun cancel() {
        if (state is State.Starting || state is State.Waiting) dispatch(Event.Unpair)
    }

    /** The pairing screen closed: a notice it showed is not shown again. */
    fun seen() = dispatch(Event.Seen)

    /** A player call was refused with a 401 that ends or pauses the pairing (sync, list). */
    fun refused(refusal: PairingProtocol.Refusal) {
        val s = state as? State.Paired ?: return
        dispatch(Event.Checked(s.attempt, if (refusal == PairingProtocol.Refusal.GONE) Device.Gone else Device.Expired))
    }

    /**
     * `GET /api/player/device` was answered for the pairing with [token]: a sync asks it to learn the
     * account. An answer about any other pairing changes nothing.
     */
    fun checked(token: String, answer: Device) {
        val s = state as? State.Paired ?: return
        if (s.record.token == token) dispatch(Event.Checked(s.attempt, answer))
    }

    /**
     * The activity that made this is being destroyed, and the next one reads the store itself. From here
     * no answer changes, stores or deletes anything, no pairing is held, and a token that still arrives
     * is given back. Not an unpair: the store and the classes stay.
     */
    fun close() {
        closed = true
        changed = {}
        forgotten = {}
    }

    /** Whether a pairing is held, expired or not: instructor mode may open, and shows "pair again" when expired. */
    fun paired(): Boolean = state is State.Paired

    /** The record to call the backend with: paired, not expired, and for the build's backend. Null otherwise. */
    fun credential(): PairingRecord? {
        val s = (state as? State.Paired)?.takeIf { !closed } ?: return null
        return s.record.takeIf { !s.expired && it.origin == origin }
    }

    /**
     * The pairing whose account's classes may be shown: the one held, expired or not, also while a
     * "pair again" from it runs. Null when none is held, so nothing cached is shown.
     */
    fun holder(): PairingRecord? = held()?.record

    /**
     * Tells the pairing of [holder] from any other this service held, also one of the same account; null
     * when none is held. A number that says nothing of the pairing.
     */
    fun holding(): Int? = held()?.since

    private fun held(): State.Paired? = when (val s = state) {
        is State.Paired -> s
        is State.Waiting -> s.back
        is State.Starting -> s.back
        is State.Unpaired -> null
    }.takeIf { !closed }

    /** Every secret this phone holds now, for the answer guard: the tokens (one kept in `back`) and the device code. */
    fun secrets(): List<String> = when (val s = state) {
        is State.Paired -> listOf(s.record.token)
        is State.Waiting -> listOfNotNull(s.deviceCode, s.back?.record?.token)
        is State.Starting -> listOfNotNull(s.back?.record?.token)
        is State.Unpaired -> emptyList()
    }

    fun view(): PairingView = when (val s = state) {
        is State.Unpaired -> PairingView.Unpaired(s.notice)
        is State.Starting -> PairingView.Starting
        is State.Waiting -> PairingView.Waiting(s.userCode, s.page, s.expiresAt)
        is State.Paired -> PairingView.Paired(s.record.email, s.deviceName, s.expired, s.notice)
    }

    /** Events queue: an effect that answers at once (the store) never re-enters the machine. */
    private fun dispatch(event: Event) {
        if (closed) {
            val late = (event as? Event.Polled)?.answer as? PairingProtocol.Poll.Ok ?: return
            return run(Effect.Revoke(PairingRecord(event.origin, late.token, late.email, late.accountId)))
        }
        queue.addLast(event)
        if (running) return
        running = true
        try {
            while (queue.isNotEmpty()) {
                val step = PairingMachine.step(state, queue.removeFirst(), ports.now())
                state = step.state
                step.effects.forEach(::run)
                changed()
            }
        } finally {
            running = false
        }
    }

    private fun run(effect: Effect) {
        when (effect) {
            is Effect.StartCall -> transport.send(Calls.pairingStart(effect.origin, version)) {
                dispatch(Event.Started(effect.attempt, PairingProtocol.parseStart(it, effect.origin)))
            }
            is Effect.Wake -> ports.at(effect.at) { dispatch(Event.PollDue(effect.attempt)) }
            is Effect.PollCall -> transport.send(Calls.pairingToken(effect.origin, effect.deviceCode)) {
                dispatch(Event.Polled(effect.attempt, effect.origin, PairingProtocol.parsePoll(it)))
            }
            is Effect.Save -> queue.addLast(Event.Saved(effect.attempt, store.save(effect.record.text())))
            is Effect.Check -> transport.send(Calls.device(effect.record.origin, effect.record.token)) {
                dispatch(Event.Checked(effect.attempt, PairingProtocol.parseDevice(it)))
            }
            // Not kept is no failure here (Effect.Keep), and the answer needs no event.
            is Effect.Keep -> store.save(effect.record.text())
            Effect.ForgetCache -> ports.forgetCache()
            Effect.Forget -> {
                store.delete()
                ports.forgetCache()
                forgotten()
            }
            // Given back to the backend, best effort: any answer, a 401 or no network, changes nothing here.
            is Effect.Revoke -> transport.send(Calls.revoke(effect.record.origin, effect.record.token)) {}
        }
    }
}
