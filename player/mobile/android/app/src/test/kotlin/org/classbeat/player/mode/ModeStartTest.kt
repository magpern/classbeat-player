package org.classbeat.player.mode

import org.classbeat.player.policy.Mode
import org.classbeat.player.policy.ModePolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What a start drops, by the mode the app ended in, and wherever the app is stopped on the way to rider mode. */
class ModeStartTest {
    /** What outlives the app: the stored mode, the mark of a switch, and what each part still holds. */
    private class Phone(var mode: String?, var marked: Boolean = false) {
        val held = ModePolicy.TEARDOWN.toMutableSet()
    }

    private class Paired(override val paired: Boolean, override val secureLock: Boolean) : Device

    /** One run of the app. Once [left] more steps have changed the phone it is stopped, and nothing it does counts. */
    private class Run(val phone: Phone, val stuck: String? = null) : ModeStore, ModeEffects {
        val log = mutableListOf<String>()
        val opened = mutableListOf<Mode>()
        var left = Int.MAX_VALUE

        /** The end of the last part's drop, when the test holds it. */
        var held: ((Throwable?) -> Unit)? = null
        var holds = false
        var storeFails = false

        fun step(name: String, change: () -> Unit) {
            if (left == 0) return
            left -= 1
            log += name
            change()
        }

        override fun read() = phone.mode
        override fun write(value: String) {
            if (storeFails) error("disk full")
            step("write $value") { phone.mode = value }
        }

        override fun wipePending() = phone.marked
        override fun setWipePending(pending: Boolean) = step(if (pending) "mark" else "unmark") { phone.marked = pending }

        override fun open(mode: Mode) {
            if (left == 0) return
            log += "open $mode"
            opened += mode
        }

        override fun closeBridge() = Unit
        override fun askLock() { log += "askLock" }
        override fun showNoLock() = Unit
        override fun askRiderQuestion() = Unit
        override fun showSwitching(mode: Mode) = Unit
        override fun fatal(failed: List<String>) { log += "fatal $failed" }

        fun holder(paired: Boolean = true, lock: Boolean = true) = ModeHolder(
            this,
            Paired(paired, lock),
            this,
            ModePolicy.TEARDOWN.map { name ->
                Teardown(name) { done ->
                    if (name == stuck) error("stuck")
                    step("drop $name") { phone.held -= name }
                    if (holds && name == ModePolicy.TEARDOWN.last()) held = done else done(null)
                }
            },
        )
    }

    private val drops = ModePolicy.TEARDOWN.map { "drop $it" }
    private val switch = listOf("mark", "write rider") + drops + listOf("unmark", "open RIDER")
    private val start = listOf("mark") + drops + listOf("unmark", "write rider", "open RIDER")

    @Test
    fun `a start after instructor mode drops every part before rider mode opens, paired or not`() {
        for ((paired, lock) in listOf(true to true, true to false, false to true, false to false)) {
            val run = Run(Phone("instructor"))
            run.holder(paired, lock).start()
            assertEquals(start + if (paired && lock) listOf("askLock") else emptyList(), run.log)
        }
    }

    @Test
    fun `a rider who never left rider mode keeps everything`() {
        for (stored in listOf("rider", null, "", "INSTRUCTOR")) {
            val run = Run(Phone(stored))
            run.holder().start()
            assertEquals(listOf("write rider", "open RIDER"), run.log)
            assertEquals(ModePolicy.TEARDOWN.toSet(), run.phone.held)
        }
    }

    /** Wherever [act] is stopped, the start after it opens rider mode with nothing left, and leaves no mark. */
    private fun stoppedAnywhere(all: List<String>, ready: (Run) -> ModeHolder, act: (ModeHolder) -> Unit) {
        // Every step of a switch, and the last time all of them but the page's opening.
        for (steps in all.indices) {
            val phone = Phone("instructor")
            val cut = Run(phone)
            val holder = ready(cut)
            phone.held += ModePolicy.TEARDOWN
            cut.log.clear()
            cut.left = steps
            act(holder)
            assertEquals(all.take(steps), cut.log)
            val next = Run(phone)
            next.holder(lock = false).start()
            assertEquals("$steps", listOf(Mode.RIDER), next.opened)
            assertTrue("$steps: ${phone.held}", phone.held.isEmpty())
            assertFalse("$steps", phone.marked)
            assertEquals("$steps", "rider", phone.mode)
        }
    }

