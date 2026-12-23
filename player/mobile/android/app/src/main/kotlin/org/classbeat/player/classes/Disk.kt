package org.classbeat.player.classes

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * Puts what was written on the disk (issue #1215). The system keeps a write in memory for a while and decides
 * the order in which writes reach the disk, so after a system crash or a power loss a later one can be there
 * and an earlier one not. Each call returns once its part is written out, and throws when it is not.
 */
interface Disk {
    /** The bytes of [file], which is open as [out]. */
    fun bytes(file: File, out: FileOutputStream)

    /** The names in [folder]: what got one there, by a rename too, and what lost one. */
    fun names(folder: File)
}

/**
 * The phone's disk. A file's own flush says nothing of its name, which is written with its folder. Java has no
 * call that is promised to flush a folder, so this is the system's own; the app's private storage, where the
 * classes are, takes it for a folder as for a file.
 */
object PhoneDisk : Disk {
    override fun bytes(file: File, out: FileOutputStream) = out.fd.sync()

    override fun names(folder: File) = try {
        val fd = Os.open(folder.path, OsConstants.O_RDONLY, 0)
        try {
            Os.fsync(fd)
        } finally {
            Os.close(fd)
        }
    } catch (e: ErrnoException) {
        throw IOException("the names were not flushed", e)
    }
}
