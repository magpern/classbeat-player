package org.classbeat.player.classes

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** The phone's queue for the class cache's work (issue #1215). The times here only end a run that hangs. */
class ClassQueueTest {
    private val jobs = ArrayDeque<Runnable>()
    private val posted = ArrayDeque<Runnable>()

    @Test
    fun `work is only asked for, done in order, and answered on the main thread's own turn`() {
        val queue = ClassQueue({ posted.addLast(it) }, { jobs.addLast(it) })
        val log = mutableListOf<String>()
        queue.run({ "one".also { log += "did one" } }) { log += it.getOrThrow() }
        queue.run({ throw IOException("two") }) { log += it.exceptionOrNull()!!.message!! }
        assertEquals("nothing is done in the call", emptyList<String>(), log)
        while (jobs.isNotEmpty()) jobs.removeFirst().run()
        assertEquals("nothing is answered from the work", listOf("did one"), log)
        while (posted.isNotEmpty()) posted.removeFirst().run()
        assertEquals(listOf("did one", "one", "two"), log)
    }

    @Test
    fun `only an exception is an answer, as before`() {
        val queue = ClassQueue({ posted.addLast(it) }, { it.run() })
        val failed = runCatching { queue.run({ throw StackOverflowError() }) {} }
        assertTrue(failed.exceptionOrNull() is StackOverflowError)
        assertTrue(posted.isEmpty())
    }

    @Test
    fun `every queue of the process has the one thread, which is not the caller's`() {
        val answers = LinkedBlockingQueue<Runnable>()
        val threads = mutableListOf<Thread>()
        val log = mutableListOf<Int>()
        for (n in 1..4) ClassQueue(answers::add).run({
            log += n
            Thread.currentThread()
        }) { threads += it.getOrThrow() }
        repeat(4) { checkNotNull(answers.poll(60, TimeUnit.SECONDS)) { "it hangs" }.run() }
        assertEquals(listOf(1, 2, 3, 4), log)
        threads.forEach { assertSame(threads.first(), it) }
        assertNotSame(Thread.currentThread(), threads.first())
        assertTrue("it never keeps the process", threads.first().isDaemon)
    }
}
