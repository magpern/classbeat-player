package org.classbeat.player.mode

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * A native screen's page at the system's text size (docs/design/app.md). Every text takes [growth], the one
 * factor the system asks for, as far as no word is broken or cut. A string that is never wrapped ([OneLine]: the
 * pairing code, an e-mail address) grows with it only as far as its own line holds it, and does not hold the rest
 * back; the rest stays smaller than the code. A screen with keys [scrolls] when the grown page is higher than the
 * window; the screen without keys, which is brief, grows only as far as all of it fits. At growth 1 nothing
 * is touched: the page is as it was built, filling the window.
 */
internal class FittedPage(
    context: Context,
    private val page: ViewGroup,
    private val growth: Float,
    private val grow: (Float) -> Unit,
    private val scrolls: Boolean,
) : ScrollView(context) {
    /** The window and the words last fitted, and the factor found: see [onMeasure]. */
    private var fittedFor: String? = null
    private var factor = 1f

    init {
        isFillViewport = true
        // Only the keys take key focus (issue #1020).
        isFocusable = false
        addView(page, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        // Grown text keeps inside the safe area, where the window has not already been padded for it.
        if (growth > 1f) {
            ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
                val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
        }
    }

    // An activity that is an AppCompatActivity does not ask for the insets when a view is added to it.
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (growth > 1f) requestApplyInsets()
    }

    /**
     * Fits the text again when the window or its safe area changes, or the words do. A countdown's digits
     * alone do not ask for it, as long as the words still fit.
     */
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        if (growth <= 1f) return
        val window = "${MeasureSpec.getSize(widthMeasureSpec)}x${MeasureSpec.getSize(heightMeasureSpec)} " +
            "$paddingLeft $paddingTop $paddingRight $paddingBottom "
        val asked = window + texts(page).joinToString("|") { it.text.replace(DIGIT, "0").replace('\n', ' ') }
        if (asked != fittedFor || (factor > 1f && !texts(page).all { whole(it) && OneLine.of(it)?.fits(factor) != false })) {
            fittedFor = asked
            fit(widthMeasureSpec, heightMeasureSpec)
        }
    }

    private fun fit(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val room = MeasureSpec.getSize(heightMeasureSpec) - paddingTop - paddingBottom
        factor = growth
        while (true) {
            grow(factor)
            val texts = texts(page)
            texts.forEach { OneLine.of(it)?.size(1f, apart = false) }
            super.onMeasure(widthMeasureSpec, heightMeasureSpec)
            if (factor <= 1f) return
            for (line in texts.mapNotNull(OneLine::of)) {
                var own = factor
                var apart = false
                while (!line.fits(factor)) {
                    // First a line of its own, then smaller.
                    if (apart) own = maxOf(1f, own * STEP)
                    apart = true
                    line.size(own / factor, apart)
                    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
                }
            }
            if (texts.all(::whole) && codeLeads(texts) && (scrolls || page.measuredHeight <= room)) return
            factor = maxOf(1f, factor * STEP)
        }
    }

    /** The code stays the largest text on its page. */
    private fun codeLeads(texts: List<TextView>): Boolean {
        val code = texts.firstOrNull { it.maxLines == 1 } ?: return true
        return texts.all { it === code || it.textSize * LEAD <= code.textSize }
    }

    private fun texts(from: View): List<TextView> = when (from) {
        is TextView -> listOf(from)
        is ViewGroup -> (0 until from.childCount).flatMap { texts(from.getChildAt(it)) }
        else -> emptyList()
    }

    private companion object {
        const val STEP = 0.95f

        /** How much larger than every other text the code is at the least. */
        const val LEAD = 1.05f
        val DIGIT = Regex("\\d")

        /**
         * No line ends inside a word, and no line is left out. The system also breaks a web address before a "/"
         * or a "." and after a "/" or a "-". What is never wrapped is not looked at here: [OneLine] fits it.
         */
        fun whole(view: TextView): Boolean {
            val layout = view.layout ?: return true
            if (view.maxLines == 1) return true
            val address = OneLine.address(view.text)
            if (layout.lineCount > view.maxLines) return false
            return (0 until layout.lineCount - 1).all { line ->
                val end = layout.getLineEnd(line)
                end == 0 || end >= layout.text.length || (address != null && end - 1 in address) ||
                    layout.text[end - 1].let { it.isWhitespace() || it == '/' || it == '-' } || layout.text[end] in "/."
            }
        }
    }
}
