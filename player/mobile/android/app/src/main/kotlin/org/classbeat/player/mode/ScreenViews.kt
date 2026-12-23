package org.classbeat.player.mode

import android.app.Activity
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * The parts the native screens are drawn from (ModeScreens.kt lays them out): each line of a screen
 * and each key, in the bundled faces ([PairingLook] fixes which). A line comes with the setter that
 * changes its words in place, for the countdown.
 */
internal class ScreenViews(private val activity: Activity, private val size: Sizes) {
    /** A line's view, and how to change its words in place; null when it never changes. */
    class Built(val view: View, val set: ((ScreenLine) -> Unit)?)

    /** What re-sizes each part built so far to a factor of its size at the system's default text size. */
    private val grown = mutableListOf<(Float) -> Unit>()

    /** Sizes all the parts at [factor]; 1 is how they were built. */
    fun grow(factor: Float) = grown.forEach { it(factor) }

    private val faces = PairingFaces(activity.assets)

    fun line(line: ScreenLine): Built = when (line) {
        is ScreenLine.Code -> code(line)
        is ScreenLine.Plate -> plate(line)
        is ScreenLine.Step -> step(line)
        is ScreenLine.Working -> working(line)
        else -> {
            val (px, color) = when (line) {
                is ScreenLine.Tag -> size.label to LIGHT_2
                is ScreenLine.Note -> size.label to LIGHT_2
                is ScreenLine.Title -> size.value to LIGHT_1
                else -> size.text to LIGHT_1
            }
            val plain = if (line is ScreenLine.Text) AddressText(activity, px) else TextView(activity)
            val view = text(words(line), px, color, PairingLook.face(line), view = plain)
            Built(view) { view.text = words(it) }
        }
    }

    private fun words(line: ScreenLine): String = when (line) {
        is ScreenLine.Tag -> "●  ${line.words}"
        is ScreenLine.Note -> "□  ${line.words}"
        is ScreenLine.Title -> line.words
        is ScreenLine.Text -> line.words
        is ScreenLine.Working -> line.words
        is ScreenLine.Step -> line.words
        is ScreenLine.Code -> line.code
        is ScreenLine.Plate -> "${line.head}\n${line.body}"
    }

    private fun code(line: ScreenLine.Code): Built {
        val box = panel(STAGE_RAISED, border = true)
        box.addView(text("Code", size.label, LIGHT_2, PairingLook.CODE_LABEL))
        // The number face over the value tier: the largest text on the screen, one line, never wrapped or shrunk.
        val code = text(line.code, size.code, LIGHT_1, PairingLook.face(line)).apply {
            letterSpacing = PairingLook.CODE_SPACING_EM
            maxLines = 1
        }
        box.addView(code)
        return Built(box) { if (it is ScreenLine.Code) code.text = it.code }
    }

    private fun plate(line: ScreenLine.Plate): Built {
        val box = panel(LIGHT_1)
        val head = text(line.head, size.text, INK, PairingLook.PLATE_HEAD)
        val body = text(line.body, size.text, INK, PairingLook.PLATE_BODY)
        box.addView(head)
        box.addView(body)
        return Built(box) {
            if (it is ScreenLine.Plate) {
                head.text = it.head
                body.text = it.body
            }
        }
    }

    /** The numeral in its own column and the words in theirs, so a wrapped line stays under the words (`.steps li`). */
    private fun step(line: ScreenLine.Step): Built {
        val numeral = text("${line.number}", size.text, LIGHT_1, PairingLook.face(line), pad = false).apply {
            gravity = Gravity.START
        }
        val column = { factor: Float -> numeral.width = (PairingLook.NUMERAL_EM * size.text * factor).toInt() }
        column(1f)
        grown += column
        val said = text(line.words, size.text, LIGHT_1, PairingLook.STEP_WORDS, pad = false)
        val row = hanging(numeral, said, "${line.number}. ${line.words}")
        return Built(row) {
            if (it is ScreenLine.Step) {
                numeral.text = "${it.number}"
                said.text = it.words
                row.contentDescription = "${it.number}. ${it.words}"
            }
        }
    }