    @Test
    fun `a start after instructor mode that is stopped anywhere leaves nothing at the next one`() =
        stoppedAnywhere(start, { it.holder(lock = false) }) { it.start() }

    @Test
    fun `a start stopped before rider mode is stored asks for the lock at the next one`() {
        for (steps in 0..start.indexOf("write rider")) {
            val phone = Phone("instructor")
            Run(phone).apply { left = steps }.holder().start()
            assertEquals("$steps", "instructor", phone.mode)
            val next = Run(phone)
            next.holder().start()
            assertEquals("$steps", start + "askLock", next.log)
        }
    }

    @Test
    fun `a start that cannot store rider mode opens nothing, and the next one makes it again`() {
        val phone = Phone("instructor")
        val run = Run(phone).apply { storeFails = true }
        run.holder().start()
        assertEquals("fatal [${ModeHolder.STORE}]", run.log.last())
        assertTrue(run.opened.isEmpty())
        val next = Run(phone)
        next.holder().start()
        assertEquals(start + "askLock", next.log)
    }

    /** What the end of a drop does once the activity is gone: nothing, and the next start drops everything again. */
    private fun goneWhileDropping(stored: String, error: Throwable?, act: (ModeHolder) -> Unit) {
        val phone = Phone(stored)
        val run = Run(phone)
        val holder = run.holder()
        act(holder.also { run.holds = true })
        val before = run.log.toList()
        assertTrue(phone.marked)
        assertNull(holder.current)
        holder.close()
        run.held!!(error)
        assertEquals(before, run.log)
        assertNull(holder.current)
        assertNull(holder.pending)
        assertTrue(phone.marked)
        phone.held += ModePolicy.TEARDOWN
        val next = Run(phone)
        next.holder(lock = false).start()
        assertTrue(phone.held.isEmpty())
        assertEquals(listOf(Mode.RIDER), next.opened)
        assertFalse(phone.marked)
    }

    @Test
    fun `a drop that ends after the activity went opens nothing and keeps the mark, at a start`() {
        for (error in listOf(null, IllegalStateException())) goneWhileDropping("instructor", error) { it.start() }
    }

    @Test
    fun `a drop that ends after the activity went opens nothing and keeps the mark, on the way to instructor mode`() {
        val phone = Phone("rider")
        val run = Run(phone)
        val holder = run.holder().also { it.start(); it.askInstructor() }
        run.holds = true
        assertTrue(holder.lockAnswered(true))
        holder.close()
        run.held!!(null)
        assertEquals(listOf(Mode.RIDER), run.opened)
        assertEquals("rider", phone.mode)
        assertTrue(phone.marked)
    }

    @Test
    fun `an old drop that ends beside the next activity's start leaves its mark alone`() {
        val phone = Phone("instructor")
        val old = Run(phone).apply { holds = true }
        val gone = old.holder().also { it.start(); it.close() }
        val next = Run(phone).apply { holds = true }
        val holder = next.holder().also { it.start() }
        old.held!!(null)
        assertTrue(phone.marked)
        assertTrue(next.opened.isEmpty())
        next.held!!(null)
        assertEquals(Mode.RIDER, holder.current)
        assertFalse(phone.marked)
        assertNull(gone.current)
        assertTrue(old.opened.isEmpty())
    }

    @Test
    fun `nothing switches once the activity is gone`() {
        val run = Run(Phone("rider"))
        val holder = run.holder().also { it.start(); it.askInstructor(); it.close() }
        run.log.clear()
        assertFalse(holder.lockAnswered(true))
        assertTrue(run.log.isEmpty())
    }

    @Test
    fun `a switch to rider mode that is stopped anywhere leaves nothing at the next start`() = stoppedAnywhere(switch, { run ->
        run.holder().also { it.start(); assertTrue(it.lockAnswered(true)) }
    }) {
        it.askRider()
        it.riderAnswered(true)
    }

    @Test
    fun `a part that cannot be dropped at a start stops the app, marked, and the next start drops it`() {
        for (part in ModePolicy.TEARDOWN) {
            val phone = Phone("instructor")
            val run = Run(phone, stuck = part)
            run.holder().start()
            assertEquals("fatal [$part]", run.log.last())
            assertTrue(part, run.opened.isEmpty())
            assertTrue(part, phone.marked)
            val next = Run(phone)
            next.holder().start()
            assertEquals(part, listOf(Mode.RIDER), next.opened)
            assertTrue(part, phone.held.isEmpty())
            assertFalse(part, phone.marked)
        }
    }
}
