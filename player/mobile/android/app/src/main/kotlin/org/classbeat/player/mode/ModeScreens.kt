package org.classbeat.player.mode

import android.animation.ValueAnimator
import android.app.Activity
import android.content.res.Configuration
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * The three native screens of docs/design/app-modes.md ("A screen lock is needed", "Switch to rider
 * mode?" and the switching screen) and the pairing screens of app-pairing.md ([screen]). Native, so
 * nothing on them is the page's and the page cannot press their keys. Sizes follow the spec's text floors (A1) as a share of the window height, keys
 * are at least 64dp high and 12dp apart, and the screens fade in over 200ms, or not at all when
 * Android's "Remove animations" is on. The switching screen does not fade. The text grows with the
 * system's text size ([FittedPage]). One screen shows at a time, over the web view. The parts are
 * drawn by [ScreenViews], in the bundled faces.
 */
class ModeScreens(private val activity: Activity) : PairingScreens {
    /** A key: its words, whether it is the main one, and what it does. */
    class Key(val label: String, val main: Boolean, val press: () -> Unit)

    /** How a screen's keys sit: one under the other, side by side 1 : 2, or the pairing row ("Cancel" at the left). */
    private enum class Keys { STACKED, SIDE, ROW }

    /** What a screen is made of: the lines of its two columns, its keys and how they sit, and the key with the focus. */
    private data class Page(val lead: List<ScreenLine>, val act: List<ScreenLine>, val keys: List<Key>, val arrangement: Keys, val pairing: Boolean, val focus: Int)

    private var shown: FrameLayout? = null
    private var page: Page? = null
    private var keyViews: List<View> = emptyList()

    /** The window and the text size the screen showing was built for ([builtFor]). */
    private var built: List<Any> = emptyList()

    /** The lines showing and how to change each one's words, in order: [retext] uses them. */
    private var shownLines: List<ScreenLine> = emptyList()
    private val setters = mutableListOf<((ScreenLine) -> Unit)?>()

    val showing: Boolean get() = shown != null

    fun noLock(setLock: () -> Unit, stay: () -> Unit) = show(
        lead = listOf(
            ScreenLine.Tag("Rider mode"),
            ScreenLine.Title("A screen lock is needed"),
            ScreenLine.Text("Instructor mode opens only after this phone's screen lock: a PIN, pattern or password."),
            ScreenLine.Note("This phone has no screen lock. Your classes and the pairing stay on it, locked away until you set one."),
        ),
        keys = listOf(Key("Set a screen lock", true, setLock), Key("Stay in rider mode", false, stay)),
    )

    fun riderQuestion(stay: () -> Unit, switch: () -> Unit) = show(
        lead = listOf(
            ScreenLine.Tag("Instructor mode"),
            ScreenLine.Title("Switch to rider mode?"),
            ScreenLine.Text(
                "The class list closes and the music is no longer followed. " +
                    "Coming back to instructor mode needs your screen lock.",
            ),
        ),
        // Side by side as the spec's duo: "Stay" first, the safe answer, with the focus.
        keys = listOf(Key("Stay", true, stay), Key("Switch", false, switch)),
        arrangement = Keys.SIDE,
    )

    /** Instructor mode's "Unpair this phone": the native question before anything is deleted. */
    fun unpairQuestion(stay: () -> Unit, unpair: () -> Unit) = show(
        lead = listOf(
            ScreenLine.Tag("Instructor mode"),
            ScreenLine.Title("Unpair this phone?"),
            ScreenLine.Text(
                "The classes saved on this phone are removed and instructor mode closes. " +
                    "Teaching from it again needs a new pairing.",
            ),
        ),
        // As the rider question: "Stay" first, the safe answer, with the focus.
        keys = listOf(Key("Stay", true, stay), Key("Unpair", false, unpair)),
        arrangement = Keys.SIDE,
    )

    /** [rider] is the target: the spec's screen is the switch to rider mode; the other way mirrors it. */
    fun switching(rider: Boolean) {
        val title = if (rider) "Switching to rider mode" else "Switching to instructor mode"
        show(
            lead = listOf(
                ScreenLine.Tag(if (rider) "Rider mode" else "Instructor mode"),
                ScreenLine.Title(title),
                ScreenLine.Working(if (rider) "Closing instructor mode" else "Closing rider mode"),
            ),
            keys = emptyList(),
            // It has no key to take the focus: a screen reader says the title as the screen appears, once.
            paneTitle = title,
            fades = false,
        )
    }

    override fun hide() {
        shown?.let { (it.parent as? ViewGroup)?.removeView(it) }
        shown = null
        page = null
        keyViews = emptyList()
        setters.clear()
        shownLines = emptyList()
    }

    /**
     * The configuration changed. When the window's shape or the system's text size differ from what the screen
     * showing was built for (the phone was turned, say), it is built again, in its place, with the words it has
     * now. The key focus and a screen reader stay on what they were on, and nothing fades.
     */
    fun resized() {
        val root = shown ?: return
        val now = page ?: return
        if (builtFor(Sizes(activity, landscape)) == built) return
        val read = tree(root).indexOfFirst { it.isAccessibilityFocused }
        val focus = keyViews.indexOfFirst { it.isFocused }.let { if (it < 0) now.focus else it }
        root.removeAllViews()
        build(root, now.copy(lead = shownLines.take(now.lead.size), act = shownLines.drop(now.lead.size)))
        keyViews.getOrNull(focus)?.requestFocus()
        tree(root).getOrNull(read)?.performAccessibilityAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
    }

    /** Everything of the window and the settings that [build] reads. */
    private fun builtFor(size: Sizes): List<Any> = activity.resources.displayMetrics.let { listOf(landscape, size.growth, it.heightPixels, it.density) }

    private val landscape: Boolean get() = activity.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE

    private fun tree(from: View): List<View> =
        listOf(from) + ((from as? ViewGroup)?.let { g -> (0 until g.childCount).flatMap { tree(g.getChildAt(it)) } } ?: emptyList())

    /**
     * A pairing screen: [lead] first (the left column in landscape), [act] (the steps) with the keys.
     * Both columns start at the top, and the code page's two keys share one row, "Cancel" first;
     * a plate's keys stay stacked, in the order built (docs/design/app-pairing.md, Layout).
     */
    override fun screen(lead: List<ScreenLine>, act: List<ScreenLine>, keys: List<Key>, focus: Int) =
        show(lead, keys, if (PairingLook.keysInARow(lead, keys.size)) Keys.ROW else Keys.STACKED, act, pairing = true, focus = focus)

    /**
     * Changes the words of the screen showing, in place (the countdown), keeping its keys and focus.
     * False when the lines are not the same kinds as those showing: the caller shows the screen anew.
     */
    override fun retext(lines: List<ScreenLine>): Boolean {
        if (shown == null || lines.size != setters.size || lines.zip(shownLines).any { (a, b) -> a::class != b::class }) return false
        lines.forEachIndexed { i, l -> setters[i]?.invoke(l) }
        shownLines = lines
        // A text view whose new words are as high as the old asks for no layout, and the breaks are decided in one
        // ([AddressText], [FittedPage]).
        shown?.let { root -> tree(root).filterIsInstance<TextView>().forEach(View::requestLayout) }
        return true
    }

    private fun show(
        lead: List<ScreenLine>,
        keys: List<Key>,
        arrangement: Keys = Keys.STACKED,
        act: List<ScreenLine> = emptyList(),
        pairing: Boolean = false,
        focus: Int = 0,
        paneTitle: String? = null,
        fades: Boolean = true,
    ) {
        hide()
        val root = FrameLayout(activity).apply {
            setBackgroundColor(ScreenViews.STAGE)
            // Takes every touch, so nothing reaches the page underneath.
            isClickable = true
            isFocusable = true
            // Set before the screen is attached, so that it is told as a pane that appears.
            accessibilityPaneTitle = paneTitle
        }
        build(root, Page(lead, act, keys, arrangement, pairing, focus))
        activity.addContentView(root, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        shown = root
        // Explicit, not "whatever comes first": the screen says which key holds the focus (issue #1020, 5).
        keyViews.getOrNull(focus)?.requestFocus()
        if (fades && ValueAnimator.areAnimatorsEnabled()) {
            root.alpha = 0f
            root.animate().alpha(1f).setDuration(FADE_MS).start()
        }
    }

    /** Builds [content] into [root] for the window and the text size there are now. */
    private fun build(root: FrameLayout, content: Page) {
        val (lead, act, keys, arrangement, pairing) = content
        val landscape = landscape
        val size = Sizes(activity, landscape)
        setters.clear()
        val views = ScreenViews(activity, size)
        val page = LinearLayout(activity).apply {
            orientation = if (landscape) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
            val pad = size.dp(16f)
            setPadding(pad, pad, pad, pad)
        }
        val leadColumn = column()
        val actColumn = column()
        // A pairing page flows from the top: both columns start at the top, and in portrait the steps
        // follow the time left and the keys follow the steps. The other screens keep their act column
        // at the bottom (portrait) or the middle (landscape).
        if (!pairing) actColumn.gravity = if (landscape) Gravity.CENTER_VERTICAL else Gravity.BOTTOM
        (lead + act).forEachIndexed { i, l ->
            val line = views.line(l)
            (if (i < lead.size) leadColumn else actColumn).addView(line.view)
            setters += line.set
        }
        shownLines = lead + act
        val keyBox = if (arrangement == Keys.STACKED) actColumn else LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        val keyList = mutableListOf<View>()
        keys.forEachIndexed { i, key ->
            val gap = size.dp(PairingLook.KEY_GAP_DP)
            val params = when (arrangement) {
                Keys.SIDE -> LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, if (i == 0) 1f else 2f).apply {
                    if (i > 0) leftMargin = gap
                }
                // "Cancel" takes its words' width plus padding; the main key takes the rest. Both are as high as the taller.
                Keys.ROW -> if (key.main) {
                    LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
                } else {
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT)
                }.apply { if (i > 0) leftMargin = gap }
                Keys.STACKED -> LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    if (i > 0) topMargin = gap
                }
            }
            keyBox.addView(views.key(key).also { keyList += it }, params)
        }
        if (arrangement != Keys.STACKED) actColumn.addView(keyBox, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val height = if (pairing) ViewGroup.LayoutParams.WRAP_CONTENT else ViewGroup.LayoutParams.MATCH_PARENT
        if (landscape) {
            page.addView(leadColumn, LinearLayout.LayoutParams(0, height, 1f))
            // Grown words would run into the keys without the gap the pairing screens have between the columns.
            val gap = pairing || (keys.isNotEmpty() && size.growth > 1f)
            page.addView(actColumn, LinearLayout.LayoutParams(0, height, 1f).apply { if (gap) leftMargin = size.dp(16f) })
        } else {
            // The lead takes what it needs; on a screen that is not a pairing page the act column takes the rest.
            page.addView(leadColumn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            page.addView(
                actColumn,
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, if (pairing) height else 0, if (pairing) 0f else 1f),
            )
        }
        val fitted = FittedPage(activity, page, size.growth, views::grow, scrolls = keys.isNotEmpty())
        root.addView(fitted, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        this.built = builtFor(size)
        keyViews = keyList
        this.page = content
    }

    private fun column() = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }

    private companion object {
        const val FADE_MS = 200L
    }
}
