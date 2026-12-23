package org.classbeat.player.classes

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import java.io.File
import java.io.FileDescriptor
import java.io.IOException

/** What the phone's own flush of a folder asks the system for (issue #1215); the JVM's stand-in is TestDisk. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], shadows = [PhoneDiskTest.OsCalls::class])
class PhoneDiskTest {
    @Implements(Os::class)
    class OsCalls {
        companion object {
            val calls = mutableListOf<String>()
            var fails: String? = null

            private fun call(name: String) {
                calls += name
                if (name.startsWith(fails ?: return)) throw ErrnoException(name, OsConstants.EIO)
            }

            @JvmStatic
            @Implementation
            fun open(path: String, flags: Int, mode: Int): FileDescriptor {
                call("open $path ${flags == OsConstants.O_RDONLY} $mode")
                return FileDescriptor()
            }

            @JvmStatic
            @Implementation
            fun fsync(fd: FileDescriptor) = call("fsync")

            @JvmStatic
            @Implementation
            fun close(fd: FileDescriptor) = call("close")
        }
    }

    private val whole = listOf("open /data/classes true 0", "fsync", "close")

    @Before
    fun clean() {
        OsCalls.calls.clear()
        OsCalls.fails = null
    }

    @Test
    fun `a folder is opened to be read, flushed and closed`() {
        PhoneDisk.names(File("/data/classes"))
        assertEquals(whole, OsCalls.calls)
    }

    @Test
    fun `a folder that could not be flushed is an error, and is closed`() {
        for ((call, made) in listOf("open" to whole.take(1), "fsync" to whole, "close" to whole)) {
            clean()
            OsCalls.fails = call
            assertThrows(IOException::class.java) { PhoneDisk.names(File("/data/classes")) }
            assertEquals(made, OsCalls.calls)
        }
    }
}
