package org.classbeat.player.mode

import android.text.SpannableString
import android.text.Spanned
import android.text.style.RelativeSizeSpan
import android.util.TypedValue
import android.widget.TextView

/**
 * A string of a native screen that is never wrapped (docs/design/app.md, issue #1271): the pairing code, which is a
 * view of one line, or an e-mail address among other words. [size] gives it a size of its own.
 */
internal class OneLine private constructor(private val view: TextView, private val place: IntRange) {
    private val whole = view.maxLines == 1
    private val full = view.textSize

    /** All of it is on one line, or it is down to its size at the default text size. [factor] is the page's. */
    fun fits(factor: Float): Boolean {
        val layout = view.layout ?: return true
        if (factor * share() <= SMALLEST) return true
        return if (whole) layout.lineCount == 1 else layout.getLineForOffset(place.first) == layout.getLineForOffset(place.last)
    }

    /**
     * Gives it [share] of the size of the words around it; the code, of the size it had when this was made. With
     * [apart] an address begins a line of its own: the system may break one after a "-" to fill the line before.
     */
    fun size(share: Float, apart: Boolean) {
        if (whole) return view.setTextSize(TypedValue.COMPLEX_UNIT_PX, full * share)
        val before = place.first - 1
        val words = StringBuilder(view.text.toString())
        if (before >= 0) words.setCharAt(before, if (apart) '\n' else ' ')
        if (share == share() && words.contentEquals(view.text)) return
        view.text = SpannableString(words).apply {
            if (share < 1f) setSpan(RelativeSizeSpan(share), place.first, place.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }

    private fun share(): Float {
        if (whole) return view.textSize / full
        return (view.text as? Spanned)?.getSpans(0, view.text.length, RelativeSizeSpan::class.java)?.firstOrNull()?.sizeChange ?: 1f
    }

    companion object {
        private const val SMALLEST = 1.001f
        private val ADDRESS = Regex("[^\\s@]+@\\S+")

        /** Where the e-mail address in [text] is. */
        fun address(text: CharSequence): IntRange? = ADDRESS.find(text)?.range

        /** What [view] holds that is never wrapped, if anything. */
        fun of(view: TextView): OneLine? = when {
            view.maxLines == 1 -> OneLine(view, view.text.indices)
            else -> address(view.text)?.let { OneLine(view, it) }
        }
    }
}
