package org.classbeat.player.mode

import android.content.res.Configuration
import android.view.View
import android.view.accessibility.AccessibilityManager
import org.classbeat.player.fake.FakeBackend
import org.classbeat.player.fake.FakeBackend.Companion.ORIGIN
import org.classbeat.player.fake.FakePorts
import org.classbeat.player.fake.FakeStore
import org.classbeat.player.mode.PairingHarness.CODE
import org.classbeat.player.pairing.PairingProtocol
import org.classbeat.player.pairing.PairingService
import org.classbeat.player.pairing.PairingView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The phone is turned while a native screen is open (issue #1270): the screen is laid out again for the new shape. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class TurnTest {
    private val screens: Map<String, (ModeScreens) -> Unit> = buildMap {
        for ((name, screen) in listOf(
            "code" to PairingHarness.screen(PairingHarness.code),
            "waiting" to PairingHarness.screen(PairingHarness.code, returned = true),
            "plate" to PairingHarness.plate,
            "asking" to PairingHarness.asking,
            "paired" to PairingHarness.paired,
            "paired-long" to PairingHarness.screen(PairingView.Paired("anna-lena.svensson@cycling.example", "Phone", false, null)),
        )) put(name) { it.screen(screen.lead, screen.act, screen.keys.map { k -> ModeScreens.Key(k.label, k.main) {} }, screen.focus) }
        put("no-lock") { it.noLock({}, {}) }
        put("rider-question") { it.riderQuestion({}, {}) }
        put("unpair-question") { it.unpairQuestion({}, {}) }
        put("switching") { it.switching(rider = true) }
    }

    private fun open(w: Int, h: Int, fontScale: Float, put: (ModeScreens) -> Unit) =
        PairingHarness.open(w, h, 2f, touch = true, fontScale = fontScale, put = put)

    /** The window becomes [w] x [h] dp, as for a turn with the activity kept: the screen is told and laid out. */
    private fun turn(shown: Shown, w: Int, h: Int) {
        RuntimeEnvironment.setQualifiers("w${w}dp-h${h}dp-${if (w > h) "land" else "port"}-320dpi")
        val system = RuntimeEnvironment.getApplication().resources
        @Suppress("DEPRECATION")
        shown.activity.resources.updateConfiguration(Configuration(system.configuration), system.displayMetrics)
        shown.screens.resized()
        val (width, height) = w * 2 to h * 2
        shown.root.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
        shown.root.layout(0, 0, width, height)
    }

    private fun boxes(shown: Shown) = shown.all().filter { it !== shown.root }.map {
        val text = it as? android.widget.TextView
        listOf(it.javaClass.simpleName, shown.left(it), shown.top(it), it.width, it.height, text?.textSize, text?.let(::drawn))
    }

    /** The lines of [view] as they are drawn. */
    private fun drawn(view: android.widget.TextView): List<String> = view.layout?.let { layout ->
        (0 until layout.lineCount).map { view.text.substring(layout.getLineStart(it), layout.getLineEnd(it)).trim() }
    } ?: emptyList()

    @Test
    fun `a turned screen is as one opened that way, and turned back as before`() {
        for ((name, put) in screens) for (scale in listOf(1f, 2f)) {
            val upright = boxes(open(390, 844, scale, put))
            val sideways = boxes(open(844, 390, scale, put))
            assertNotEquals("$name: the two shapes differ, so this measures something", upright, sideways)
            val shown = open(390, 844, scale, put)
            val root = shown.root
            turn(shown, 844, 390)
            assertEquals("$name at $scale", sideways, boxes(shown))
            turn(shown, 390, 844)
            assertEquals("$name at $scale, back", upright, boxes(shown))
            assertSame(root, shown.root)
        }
    }

    @Test
    fun `a long address is broken for the shape the phone is turned to`() {
        val email = "a.very.long.name.of.an.instructor.somewhere@a-cycling-club-with-a-long-name.example.test"
        val screen = PairingHarness.screen(PairingView.Paired(email, "Phone", false, null))
        val put: (ModeScreens) -> Unit = { it.screen(screen.lead, screen.act, screen.keys.map { k -> ModeScreens.Key(k.label, k.main) {} }, screen.focus) }
        fun said(shown: Shown) = shown.startingWith("Paired as")
        for (scale in listOf(1f, 2f)) {
            val upright = drawn(said(open(390, 844, scale, put)))
            val sideways = drawn(said(open(844, 390, scale, put)))
            assertNotEquals("at $scale: the two shapes break it differently, so this measures something", upright, sideways)
            val shown = open(390, 844, scale, put)
            turn(shown, 844, 390)
            assertEquals("at $scale", sideways, drawn(said(shown)))
            assertEquals("at $scale", "Paired as $email", said(shown).contentDescription.toString())
            turn(shown, 390, 844)
            assertEquals("at $scale, back", upright, drawn(said(shown)))
        }
    }

    @Test
    fun `a window made lower, as beside another app, is followed too`() {
        val put = screens.getValue("code")
        val expected = boxes(open(390, 420, 1f, put))
        val shown = open(390, 844, 1f, put)
        turn(shown, 390, 420)
        assertEquals(expected, boxes(shown))
    }

    @Test
    fun `the words it has now, the key focus and the screen reader's place stay`() {
        val screen = PairingHarness.screen(PairingHarness.code)
        val shown = PairingHarness.open(390, 844, 2f) { screens ->
            screens.screen(screen.lead, screen.act, screen.keys.map { k -> ModeScreens.Key(k.label, k.main) {} }, screen.focus)
        }
        readAloud(shown)
        assertTrue(shown.screens.retext(PairingHarness.screen(PairingHarness.code.copy(expiresAt = 61_000)).lines))
        shown.key("Open the site").requestFocus()
        read(shown.text("Pair this phone"))
        turn(shown, 844, 390)
        assertEquals("The code runs out in 1:01", shown.startingWith("The code runs out in").text.toString())
        assertEquals(CODE, shown.text(CODE).text.toString())
        assertTrue(shown.key("Open the site").isFocused)
        assertTrue(shown.text("Pair this phone").isAccessibilityFocused)
    }

    @Test
    fun `a request still running is not made again, and its answer is shown on the turned screen`() {
        RuntimeEnvironment.setQualifiers("w390dp-h844dp-port-320dpi")
        val activity = PairingHarness.activity()
        val screens = ModeScreens(activity)
        val backend = FakeBackend()
        backend.route = { r -> if (r.path == "/api/pairing/start") FakeBackend.started() else FakeBackend.error(400, PairingProtocol.PENDING) }
        val ports = FakePorts()
        val service = PairingService(ORIGIN, false, "1.0.0", backend, FakeStore(), ports)
        val ui = PairingUi(screens, service, ports, object : SecureFlag {
            override fun secure(on: Boolean) = Unit
        }, object : Ticker {
            override fun after(ms: Long, run: Runnable) = Unit
            override fun cancel(run: Runnable) = Unit
        }) { true }
        service.changed = ui::changed
        service.load()
        ui.open(instructor = true) {}
        val content = activity.findViewById<android.view.ViewGroup>(android.R.id.content)
        fun showing() = Shown(activity, screens, content.getChildAt(content.childCount - 1) as android.view.ViewGroup, 2f)
        turn(showing(), 844, 390)
        backend.flush()
        assertEquals(listOf("POST /api/pairing/start"), backend.paths.filter { it.endsWith("/start") })
        assertTrue("the code's screen", showing().texts().any { it.text.toString() == FakeBackend.USER_CODE })
    }

    private fun readAloud(shown: Shown) {
        val reader = shown.activity.getSystemService(AccessibilityManager::class.java)
        shadowOf(reader).setEnabled(true)
        shadowOf(reader).setTouchExplorationEnabled(true)
    }

    private fun read(view: View) {
        view.performAccessibilityAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
        assertTrue("the screen reader took the place", view.isAccessibilityFocused)
    }
}
