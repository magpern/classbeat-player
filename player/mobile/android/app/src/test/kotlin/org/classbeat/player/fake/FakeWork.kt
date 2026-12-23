package org.classbeat.player.fake

import org.classbeat.player.classes.ClassCache
import org.classbeat.player.classes.ClassWork
import org.classbeat.player.classes.Disk
import org.junit.Assert.assertTrue
import java.io.File
import java.io.FileOutputStream
import java.nio.channels.FileChannel
import java.nio.file.StandardOpenOption

/**
 * The class cache's work in the tests (issue #1215): done at once, on the test's own thread, or held until a
 * test lets it go, so what comes in between is the test's to say and no test waits for a thread.
 */
class HeldWork : ClassWork {
    /** True: work waits for [begin], and what it gave for [deliver]. */
    var holds = false

    /** Whether a piece of work is being done now. */
    var inside = false
        private set
    private val jobs = ArrayDeque<() -> (() -> Unit)>()
    private val answers = ArrayDeque<() -> Unit>()

    override fun <T> run(job: () -> T, then: (Result<T>) -> Unit) {
        val piece = {
            inside = true
            val out = try {
                Result.success(job())
            } catch (e: Exception) {
                Result.failure(e)
            } finally {
                inside = false
            }
            { then(out) }
        }
        if (holds) jobs.addLast(piece) else piece()()
    }

    /** Does the work asked for so far. */
    fun begin() {
        while (jobs.isNotEmpty()) answers.addLast(jobs.removeFirst()())
    }

    /** Gives the answers of the work that is done. */
    fun deliver() {
        while (answers.isNotEmpty()) answers.removeFirst()()
    }

    /** Everything, with what comes of it, one piece after the other. */
    fun finish() {
        while (jobs.isNotEmpty() || answers.isNotEmpty()) {
            begin()
            deliver()
        }
    }

    /** [cache], failing the test when it is used anywhere but in a piece of this work. */
    fun watch(cache: ClassCache): ClassCache = Watched(cache, this)
}

/** Each use is written out: one left to delegation would go unwatched. */
private class Watched(private val cache: ClassCache, private val work: HeldWork) : ClassCache {
    private fun inner(): ClassCache {
        assertTrue("the cache is used on the main thread", work.inside)
        return cache
    }

    override fun bind(account: String) = inner().bind(account)

    override fun cursor() = inner().cursor()

    override fun eachSaved(visit: (String, ClassCache.Saved) -> Unit) = inner().eachSaved(visit)

    override fun held(going: () -> Unit) = inner().held(going)

    override fun ids() = inner().ids()

    override fun whole(id: String) = inner().whole(id)

    override fun put(account: String, id: String, hash: String, text: String) = inner().put(account, id, hash, text)

    override fun remove(account: String, id: String) = inner().remove(account, id)

    override fun skipped() = inner().skipped()

    override fun commit(account: String, cursor: Long, skipped: Set<String>) = inner().commit(account, cursor, skipped)

    override fun clear() = inner().clear()
}

/** The JVM's disk: a folder's names are flushed as [org.classbeat.player.classes.PhoneDisk] does, with Java's own call. */
open class TestDisk : Disk {
    override fun bytes(file: File, out: FileOutputStream) = out.fd.sync()

    override fun names(folder: File) = FileChannel.open(folder.toPath(), StandardOpenOption.READ).use { it.force(true) }
}
