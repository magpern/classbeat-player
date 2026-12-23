package org.classbeat.player.mode

import android.text.Spanned
import android.text.style.RelativeSizeSpan
import android.view.View
import android.widget.TextView
import org.classbeat.player.mode.PairingHarness.CODE
import org.classbeat.player.pairing.PairingView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * What is never wrapped has its own limit when the text is grown (docs/design/app.md, issue #1271): the pairing code
 * and an e-mail address grow as far as their line holds them, and the other text grows on, below the code.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class OwnLimitTest {
    private val codes = mapOf(
        "code" to PairingHarness.screen(PairingHarness.code),
        "waiting" to PairingHarness.screen(PairingHarness.code, returned = true),
        "no lock" to PairingHarness.screen(PairingHarness.code, returned = true, secureLock = false),
    )
    private val windows = PairingHarness.sizes + listOf(320 to 568, 568 to 320, 412 to 915)

    private fun paired(email: String, w: Int, h: Int, fontScale: Float) =
        PairingHarness.show(w, h, PairingHarness.screen(PairingView.Paired(email, "Phone", false, null)), 2f, touch = true, fontScale = fontScale)

    private fun said(shown: Shown) = shown.startingWith("Paired as")

    /** The size of [view]'s text at the "@". */
    private fun addressSize(view: TextView): Float {
        val spans = (view.text as? Spanned)?.getSpans(view.text.indexOf('@'), view.text.indexOf('@') + 1, RelativeSizeSpan::class.java)
        return view.textSize * (spans?.firstOrNull()?.sizeChange ?: 1f)
    }

    private fun lineOf(view: TextView, at: Int) = view.layout.getLineForOffset(at)

    @Test
    fun `the code stays the largest text and on one line at every size and width`() {
        for ((name, screen) in codes) for ((w, h) in windows) for (scale in listOf(1f, 1.15f, 1.3f, 1.5f, 1.8f, 2f)) {
            val shown = PairingHarness.show(w, h, screen, 2f, touch = true, fontScale = scale)
            val where = "$name $w x $h at $scale"
            val code = shown.text(CODE)
            assertEquals(where, 1, code.layout.lineCount)
            assertTrue(where, code.layout.getLineMax(0) <= code.width)
            for (other in shown.texts().filter { it !== code }) assertTrue("$where '${other.text}'", other.textSize < code.textSize)
        }
    }

    @Test
    fun `in a narrow window the other text stops below the code`() {
        // Beside another app: only here does the system's largest size bring the title as far as the code.
        for ((w, h) in listOf(200 to 640, 240 to 640, 280 to 640)) for ((name, screen) in codes) {
            val shown = PairingHarness.show(w, h, screen, 2f, touch = true, fontScale = 2f)
            val code = shown.text(CODE)
            for (other in shown.texts().filter { it !== code }) {
                assertTrue("$name $w x $h '${other.text}': ${other.textSize} by ${code.textSize}", other.textSize * 1.05f <= code.textSize + 0.01f)
            }
        }
    }

    @Test
    fun `the other text grows on after the code has filled its line`() {
        for ((w, h) in listOf(360 to 640, 390 to 844, 640 to 360)) {
            val usual = PairingHarness.show(w, h, codes.getValue("code"), 2f, touch = true)
            val shown = PairingHarness.show(w, h, codes.getValue("code"), 2f, touch = true, fontScale = 2f)
            val code = shown.text(CODE)
            val own = code.textSize / usual.text(CODE).textSize
            val others = shown.text("Pair this phone").textSize / usual.text("Pair this phone").textSize
            assertTrue("$w x $h: $others over $own", others > own * 1.04f)
            // As large as its line holds: the next step up is wider.
            code.setTextSize(android.util.TypedValue.COMPLEX_UNIT_PX, code.textSize / 0.95f)
            code.measure(View.MeasureSpec.makeMeasureSpec(code.width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
            assertTrue("$w x $h", code.layout.lineCount > 1)
        }
    }

    @Test
    fun `an e-mail address is kept whole at its own size, and the other text grows as with a short one`() {
        val long = "anna-lena@cycling.example"
        for ((w, h) in windows) for (scale in listOf(1.3f, 2f)) {
            val shown = paired(long, w, h, scale)
            val where = "$w x $h at $scale"
            val view = said(shown)
            val from = view.text.indexOf(long)
            assertEquals(where, lineOf(view, from), lineOf(view, from + long.length - 1))
            assertEquals(where, paired("a@b.test", w, h, scale).text("This phone is paired").textSize, shown.text("This phone is paired").textSize, 0.01f)
            assertTrue(where, addressSize(view) >= said(paired(long, w, h, 1f)).textSize - 0.1f)
            assertTrue(where, addressSize(view) <= view.textSize)
            // As large as its line holds: a step larger, it is wider than the text's whole width.
            val paint = android.text.TextPaint(view.paint).apply { textSize = addressSize(view) / 0.95f }
            if (addressSize(view) < view.textSize) assertTrue(where, paint.measureText(long) > view.width)
        }
    }

    @Test
    fun `an e-mail address too long for its line at the default size keeps that size, and the other text grows`() {
        val email = "a.very.long.name.of.an.instructor.somewhere@a-cycling-club-with-a-long-name.example.test"
        for ((w, h) in listOf(360 to 640, 390 to 844, 640 to 360)) {
            val usual = paired(email, w, h, 1f)
            val shown = paired(email, w, h, 2f)
            val where = "$w x $h"
            assertEquals(where, usual.text("Continue").textSize * 1.75f, shown.text("Continue").textSize, usual.text("Continue").textSize * 0.1f)
            assertEquals(where, said(usual).textSize, addressSize(said(shown)), 0.1f)
            assertEquals(where, "Paired as\n", said(shown).text.substring(0, 10))
            assertEquals(where, "Paired as$email", said(shown).text.toString().replace("\n", ""))
            assertEquals(where, "Paired as $email", said(shown).contentDescription.toString())
        }
    }

    /** The lines the address view takes, as drawn. */
    private fun drawn(view: TextView): List<String> =
        (0 until view.layout.lineCount).map { view.text.substring(view.layout.getLineStart(it), view.layout.getLineEnd(it)).trim() }

    private fun spoken(view: TextView): String {
        val node = view.createAccessibilityNodeInfo()
        return (node.contentDescription ?: node.text).toString()
    }

    @Test
    fun `a short address stays beside its words, and a long one has a line of its own at the default size`() {
        val long = "anna-lena.svensson@cycling.example"
        for ((w, h) in listOf(360 to 640, 390 to 844)) {
            val short = said(paired("coach@example.test", w, h, 1f))
            assertEquals("$w x $h", listOf("Paired as coach@example.test"), drawn(short))
            assertEquals("$w x $h", "Paired as coach@example.test", short.text.toString())
            assertEquals("$w x $h", null, short.contentDescription)
            val view = said(paired(long, w, h, 1f))
            assertEquals("$w x $h", listOf("Paired as", long), drawn(view))
            assertEquals("$w x $h", "Paired as $long", spoken(view))
        }
    }

    @Test
    fun `a very long address breaks before the at sign, and inside a part only if that part does not fit`() {
        val parts = "the.head.instructor@our-cycling-studio.example"
        val long = "a.very.long.name.of.an.instructor.somewhere.near.the.river@a-cycling-club-with-a-long-name.example.test"
        for (scale in listOf(1f, 1.3f, 2f)) {
            val view = said(paired(parts, 360, 640, scale))
            assertEquals("at $scale", listOf("Paired as", "the.head.instructor", "@our-cycling-studio.example"), drawn(view))
            assertEquals("at $scale", "Paired as $parts", spoken(view))
            val broken = said(paired(long, 360, 640, scale))
            val lines = drawn(broken)
            // Each part begins a line of its own, and takes more than one: neither fits.
            val at = lines.indexOfFirst { it.startsWith("@") }
            assertTrue("at $scale: $lines", at > 2 && lines.size > at + 1)
            assertEquals("at $scale", "Paired as", lines.first())
            assertEquals("at $scale", long, lines.drop(1).joinToString(""))
            assertEquals("at $scale", "Paired as $long", spoken(broken))
            // Each line is one the view's width holds: the system breaks none of them again.
            assertEquals("at $scale", broken.text.toString().split('\n'), lines)
        }
    }

    @Test
    fun `no invisible character is put into the address`() {
        val long = "a.very.long.name.of.an.instructor.somewhere@a-cycling-club-with-a-long-name.example.test"
        val view = said(paired(long, 360, 640, 1f))
        assertTrue(view.text.toString().all { it == '\n' || it == ' ' || it in long || it in "Paired as" })
        assertTrue(!view.isTextSelectable)
    }

    @Test
    fun `a wider window puts the address back beside its words, and it is told as it is`() {
        val long = "anna-lena.svensson@cycling.example"
        val view = said(paired(long, 360, 640, 1f))
        view.measure(View.MeasureSpec.makeMeasureSpec(2000, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        assertEquals("Paired as $long", view.text.toString())
        assertEquals(null, view.contentDescription)
    }

    @Test
    fun `new words in place keep the address at its own size`() {
        val screen = PairingHarness.screen(PairingView.Paired("anna-lena@cycling.example", "Phone", false, null))
        val shown = PairingHarness.show(360, 640, screen, 2f, touch = true, fontScale = 2f)
        val before = addressSize(said(shown))
        assertTrue(before < said(shown).textSize)
        assertTrue(shown.screens.retext(screen.lines))
        shown.root.measure(View.MeasureSpec.makeMeasureSpec(shown.root.width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(shown.root.height, View.MeasureSpec.EXACTLY))
        assertEquals(before, addressSize(said(shown)), 0.01f)
    }

    /** A layout pass as the window makes one: only what asked for it is measured again. */
    private fun pass(shown: Shown) {
        val (width, height) = shown.root.width to shown.root.height
        shown.root.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
        shown.root.layout(0, 0, width, height)
    }

    @Test
    fun `words set in place at the default size are broken as when the screen opened`() {
        fun screen(email: String) = PairingHarness.screen(PairingView.Paired(email, "Phone", false, null))
        // Each is as high broken by the system as by us: nothing but the screen asks for a layout.
        val addresses = listOf("anna-lena.svensson@cycling.example", "anna@cycling-studio-north.example")
        for (email in addresses) {
            val shown = PairingHarness.show(360, 640, screen(email), 2f, touch = true)
            pass(shown)
            assertEquals(email, listOf("Paired as", email), drawn(said(shown)))
            for (next in listOf(email) + addresses) {
                assertTrue(shown.screens.retext(screen(next).lines))
                pass(shown)
                assertEquals("$email then $next", listOf("Paired as", next), drawn(said(shown)))
                assertEquals("$email then $next", "Paired as $next", spoken(said(shown)))
            }
        }
    }

    @Test
    fun `at the default size nothing has a size of its own`() {
        for ((w, h) in windows) {
            val view = said(paired("anna-lena@cycling.example", w, h, 1f))
            assertEquals("$w x $h", view.textSize, addressSize(view), 0f)
        }
    }
}
