package org.classbeat.player.mode

import android.os.Looper
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.LinearLayout
import android.widget.TextView
import org.classbeat.player.mode.PairingHarness.CODE
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The native screens at the system's text size (docs/design/app.md, issue #1263): the floors at the default size
 * and below; above it one factor for all of a screen's text, as far as no word is broken or cut, with keys that
 * stay reachable and a switching screen that stays inside the window.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class TextSizeTest {
    private val screens: Map<String, (ModeScreens) -> Unit> = buildMap {
        for ((name, screen) in listOf(
            "code" to PairingHarness.screen(PairingHarness.code),
            "waiting" to PairingHarness.screen(PairingHarness.code, returned = true),
            "plate" to PairingHarness.plate,
            "asking" to PairingHarness.asking,
            "paired" to PairingHarness.paired,
        )) put(name) { it.screen(screen.lead, screen.act, screen.keys.map { k -> ModeScreens.Key(k.label, k.main) {} }, screen.focus) }
        put("no-lock") { it.noLock({}, {}) }
        put("rider-question") { it.riderQuestion({}, {}) }
        put("unpair-question") { it.unpairQuestion({}, {}) }
        put("switching-rider") { it.switching(rider = true) }
        put("switching-instructor") { it.switching(rider = false) }
    }

    /** The phones, each way up, the smallest one (360 x 640) among them, and a tablet. */
    private val windows = listOf(390 to 844, 844 to 390, 360 to 640, 640 to 360, 768 to 1024, 1024 to 768)

    private fun open(name: String, w: Int, h: Int, fontScale: Float, density: Float = 1f) =
        PairingHarness.open(w, h, density, touch = true, fontScale = fontScale, put = screens.getValue(name))

    private fun boxes(shown: Shown) = shown.all().filter { it !== shown.root }.map {
        listOf(it.javaClass.simpleName, shown.left(it), shown.top(it), it.width, it.height, (it as? TextView)?.textSize)
    }

    /** No line but the last ends inside a word (an address may break after "/" or "-"), and no line is left out. */
    private fun assertWhole(where: String, view: TextView) {
        val layout = view.layout
        assertTrue("$where '${view.text}' is cut", layout.lineCount <= view.maxLines)
        for (line in 0 until layout.lineCount - 1) {
            val last = layout.text[layout.getLineEnd(line) - 1]
            val next = layout.text[layout.getLineEnd(line)]
            // The system also breaks an address before a "/" or a ".".
            assertTrue("$where '${view.text}' breaks a word after '$last'", last.isWhitespace() || last == '/' || last == '-' || next in "/.")
        }
        for (line in 0 until layout.lineCount) {
            assertEquals("$where '${view.text}' is shortened", 0, layout.getEllipsisCount(line))
            assertTrue("$where '${view.text}' is wider than its view", layout.getLineMax(line) <= view.width - view.paddingLeft - view.paddingRight + 1f)
        }
        assertTrue("$where '${view.text}' is lower than its lines", view.height >= layout.height)
    }

    /** The factor the system's own sp conversion gives its body text, 16 sp. */
    private fun systemFactor(shown: Shown): Float {
        val metrics = shown.activity.resources.displayMetrics
        return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 16f, metrics) / (16f * metrics.density)
    }

    @Test
    fun `a smaller text size than the default changes nothing`() {
        for (name in screens.keys) for ((w, h) in windows) {
            val usual = boxes(open(name, w, h, 1f))
            assertEquals("$name $w x $h", usual, boxes(open(name, w, h, 0.85f)))
        }
    }

    @Test
    fun `at the default size a screen fills the window and does not scroll`() {
        for (name in screens.keys) for ((w, h) in windows) {
            val shown = open(name, w, h, 1f)
            assertEquals("$name $w x $h", h, shown.page.height)
            assertTrue("$name $w x $h", !shown.scroll.canScrollVertically(1))
        }
    }

    @Test
    fun `at a larger size no word is broken or cut and everything keeps inside the window's width`() {
        for (name in screens.keys) for ((w, h) in windows) for (scale in listOf(1.3f, 1.5f, 2f)) for (density in listOf(1f, 2.75f)) {
            val shown = open(name, w, h, scale, density)
            val where = "$name $w x $h at $scale, $density"
            for (view in shown.texts()) {
                assertWhole(where, view)
                assertTrue(where, shown.left(view) >= 0 && shown.right(view) <= shown.root.width)
            }
        }
    }

    @Test
    fun `all text on a screen takes one factor, no more than the system's and no less than 1`() {
        for (name in screens.keys) for ((w, h) in windows) for (scale in listOf(1.3f, 2f)) {
            val usual = open(name, w, h, 1f).texts().map { it.textSize }
            val shown = open(name, w, h, scale)
            val where = "$name $w x $h at $scale"
            // The code has its own limit: OwnLimitTest.
            val factors = shown.texts().zip(usual).filter { (view, _) -> view.text.toString() != CODE }.map { (view, px) -> view.textSize / px }
            for (factor in factors) assertEquals(where, factors.first(), factor, 0.03f)
            assertTrue("$where: ${factors.first()}", factors.first() >= 0.99f && factors.first() <= systemFactor(shown) + 0.02f)
        }
    }

    @Test
    fun `the factor is the system's where it all fits, on a tablet too`() {
        for (name in listOf("rider-question", "switching-rider", "asking")) for ((w, h) in listOf(390 to 844, 1024 to 768)) {
            for (scale in listOf(1.15f, 1.5f, 2f)) {
                val usual = open(name, w, h, 1f).texts().first().textSize
                val shown = open(name, w, h, scale)
                val factor = shown.texts().first().textSize / usual
                assertEquals("$name $w x $h at $scale", systemFactor(shown), factor, 0.02f)
                assertTrue("$name $w x $h at $scale: $factor", factor > 1.1f)
            }
        }
    }

    @Test
    fun `a screen with keys scrolls to every key when the text no longer fits`() {
        var scrolled = 0
        for (name in screens.keys.filterNot { it.startsWith("switching") }) for ((w, h) in windows) {
            val shown = open(name, w, h, 2f)
            val where = "$name $w x $h"
            assertTrue(where, shown.page.height >= shown.scroll.height)
            if (shown.page.height > shown.scroll.height) {
                scrolled++
                assertTrue(where, shown.scroll.canScrollVertically(1))
            }
            for (view in shown.texts()) assertTrue("$where '${view.text}'", shown.bottom(view) <= shown.page.height)
            // Scrolled to the end, the last key is in the window.
            shown.scroll.scrollTo(0, shown.page.height)
            assertTrue(where, shown.bottom(shown.keys().last()) - shown.scroll.scrollY <= shown.root.height)
        }
        assertTrue("some screen needs a scroll, so this measures one", scrolled > 0)
    }

    @Test
    fun `the switching screen grows only as far as all of it is in the window`() {
        for (name in listOf("switching-rider", "switching-instructor")) for ((w, h) in windows) for (scale in listOf(1.5f, 2f)) {
            val shown = open(name, w, h, scale)
            val where = "$name $w x $h at $scale"
            assertEquals(where, shown.root.height, shown.page.height)
            for (view in shown.texts()) assertTrue("$where '${view.text}'", shown.bottom(view) <= shown.root.height)
            val words = "Closing ${if (name.endsWith("rider")) "instructor" else "rider"} mode"
            val usual = open(name, w, h, 1f).text(words).textSize
            val grown = open(name, w, h, scale).text(words).textSize
            assertTrue("$where: $grown over $usual", grown > usual)
        }
    }

    @Test
    fun `the pairing code keeps one line at the largest size on the smallest phone, and Cancel stays first`() {
        for ((w, h) in listOf(360 to 640, 640 to 360)) for (name in listOf("code", "waiting")) {
            val shown = open(name, w, h, 2f)
            assertEquals("$name $w x $h", 1, shown.text(CODE).layout.lineCount)
            assertEquals("$name $w x $h", "Cancel", shown.keys().first().text.toString())
            val (cancel, main) = shown.keys()
            assertTrue("$name $w x $h", shown.left(main) >= shown.right(cancel))
        }
    }

    /** Runs what the window has waiting, its insets among it, and lays the screen out again. */
    private fun settle(shown: Shown, w: Int, h: Int): Shown {
        shadowOf(Looper.getMainLooper()).idle()
        return layOut(shown, w, h)
    }

    private fun layOut(shown: Shown, w: Int, h: Int): Shown {
        shown.root.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
        shown.root.layout(0, 0, w, h)
        return shown
    }

    private fun openWithBars(name: String, fontScale: Float) =
        settle(PairingHarness.open(390, 844, touch = true, fontScale = fontScale, bars = true, put = screens.getValue(name)), 390, 844)

    @Test
    fun `grown text keeps inside the safe area, and at the default size the insets move nothing`() {
        for (name in listOf("code", "no-lock", "switching-rider")) {
            val grown = openWithBars(name, 2f)
            val bars = grown.root.rootWindowInsets.getInsets(WindowInsets.Type.systemBars())
            assertTrue("$name: the display has bars, so this measures something", bars.top > 0 && bars.bottom > 0)
            assertEquals(name, bars.top, grown.scroll.paddingTop)
            assertEquals(name, bars.bottom, grown.scroll.paddingBottom)
            assertTrue(name, grown.top(grown.texts().first()) >= bars.top)
            val usual = openWithBars(name, 1f)
            assertEquals(name, 0, usual.scroll.paddingTop)
            assertEquals(name, boxes(open(name, 390, 844, 1f)), boxes(usual))
        }
    }

    @Test
    fun `insets that change only at the sides fit the text again`() {
        val shown = settle(PairingHarness.open(640, 360, touch = true, fontScale = 2f, bars = true, put = screens.getValue("code")), 640, 360)
        val before = shown.text(CODE).textSize
        val top = shown.scroll.paddingTop
        val bottom = shown.scroll.paddingBottom
        val sides = WindowInsets.Builder().setInsets(WindowInsets.Type.systemBars(), android.graphics.Insets.of(30, top, 30, bottom)).build()
        shown.scroll.dispatchApplyWindowInsets(sides)
        layOut(shown, 640, 360)
        assertTrue("${shown.text(CODE).textSize} under $before", shown.text(CODE).textSize < before)
        for (view in shown.texts()) assertWhole("code with side insets", view)
        // And back: the text takes the room the sides give up.
        shown.scroll.dispatchApplyWindowInsets(WindowInsets.Builder().setInsets(WindowInsets.Type.systemBars(), android.graphics.Insets.of(0, top, 0, bottom)).build())
        layOut(shown, 640, 360)
        assertEquals(before, shown.text(CODE).textSize, 0.01f)
    }

    @Test
    fun `held sideways, grown text has a gap between the columns, and at the default size there is none added`() {
        for (name in listOf("no-lock", "rider-question", "unpair-question")) for ((w, h) in listOf(844 to 390, 640 to 360)) {
            fun gap(shown: Shown) = shown.page.getChildAt(1).left - shown.page.getChildAt(0).right
            assertEquals("$name $w x $h", 16, gap(open(name, w, h, 2f)))
            assertEquals("$name $w x $h", 0, gap(open(name, w, h, 1f)))
        }
    }

    @Test
    fun `where the whole factor does not fit, the switching screen takes less and does not scroll`() {
        val name = "switching-instructor"
        val words = "Closing rider mode"
        val (w, h) = 360 to 300
        val usual = open(name, w, h, 1f).text(words).textSize
        val shown = open(name, w, h, 2f)
        assertTrue("less than the system's factor", shown.text(words).textSize / usual < systemFactor(shown) - 0.05f)
        assertEquals(shown.root.height, shown.page.height)
        for (view in shown.texts()) assertTrue("'${view.text}'", shown.bottom(view) <= shown.root.height)
    }

    @Test
    fun `a countdown second does not search again, new words do`() {
        RuntimeEnvironment.setFontScale(2f)
        val activity = PairingHarness.activity()
        val said = TextView(activity).apply { text = "The code runs out in 9:41" }
        val page = LinearLayout(activity).apply { addView(said) }
        var sized = 0
        val fitted = FittedPage(activity, page, 1.5f, { sized++ }, scrolls = true)
        fun measure() = fitted.measure(View.MeasureSpec.makeMeasureSpec(390, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(844, View.MeasureSpec.EXACTLY))
        measure()
        assertTrue(sized > 0)
        val first = sized
        said.text = "The code runs out in 9:40"
        measure()
        assertEquals(first, sized)
        said.text = "The code has run out"
        measure()
        assertTrue(sized > first)
    }

    @Test
    fun `the switching screen appears at once, the other screens fade in`() {
        for (name in screens.keys) {
            val root: ViewGroup = open(name, 390, 844, 1f).root
            assertEquals(name, if (name.startsWith("switching")) 1f else 0f, root.alpha, 0f)
        }
    }
}
