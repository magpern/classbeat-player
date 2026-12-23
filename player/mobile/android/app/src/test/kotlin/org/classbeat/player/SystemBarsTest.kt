package org.classbeat.player

import android.content.pm.PackageInfo
import android.content.res.Configuration
import android.graphics.Insets
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.os.Looper
import android.util.TypedValue
import android.view.DisplayCutout
import android.view.Surface
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.TextView
import androidx.core.view.WindowCompat
import org.classbeat.player.fake.ShadowServiceWorkers
import org.classbeat.player.mode.ModeController
import org.classbeat.player.mode.ScreenViews
import org.classbeat.player.policy.Mode
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowWebView

/**
 * The real MainActivity keeps its native screens and its web pages clear of the system bars and of a display cutout
 * (issue #1270), at the first screen, after a switch and after a turn of the phone, with gesture and with
 * three-button navigation. What does it is the listener Capacitor's SystemBars plugin set on the window before the
 * lockdown took the plugin off (BridgeLockdown.removePlugins). Also the colour under the bars, and that an open
 * native screen is laid out again for the new shape. Robolectric, not a phone; only the service workers'
 * controller is a fake ([ShadowServiceWorkers]).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], shadows = [ShadowServiceWorkers::class])
class SystemBarsTest {
    private var running: ActivityController<MainActivity>? = null

    private val activity: MainActivity get() = running!!.get()
    private val modes: ModeController get() = activity.modes!!
    private val page get() = activity.bridge.webView

    @Before
    fun aWebViewThatKnowsSafeAreas() {
        ShadowServiceWorkers.reset()
        // From version 140 Capacitor lets the bars through to a page that covers the viewport, if the plugin
        // follows the pages: the lockdown's removal is what stops that, so the newer web view is the one to hold.
        ShadowWebView.setCurrentWebViewPackage(
            PackageInfo().apply {
                packageName = "com.google.android.webview"
                versionName = "141.0.0.0"
            },
        )
    }

    @After
    fun gone() {
        running?.pause()?.stop()?.destroy()
        running = null
    }

    private fun idle() = repeat(3) { shadowOf(Looper.getMainLooper()).idle() }

    /** A phone of 320 x 568 dp, one px per dp: small enough that its three keys move to the side when it is turned. */
    private fun window(sideways: Boolean) =
        RuntimeEnvironment.setQualifiers(if (sideways) "w568dp-h320dp-land-mdpi" else "w320dp-h568dp-port-mdpi")

    private fun navigation(gesture: Boolean) {
        // Robolectric keeps the class to itself.
        val ui = Class.forName("org.robolectric.shadows.SystemUi")
        fun value(name: String) = ui.getField(name).apply { isAccessible = true }.get(null)
        val display = ui.getMethod("systemUiForDefaultDisplay").apply { isAccessible = true }.invoke(null)
        ui.declaredMethods.first { it.name == "setBehavior" }.apply { isAccessible = true }
            .invoke(display, value("STANDARD_STATUS_BAR"), value(if (gesture) "GESTURAL_NAVIGATION" else "THREE_BUTTON_NAVIGATION"))
    }

    private fun start(gesture: Boolean) {
        window(sideways = false)
        navigation(gesture)
        running = Robolectric.buildActivity(MainActivity::class.java).setup()
        idle()
    }

    private fun turn(sideways: Boolean) {
        val before = activity
        window(sideways)
        @Suppress("DEPRECATION")
        shadowOf(before.windowManager.defaultDisplay).setRotation(if (sideways) Surface.ROTATION_90 else Surface.ROTATION_0)
        running!!.configurationChange()
        before.window.decorView.requestApplyInsets()
        idle()
        assertSame("the activity stays", before, activity)
        val expected = if (sideways) Configuration.ORIENTATION_LANDSCAPE else Configuration.ORIENTATION_PORTRAIT
        assertEquals(expected, activity.resources.configuration.orientation)
    }

    /** What the system says is taken: the bars and the cutout. */
    private fun taken(): Insets =
        activity.window.decorView.rootWindowInsets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())

    private fun safe(): Rect {
        val decor = activity.window.decorView
        val bars = taken()
        return Rect(bars.left, bars.top, decor.width - bars.right, decor.height - bars.bottom)
    }

    private fun bounds(view: View): Rect {
        val at = IntArray(2)
        view.getLocationInWindow(at)
        return Rect(at[0], at[1], at[0] + view.width, at[1] + view.height)
    }

    /** The native screen showing: what was added over the web view. */
    private fun screen(): ViewGroup {
        val content = activity.findViewById<ViewGroup>(android.R.id.content)
        return content.getChildAt(content.childCount - 1) as ViewGroup
    }

    private fun texts(from: View = screen()): List<TextView> = when (from) {
        is TextView -> listOf(from)
        is ViewGroup -> (0 until from.childCount).flatMap { texts(from.getChildAt(it)) }
        else -> emptyList()
    }

    private fun boxes() = texts().map { listOf(it.text.toString(), it.textSize, bounds(it)) }

    private val shows: List<Pair<String, () -> Unit>> = listOf(
        "no lock" to { modes.showNoLock() },
        "rider question" to { modes.askRiderQuestion() },
        "unpair question" to { modes.showQuestion({}, {}) },
        "switching" to { modes.showSwitching(Mode.INSTRUCTOR) },
    )

    /**
     * Robolectric's web view measures itself as nothing, so what holds the page is measured, and that the web view
     * fills it from its corner.
     */
    private fun assertPageClear(where: String, expected: Rect = safe()) {
        assertEquals("$where: the page has what is left, and no more", expected, bounds(page.parent as View))
        assertEquals(where, listOf(expected.left, expected.top), listOf(bounds(page).left, bounds(page).top))
        assertEquals(where, listOf(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT), listOf(page.layoutParams.width, page.layoutParams.height))
    }

    private fun assertScreenClear(where: String) {
        assertEquals("$where: the screen fills what is left, and no more", safe(), bounds(screen()))
        for (view in texts()) {
            val box = bounds(view)
            assertTrue("$where '${view.text}' $box", box.left >= safe().left && box.right <= safe().right && box.top >= safe().top)
        }
    }

    private fun assertEveryScreenClear(where: String) {
        assertPageClear("$where, the page")
        for ((name, show) in shows) {
            show()
            idle()
            assertScreenClear("$where, $name")
        }
        modes.answer("stayed")
        idle()
    }

    /** The switch to instructor mode, the web view's part played: it commits the blank page, then the start page. */
    private fun switchMode() {
        modes.closeBridge()
        modes.showSwitching(Mode.INSTRUCTOR)
        idle()
        assertScreenClear("switching")
        val showing = screen()
        modes.open(Mode.INSTRUCTOR)
        for (path in listOf("index.html", "instructor.html")) page.webViewClient.onPageFinished(page, "https://localhost/$path")
        idle()
        assertEquals("the switching screen went", null, showing.parent)
    }

    @Test
    fun `the lockdown ran whole in the activity these tests use`() {
        start(gesture = true)
        assertNull("SystemBars is off the bridge", activity.bridge.getPlugin("SystemBars"))
        switchMode()
        assertNull("and stays off after a switch", activity.bridge.getPlugin("SystemBars"))
        assertTrue(ShadowServiceWorkers.controller.settings.blockNetworkLoads)
        assertTrue(!ShadowServiceWorkers.controller.settings.allowFileAccess)
        assertTrue(!ShadowServiceWorkers.controller.settings.allowContentAccess)
        assertNotNull(ShadowServiceWorkers.controller.client)
    }

    private fun keepsClear(gesture: Boolean) {
        start(gesture)
        val upright = taken()
        assertTrue("there are bars to keep clear of", upright.top > 0 && upright.bottom > 0)
        assertEveryScreenClear("first screen")
        switchMode()
        assertEveryScreenClear("after a switch")
        turn(sideways = true)
        // Three keys go to the side of a phone held sideways; the gesture handle stays at the bottom.
        val turned = taken()
        if (gesture) assertTrue("$turned", turned.bottom > 0) else assertTrue("$turned", turned.left + turned.right > 0)
        assertEveryScreenClear("turned")
        turn(sideways = false)
        assertEquals(upright, taken())
        assertEveryScreenClear("turned back")
    }

    @Test
    fun `with gesture navigation, the screens and the pages keep clear of the bars`() = keepsClear(gesture = true)

    @Test
    fun `with three-button navigation, the screens and the pages keep clear of the bars`() = keepsClear(gesture = false)

    /** Hands the window the insets it has and a cutout at [left] and [top], as the system hands it its own. */
    private fun cutout(left: Int, top: Int) {
        val decor = activity.window.decorView
        val now = decor.rootWindowInsets
        val cut = DisplayCutout(
            Insets.of(left, top, 0, 0),
            if (left > 0) Rect(0, 100, left, 180) else null,
            if (top > 0) Rect(100, 0, 220, top) else null,
            null,
            null,
        )
        decor.dispatchApplyWindowInsets(WindowInsets.Builder(now).setDisplayCutout(cut).build())
        idle()
    }

    @Test
    fun `a cutout is kept clear of too, deeper than the status bar and at the side`() {
        start(gesture = true)
        val bars = taken()
        for ((left, top) in listOf(0 to bars.top + 40, 44 to 0)) {
            modes.showSwitching(Mode.INSTRUCTOR)
            cutout(left, top)
            val decor = activity.window.decorView
            val expected = Rect(maxOf(bars.left, left), maxOf(bars.top, top), decor.width - bars.right, decor.height - bars.bottom)
            assertEquals("cutout $left, $top: the screen", expected, bounds(screen()))
            assertPageClear("cutout $left, $top, the page", expected)
        }
    }

    @Test
    fun `the bars' area has the app's black, and their icons are light on it`() {
        start(gesture = false)
        val window = activity.window
        assertEquals(ScreenViews.STAGE, (window.decorView.background as ColorDrawable).color)
        // Before Android 15 the bars have colours of their own, from the theme.
        for (attribute in listOf(android.R.attr.statusBarColor, android.R.attr.navigationBarColor, android.R.attr.windowBackground)) {
            val value = TypedValue()
            assertTrue(activity.theme.resolveAttribute(attribute, value, true))
            assertEquals(ScreenViews.STAGE, value.data)
        }
        // The system is in its light theme here, where the default style would be dark icons.
        assertEquals(Configuration.UI_MODE_NIGHT_NO, activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK)
        val bars = WindowCompat.getInsetsController(window, window.decorView)
        assertTrue(!bars.isAppearanceLightStatusBars && !bars.isAppearanceLightNavigationBars)
    }

    @Test
    fun `a native screen open while the phone is turned is laid out as one opened so`() {
        start(gesture = true)
        for ((name, show) in shows) {
            show()
            idle()
            val upright = boxes()
            turn(sideways = true)
            val turned = boxes()
            val root = screen()
            show()
            idle()
            assertEquals("$name, turned", boxes(), turned)
            turn(sideways = false)
            assertEquals("$name, turned back", upright, boxes())
            assertTrue("$name: a new screen was opened above, not the old one kept", root.parent == null)
        }
    }

    @Test
    fun `the activity hands a change of the text size to the screen showing`() {
        start(gesture = true)
        modes.askRiderQuestion()
        idle()
        val root = screen()
        val usual = texts().first().textSize
        RuntimeEnvironment.setFontScale(2f)
        running!!.configurationChange()
        idle()
        assertSame("the screen itself stays", root, screen())
        assertTrue(texts().first().textSize > usual)
        assertEquals(200, page.settings.textZoom)
    }
}
