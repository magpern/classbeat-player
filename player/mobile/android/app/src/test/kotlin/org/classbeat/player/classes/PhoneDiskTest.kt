package org.classbeat.player.classes

import android.os.ParcelFileDescriptor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import java.io.File
import java.io.FileDescriptor
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.SyncFailedException

/** What the phone's own flush of a folder asks the system for (issue #1215); the other tests use TestDisk. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], shadows = [PhoneDiskTest.Opened::class])
class PhoneDiskTest {
    @get:Rule
    val tmp = TemporaryFolder()

    /** Stands in for the system's open: the JVM's own way of opening a file refuses a folder. */
    @Implements(ParcelFileDescriptor::class)
    class Opened {
        @Implementation
        fun getFileDescriptor(): FileDescriptor = given.also { calls += "flush" }

        @Implementation
        fun close() {
            calls += "close"
        }

        companion object {
            val calls = mutableListOf<String>()

            /** What the flush is asked of: one that is not open fails to be flushed. */
            var given = FileDescriptor()
            var opens = true

            @JvmStatic
            @Implementation
            fun open(file: File, mode: Int): ParcelFileDescriptor {
                calls += "open ${file.path} ${mode == ParcelFileDescriptor.MODE_READ_ONLY}"
                if (!opens) throw FileNotFoundException()
                return Shadow.newInstanceOf(ParcelFileDescriptor::class.java)
            }
        }
    }

    private val classes = File("/data/classes")

    @Before
    fun clean() {
        Opened.calls.clear()
        Opened.opens = true
    }

    @Test
    fun `a folder is opened to be read, flushed and closed`() {
        FileOutputStream(tmp.newFile()).use {
            Opened.given = it.fd
            PhoneDisk.names(classes)
        }
        assertEquals(listOf("open /data/classes true", "flush", "close"), Opened.calls)
    }

    @Test
    fun `a folder that could not be opened or flushed is an error, and is closed`() {
        Opened.given = FileDescriptor()
        assertThrows(SyncFailedException::class.java) { PhoneDisk.names(classes) }
        assertEquals(listOf("open /data/classes true", "flush", "close"), Opened.calls)
        clean()
        Opened.opens = false
        assertTrue(assertThrows(IOException::class.java) { PhoneDisk.names(classes) } is FileNotFoundException)
        assertEquals(listOf("open /data/classes true"), Opened.calls)
    }

    @Test
    fun `a file's bytes are flushed, and one that could not be is an error`() {
        val file = tmp.newFile()
        val out = FileOutputStream(file)
        PhoneDisk.bytes(file, out)
        out.close()
        assertThrows(SyncFailedException::class.java) { PhoneDisk.bytes(file, out) }
    }
}
