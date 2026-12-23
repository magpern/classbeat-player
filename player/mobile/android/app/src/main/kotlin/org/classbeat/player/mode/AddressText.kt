package org.classbeat.player.mode

import android.content.Context
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.RelativeSizeSpan
import android.widget.TextView

/**
 * A line of a native screen that may end in an e-mail address (docs/design/app.md, issues #1271 and #1274). It lays the
 * address out for the width it gets: where it is while the whole line takes one line; else on a line of its own, made
 * smaller if that line does not hold it, never below [usual], its size in px at the default text size; else broken
 * ([AddressBreaks]). A screen reader is given the line as it was, without those breaks.
 */
internal class AddressText(context: Context, private val usual: Float) : TextView(context) {
    /** The line as given, and as it was last laid out. */
    private var given = ""
    private var laid: String? = null

    /** The line's words, without the breaks made for its width. */
    val words: String get() = text.toString().let { if (it == laid) given else it }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        if (MeasureSpec.getMode(widthMeasureSpec) != MeasureSpec.UNSPECIFIED) {
            lay(MeasureSpec.getSize(widthMeasureSpec) - compoundPaddingLeft - compoundPaddingRight)
        }
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    private fun lay(width: Int) {
        val words = words
        val at = ADDRESS.find(words)?.range?.first
        var shown = words
        var start = 0
        var share = 1f
        if (at != null && width > 0 && !fits(words, textSize, width)) {
            val address = words.substring(at)
            var size = textSize
            while (size > usual * SMALLEST && !fits(address, size, width)) size = maxOf(usual, size * STEP)
            val lines = if (fits(address, size, width)) listOf(address) else AddressBreaks.lines(address) { fits(it, size, width) }
            val before = words.substring(0, at).trimEnd()
            val head = if (before.isEmpty()) "" else "$before\n"
            shown = head + lines.joinToString("\n")
            start = head.length
            share = size / textSize
        }
        given = words
        laid = shown
        val spoken = words.takeIf { it != shown }
        if (contentDescription?.toString() != spoken) contentDescription = spoken
        if (shown == text.toString() && share == share()) return
        text = SpannableString(shown).apply {
            if (share < 1f) setSpan(RelativeSizeSpan(share), start, shown.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }

    private fun share(): Float = (text as? Spanned)?.getSpans(0, text.length, RelativeSizeSpan::class.java)?.firstOrNull()?.sizeChange ?: 1f

    private fun fits(words: String, size: Float, width: Int): Boolean =
        TextPaint(paint).also { it.textSize = size }.measureText(words) <= width

    private companion object {
        const val STEP = 0.95f
        const val SMALLEST = 1.001f
        val ADDRESS = Regex("[^\\s@]+@\\S+")
    }
}