    /** The still, hollow working marker (it does not spin: spec, motion) and its words, the words in their own column. */
    private fun working(line: ScreenLine.Working): Built {
        val marker = text("○", size.text, LIGHT_1, PairingLook.face(line), pad = false)
        val said = text(line.words, size.text, LIGHT_1, PairingLook.face(line), pad = false)
        val row = hanging(marker, said, line.words)
        return Built(row) {
            if (it is ScreenLine.Working) {
                said.text = it.words
                row.contentDescription = it.words
            }
        }
    }

    /** A marker column and a words column side by side; one screen-reader stop, read together. */
    private fun hanging(marker: TextView, said: TextView, spoken: String) = LinearLayout(activity).apply {
        orientation = LinearLayout.HORIZONTAL
        setPadding(0, 0, 0, size.dp(12f))
        val gap = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        val column = { factor: Float ->
            gap.marginEnd = (PairingLook.NUMERAL_GAP_EM * size.text * factor).toInt()
            marker.layoutParams = gap
        }
        addView(marker, gap)
        column(1f)
        grown += column
        addView(said, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        contentDescription = spoken
        // One TalkBack stop, but no D-pad or keyboard stop: only the keys take key focus (issue #1020, 4).
        isFocusable = false
        isScreenReaderFocusable = true
        marker.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        said.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun text(words: String, px: Float, color: Int, face: Face, pad: Boolean = true, view: TextView = TextView(activity)) = view.apply {
        text = words
        setTextSize(TypedValue.COMPLEX_UNIT_PX, px)
        grown += { factor -> setTextSize(TypedValue.COMPLEX_UNIT_PX, px * factor) }
        setTextColor(color)
        // The face as bundled: a bold style over a 700 or 800 face would draw it twice.
        typeface = faces.of(face)
        if (pad) setPadding(0, 0, 0, size.dp(12f))
    }

    private fun panel(color: Int, border: Boolean = false) = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        val pad = size.dp(16f)
        setPadding(pad, pad, pad, pad - size.dp(12f))
        background = GradientDrawable().apply {
            cornerRadius = size.dp(8f).toFloat()
            setColor(color)
            if (border) setStroke(size.dp(PairingLook.PANEL_BORDER_DP), STAGE_LINE)
        }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = size.dp(12f)
        }
    }

    fun key(key: ModeScreens.Key): Button = Button(activity).apply {
        text = key.label
        isAllCaps = false
        minHeight = size.dp(PairingLook.KEY_MIN_DP)
        minimumHeight = size.dp(PairingLook.KEY_MIN_DP)
        // A key takes its words' width plus padding unless its row gives it more; its words wrap at two lines.
        minWidth = 0
        minimumWidth = 0
        maxLines = PairingLook.KEY_MAX_LINES
        // Grown text takes the lines it needs: none of a key's words is cut off.
        grown += { factor ->
            setTextSize(TypedValue.COMPLEX_UNIT_PX, size.key * factor)
            maxLines = if (factor > 1f) Int.MAX_VALUE else PairingLook.KEY_MAX_LINES
        }
        gravity = Gravity.CENTER
        setPadding(size.dp(16f), size.dp(12f), size.dp(16f), size.dp(12f))
        stateListAnimator = null
        setTextSize(TypedValue.COMPLEX_UNIT_PX, size.key)
        typeface = faces.of(PairingLook.KEY)
        setTextColor(if (key.main) INK else LIGHT_1)
        background = GradientDrawable().apply {
            cornerRadius = size.dp(8f).toFloat()
            setColor(if (key.main) LIGHT_1 else STAGE_RAISED)
            setStroke(size.dp(2f), if (key.main) LIGHT_1 else LIGHT_3)
        }
        isFocusable = true
        setOnClickListener { key.press() }
    }

    companion object {
        // docs/design tokens: stage, stage-raised, stage-line, light-1, light-2, light-3, ink. No hue (rule 7).
        val STAGE = Color.parseColor("#000000")
        val STAGE_RAISED = Color.parseColor("#17171c")
        val STAGE_LINE = Color.parseColor("#3a3a42")
        val LIGHT_1 = Color.parseColor("#f6f4ef")
        val LIGHT_2 = Color.parseColor("#bdbab2")
        val LIGHT_3 = Color.parseColor("#9a978f")
        val INK = Color.parseColor("#000000")
    }
}
