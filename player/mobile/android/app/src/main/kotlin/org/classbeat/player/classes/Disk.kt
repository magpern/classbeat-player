package org.classbeat.player.classes

import java.io.File
import java.io.FileOutputStream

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
 * The phone's disk. A file's own flush says nothing of its name, which is written with its folder. A folder
 * is opened to be read, as a file is, and flushed the same way: the app's private storage, where the classes
 * are, takes that for a folder too.
 */
object PhoneDisk : Disk {
    override fun bytes(file: File, out: FileOutputStream) = out.fd.sync()

    override fun names(folder: File) =
        android.os.ParcelFileDescriptor.open(folder, android.os.ParcelFileDescriptor.MODE_READ_ONLY).use { it.fileDescriptor.sync() }
}
