package org.classbeat.player.mode

import org.classbeat.player.pairing.PairingView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The native screens as pictures (issues #1014 and #1263): the pairing code, the waiting line and a plate at every
 * window size the issue names, and those, the switching screen and the questions on the phones at the default and
 * the largest text size, drawn into `app/build/pairing-shots/` for the Designer, which CI keeps as an artifact.
 * The test fails when a picture is missing or empty, so the build cannot go green without them.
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

    private fun paired(email: String): (ModeScreens) -> Unit = { screens ->
        val screen = PairingHarness.screen(PairingView.Paired(email, "Phone", false, null))
        screens.screen(screen.lead, screen.act, screen.keys.map { k -> ModeScreens.Key(k.label, k.main) {} }, screen.focus)
    }

    /** The other native screens, and the largest text size the system offers. */
    private val others: Map<String, (ModeScreens) -> Unit> = mapOf(
        "switching" to { it.switching(rider = true) },
        "no-lock" to { it.noLock({}, {}) },
        "rider-question" to { it.riderQuestion({}, {}) },
        "unpair-question" to { it.unpairQuestion({}, {}) },
        "pair-paired-long-address" to paired("anna-lena.svensson@cycling.example"),
        "pair-paired-very-long-address" to paired("a.very.long.name.of.an.instructor.somewhere@a-cycling-club-with-a-long-name.example.test"),
    )
    private val phones = listOf(390 to 844, 844 to 390, 360 to 640, 640 to 360)
    private val largest = 2f

    @Test
    fun `every state has a picture at every size`() {
        val out = File("build/pairing-shots")
        out.listFiles()?.forEach { it.delete() }
        val wanted = mutableListOf<File>()
        fun keep(name: String, shown: Shown) {
            wanted += File(out, "$name.png").also(shown::png)
            // What a scroll is needed for: the whole page as well.
            if (shown.page.height > shown.scroll.height) wanted += File(out, "$name-whole.png").also(shown::wholePng)
        }
        for ((name, screen) in states) {
            for ((w, h) in PairingHarness.sizes) keep("android-pair-$name-${w}x$h", PairingHarness.show(w, h, screen, 2f, touch = true))
            for ((w, h) in phones) keep("android-pair-$name-${w}x$h-largest-text", PairingHarness.show(w, h, screen, 2f, touch = true, fontScale = largest))
        }
        for ((name, put) in others) for ((w, h) in phones) {
            keep("android-$name-${w}x$h", PairingHarness.open(w, h, 2f, touch = true, put = put))
            keep("android-$name-${w}x$h-largest-text", PairingHarness.open(w, h, 2f, touch = true, fontScale = largest, put = put))
        }
        for (file in wanted) assertTrue("${file.name} is missing or empty", file.isFile && file.length() > 1000)
        assertEquals(wanted.size, out.listFiles()!!.size)
    }
}
