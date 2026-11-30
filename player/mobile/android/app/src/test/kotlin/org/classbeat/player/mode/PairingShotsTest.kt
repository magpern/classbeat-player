package org.classbeat.player.mode

import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The native pairing pages as pictures (issue #1014, 9): the code, the waiting line and a plate, at every
 * window size the issue names, drawn into `app/build/pairing-shots/` for the Designer, which CI keeps as an
 * artifact. The test fails when a picture is missing or empty, so the build cannot go green without them.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class PairingShotsTest {
    private val states = mapOf(
        "code" to PairingHarness.screen(PairingHarness.code),
        "waiting" to PairingHarness.screen(PairingHarness.code, returned = true),
        "plate-refused" to PairingHarness.plate,
    )

    @Test
    fun `every state has a picture at every size`() {
        val out = File("build/pairing-shots")
        out.listFiles()?.forEach { it.delete() }
        for ((name, screen) in states) for ((w, h) in PairingHarness.sizes) PairingHarness.show(w, h, screen, 2f, touch = true).png(File(out, "android-pair-$name-${w}x$h.png"))
        for (name in states.keys) for ((w, h) in PairingHarness.sizes) {
            val file = File(out, "android-pair-$name-${w}x$h.png")
            assertTrue("${file.name} is missing or empty", file.isFile && file.length() > 1000)
        }
        assertTrue(out.listFiles()!!.size == states.size * PairingHarness.sizes.size)
    }
}
