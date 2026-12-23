package org.classbeat.player.mode

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import org.classbeat.player.R
import org.classbeat.player.pairing.PairingScreenModel
import org.classbeat.player.pairing.PairingMachine.Notice
import org.classbeat.player.pairing.PairingView
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import java.io.File
import java.io.FileOutputStream

/** A pairing screen laid out in a real view tree at a window size (Robolectric, native graphics): what the native screens look like. */
internal class Shown(val activity: Activity, val screens: ModeScreens, val root: ViewGroup, val density: Float) {
    fun dp(px: Int) = px / density

    fun all(from: View = root): List<View> =
        listOf(from) + ((from as? ViewGroup)?.let { g -> (0 until g.childCount).flatMap { all(g.getChildAt(it)) } } ?: emptyList())

    fun texts(): List<TextView> = all().filterIsInstance<TextView>()

    fun text(words: String): TextView = texts().first { it.text.toString() == words }

    fun startingWith(words: String): TextView = texts().first { it.text.toString().startsWith(words) }

    fun key(label: String): Button = all().filterIsInstance<Button>().first { it.text.toString() == label }

    fun keys(): List<Button> = all().filterIsInstance<Button>()

    /** What scrolls the page, and the page itself: its two columns. */
    val scroll: ScrollView get() = root.getChildAt(0) as ScrollView
    val page: LinearLayout get() = scroll.getChildAt(0) as LinearLayout

    fun left(v: View): Int = if (v === root) 0 else v.left + left(v.parent as View)

    fun top(v: View): Int = if (v === root) 0 else v.top + top(v.parent as View)

    fun right(v: View) = left(v) + v.width

    fun bottom(v: View) = top(v) + v.height

    fun png(file: File) = save(file, root)

    /** The whole page, also what a scroll is needed for, on the stage. */
    fun wholePng(file: File) = save(file, page)

    private fun save(file: File, view: View) {
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(ScreenViews.STAGE)
        view.draw(canvas)
        file.parentFile?.mkdirs()
        FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    fun pixel(x: Int, y: Int): Int {
        val bitmap = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(bitmap))
        return bitmap.getPixel(x, y)
    }
}

internal object PairingHarness {
    const val CODE = "WDJB-MJHT"

    /** The code, 9:41 left. */
    val code = PairingView.Waiting(CODE, "https://player.example/pair", 581_000)

    fun screen(view: PairingView, returned: Boolean = false, secureLock: Boolean = true) =
        PairingScreenModel.screen(view, 0, secureLock, returned, true)

    val plate get() = screen(PairingView.Unpaired(Notice.DENIED))
    val asking get() = screen(PairingView.Starting)
    val paired get() = screen(PairingView.Paired("coach@example.test", "Phone", false, null))

    /** A pairing screen at [w] x [h] dp; see [open]. [focus] is the key that holds the focus on opening (the screen's own by default). */
    fun show(w: Int, h: Int, screen: PairingScreenModel.Screen, density: Float = 1f, focus: Int = screen.focus, touch: Boolean = false, fontScale: Float = 1f): Shown =
        open(w, h, density, touch, fontScale) { screens ->
            screens.screen(screen.lead, screen.act, screen.keys.map { k -> ModeScreens.Key(k.label, k.main) {} }, focus)
        }

    /**
     * Whatever [put] shows, in a window of [w] x [h] dp with [density] px per dp, at the system's [fontScale]. [touch]
     * keeps the window in touch mode, where no key shows focus: the screenshots use it, so they are drawn as a touch
     * user sees them. [bars] gives the display a status bar and a navigation bar, whose insets reach the window the
     * system's own way once the main looper has run.
     */
    fun open(
        w: Int,
        h: Int,
        density: Float = 1f,
        touch: Boolean = false,
        fontScale: Float = 1f,
        bars: Boolean = false,
        put: (ModeScreens) -> Unit,
    ): Shown {
        val dpi = (density * 160).toInt()
        RuntimeEnvironment.setQualifiers("w${w}dp-h${h}dp-${if (w > h) "land" else "port"}-${dpi}dpi")
        RuntimeEnvironment.setFontScale(fontScale)
        if (bars) systemBars()
        val activity = activity()
        // A key press has left touch mode, as it does for anyone using a D-pad or keyboard: only then does focus show.
        val decor = activity.window.decorView
        val viewRoot = View::class.java.getMethod("getViewRootImpl").invoke(decor)!!
        if (!touch) viewRoot.javaClass.getDeclaredMethod("ensureTouchModeLocally", Boolean::class.javaPrimitiveType).apply { isAccessible = true }.invoke(viewRoot, false)
        val screens = ModeScreens(activity)
        put(screens)
        val content = activity.findViewById<ViewGroup>(android.R.id.content)
        val root = content.getChildAt(content.childCount - 1) as ViewGroup
        val px = { dp: Int -> (dp * density).toInt() }
        root.measure(View.MeasureSpec.makeMeasureSpec(px(w), View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(px(h), View.MeasureSpec.EXACTLY))
        root.layout(0, 0, px(w), px(h))
        return Shown(activity, screens, root, density)
    }

    /**
     * An activity as the app's own is one: an AppCompatActivity with its theme, which, unlike a plain Activity,
     * does not ask for the window's insets when a view is added.
     */
    fun activity(): Activity {
        val controller = Robolectric.buildActivity(AppCompatActivity::class.java)
        controller.get().setTheme(R.style.AppTheme_NoActionBar)
        return controller.setup().get()
    }

    /** A status bar and three-button navigation on the default display (Robolectric keeps the class to itself). */
    private fun systemBars() {
        val ui = Class.forName("org.robolectric.shadows.SystemUi")
        fun value(name: String) = ui.getField(name).apply { isAccessible = true }.get(null)
        val display = ui.getMethod("systemUiForDefaultDisplay").apply { isAccessible = true }.invoke(null)
        ui.declaredMethods.first { it.name == "setBehavior" }.apply { isAccessible = true }
            .invoke(display, value("STANDARD_STATUS_BAR"), value("THREE_BUTTON_NAVIGATION"))
    }

    /** Every window the pairing screens are checked at (issue #1014): phones each way up, a small phone, tablets. */
    val sizes = listOf(390 to 844, 844 to 390, 360 to 640, 640 to 360, 768 to 1024, 1024 to 768)
}
