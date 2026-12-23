package org.classbeat.player.mode

import android.content.ComponentName
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import android.webkit.WebView
import android.widget.FrameLayout
import org.classbeat.player.MainActivity
import org.classbeat.player.mode.PairingHarness.CODE
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog
import org.robolectric.shadows.ShadowDisplayManager
import java.io.File

/**
 * The system's settings change while the app runs (issue #1271): the activity is not made anew, so a pairing goes on
 * with the same code, and the screens and the web views take the new text size.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class TextSizeChangeTest {
    @Test
    fun `no change of the configuration makes the activity anew`() {
        val app = RuntimeEnvironment.getApplication()
        val handled = app.packageManager.getActivityInfo(ComponentName(app, MainActivity::class.java), 0).configChanges
        // Every change Android names (ActivityInfo.CONFIG_*), by its own list. mcc and mnc: from Android 8 on it does
        // not make an activity anew for them. CONFIG_RESOURCES_UNUSED is no change but a promise not to use resources.
        val left = ActivityInfo::class.java.fields
            .filter { it.type == Int::class.javaPrimitiveType && it.name.startsWith("CONFIG_") && it.name !in setOf("CONFIG_MCC", "CONFIG_MNC", "CONFIG_RESOURCES_UNUSED", "CONFIG_WINDOW_CONFIGURATION") }
            .filter { handled and it.getInt(null) == 0 }.map { it.name }
        assertEquals(emptyList<String>(), left)
    }

    private fun open(fontScale: Float, put: (ModeScreens) -> Unit) = PairingHarness.open(360, 640, 2f, touch = true, fontScale = fontScale, put = put)

    private fun change(shown: Shown, fontScale: Float) {
        RuntimeEnvironment.setFontScale(fontScale)
        val config = Configuration(shown.activity.resources.configuration).apply { this.fontScale = fontScale }
        @Suppress("DEPRECATION")
        shown.activity.resources.updateConfiguration(config, RuntimeEnvironment.getApplication().resources.displayMetrics)
        shown.screens.resized()
        val (w, h) = shown.root.width to shown.root.height
        shown.root.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
        shown.root.layout(0, 0, w, h)
    }

    private fun boxes(shown: Shown) = shown.texts().map { listOf(it.text.toString(), it.textSize, shown.left(it), shown.top(it), it.width, it.height) }

    private fun show(screens: ModeScreens, pressed: (String) -> Unit = {}) = PairingHarness.screen(PairingHarness.code).let { screen ->
        screens.screen(screen.lead, screen.act, screen.keys.map { k -> ModeScreens.Key(k.label, k.main) { pressed(k.label) } }, screen.focus)
    }

    @Test
    fun `the screen showing takes the new size as if it had opened at it, and back`() {
        val screens = listOf<(ModeScreens) -> Unit>({ show(it) }, { it.noLock({}, {}) }, { it.riderQuestion({}, {}) }, { it.unpairQuestion({}, {}) }, { it.switching(true) })
        for (put in screens) {
            val usual = boxes(open(1f, put))
            val grown = boxes(open(2f, put))
            val shown = open(1f, put)
            val root = shown.root
            change(shown, 2f)
            assertEquals(grown, boxes(shown))
            change(shown, 1f)
            assertEquals(usual, boxes(shown))
            assertSame("the screen itself stays", root, shown.activity.findViewById<FrameLayout>(android.R.id.content).let { it.getChildAt(it.childCount - 1) })
        }
    }

    @Test
    fun `the words it has now stay, and its keys still work and hold the focus they had`() {
        val pressed = mutableListOf<String>()
        val shown = PairingHarness.open(360, 640, 2f) { show(it, pressed::add) }
        val later = PairingHarness.screen(PairingHarness.code.copy(expiresAt = 61_000))
        assertTrue(shown.screens.retext(later.lines))
        shown.key("Open the site").requestFocus()
        change(shown, 2f)
        assertEquals("The code runs out in 1:01", shown.startingWith("The code runs out in").text.toString())
        assertEquals(CODE, shown.text(CODE).text.toString())
        assertTrue(shown.key("Open the site").isFocused)
        shown.key("Open the site").performClick()
        assertEquals(listOf("Open the site"), pressed)
        // And the countdown goes on in place.
        assertTrue(shown.screens.retext(PairingHarness.screen(PairingHarness.code.copy(expiresAt = 60_000)).lines))
        assertEquals("The code runs out in 1:00", shown.startingWith("The code runs out in").text.toString())
    }

    @Test
    fun `a screen reader is put back where it was`() {
        val shown = open(1f) { show(it) }
        val reader = shown.activity.getSystemService(AccessibilityManager::class.java)
        shadowOf(reader).setEnabled(true)
        shadowOf(reader).setTouchExplorationEnabled(true)
        val title = shown.text("Pair this phone")
        title.performAccessibilityAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
        assertTrue(title.isAccessibilityFocused)
        change(shown, 2f)
        assertNotSame("the screen was built again", title, shown.text("Pair this phone"))
        assertTrue(shown.text("Pair this phone").isAccessibilityFocused)
    }

    @Test
    fun `the external display's web view takes a new text size`() {
        val display = ShadowDisplayManager.addDisplay("w960dp-h540dp")
        val surface = AndroidRoomSurface(PairingHarness.activity())
        surface.show(display, "/display.html", {}, {})
        val web = (ShadowDialog.getLatestDialog() as RoomPresentation).web!!
        surface.textSized(130)
        assertEquals(130, web.settings.textZoom)
        surface.dismiss()
    }

    @Test
    fun `the code is in no saved state`() {
        val shown = open(2f) { show(it) }
        change(shown, 1.5f)
        val state = android.util.SparseArray<android.os.Parcelable>()
        shown.root.saveHierarchyState(state)
        assertEquals(0, state.size())
    }

    @Test
    fun `a size below the default builds nothing again`() {
        val shown = open(1f) { show(it) }
        val code = shown.text(CODE)
        change(shown, 0.85f)
        assertSame(code, shown.text(CODE))
        change(shown, 1.3f)
        assertNotSame(code, shown.text(CODE))
    }

    /** The wiring, as text; SystemBarsTest runs the real MainActivity through a change. */
    @Test
    fun `the activity hands the change on, to the screens and to both web views`() {
        fun source(name: String) = File("src/main/kotlin/org/classbeat/player/$name").readText()
        assertTrue(source("MainActivity.kt").contains("super.onConfigurationChanged(newConfig)\n        modes?.configured(newConfig)\n"))
        val controller = source("mode/ModeController.kt")
        assertTrue(controller.contains("TextSize(activity.resources.configuration.fontScale, room::textSized)"))
        assertTrue(controller.contains("fun configured(config: Configuration) {\n        screens.resized()\n        textSize.follow(config.fontScale, webView)\n    }"))
        assertTrue(controller.contains("ExternalDisplay(AndroidDisplays(activity), room)"))
    }

    @Test
    fun `the web views take the new size, once for each change`() {
        val page = WebView(PairingHarness.activity())
        val room = mutableListOf<Int>()
        val size = TextSize(1f, room::add)
        size.follow(1f, page)
        assertEquals(listOf(emptyList<Int>(), 100), listOf(room, page.settings.textZoom))
        size.follow(1.3f, page)
        size.follow(1.3f, page)
        assertEquals(listOf(listOf(130), 130), listOf(room, page.settings.textZoom))
        size.follow(1f, page)
        assertEquals(listOf(listOf(130, 100), 100), listOf(room, page.settings.textZoom))
        for ((scale, zoom) in listOf(0.85f to 85, 1.15f to 115, 1.5f to 150, 1.8f to 180, 2f to 200)) assertEquals(zoom, TextSize.zoom(scale))
    }
}
