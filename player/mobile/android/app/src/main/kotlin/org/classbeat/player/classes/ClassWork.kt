package org.classbeat.player.classes

import java.util.concurrent.Executor
import java.util.concurrent.Executors

/**
 * Where the class cache's work is done (issue #1215): one piece at a time, in the order asked for, so a
 * wipe asked for after a write comes after it. Asked on the main thread and answered there. Neither ever
 * waits for the other. [ClassQueue] is the phone's.
 */
interface ClassWork {
    /**
     * Does [job] off the main thread, then [then] on it, with what [job] gave or threw. By then anything may
     * have changed: [job] checks whose work it is when it starts, and [then] whose answer it is.
     */
    fun <T> run(job: () -> T, then: (Result<T>) -> Unit)
}

/**
 * Wipes [cache] after all that was asked for before. When it does not finish, what is left is nobody's, and
 * the next pairing, of the same account too, finishes it before anything is read or synced ([ClassCache.bind]).
 * Only [cache] itself remembers that, so only until the app restarts or its activity is made anew. After that,
 * classes whose state file could not be deleted are used again for the same account, and wiped for another
 * one (ADR 0011, section 5).
 */
fun ClassWork.forget(cache: ClassCache) = run({ cache.clear() }) {}

/**
 * The phone's [ClassWork]. [post] runs what it is given on the main thread. There is one thread for the whole
 * process, not one for each activity: the caches of two activities are the same files, so what one that is
 * gone was still doing, a wipe too, is done before the next one's first read.
 */
class ClassQueue(private val post: (Runnable) -> Unit, private val worker: Executor = shared) : ClassWork {
    override fun <T> run(job: () -> T, then: (Result<T>) -> Unit) = worker.execute {
        val out = try {
            Result.success(job())
        } catch (e: Exception) {
            Result.failure(e)
        }
        post(Runnable { then(out) })
    }

    private companion object {
        val shared: Executor = Executors.newSingleThreadExecutor { Thread(it, "classbeat-classes").apply { isDaemon = true } }
    }
}
