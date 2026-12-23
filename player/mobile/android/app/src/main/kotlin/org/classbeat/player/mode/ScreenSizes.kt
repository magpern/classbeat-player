package org.classbeat.player.mode

import android.app.Activity
import android.util.TypedValue

/**
 * The spec's floors: a share of the window height, portrait or landscape, never under the minimum (app.md A1).
 * They are the sizes at the system's default text size and below; [growth] is what a larger one asks for.
 */
internal class Sizes(activity: Activity, landscape: Boolean) {
    private val metrics = activity.resources.displayMetrics
    private val height = metrics.heightPixels.toFloat()
    val value = floor(if (landscape) 0.06f else 0.034f, 21f)
    val text = floor(if (landscape) 0.045f else 0.026f, 16.5f)
    val key = floor(if (landscape) 0.034f else 0.019f, 12.5f)

    /** The pairing code: the value tier's cap height as iOS sizes it, then [PairingLook.CODE_SCALE] (issue #1020, 2). */
    val code = PairingLook.codePx(value)
    val label = floor(if (landscape) 0.027f else 0.015f, 10f)

    /**
     * How much the system's text size enlarges the system's own body text (16 sp), 1 at the default and below:
     * the one factor every text on the screen takes. It is the system's sp conversion at that size, which from
     * Android 14 is a curve, so not `fontScale`.
     */
    val growth: Float = (TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, BODY_SP, metrics) / (BODY_SP * metrics.density))
        .let { if (it > 1.001f) it else 1f }

    fun dp(value: Float): Int = (value * metrics.density + 0.5f).toInt()

    private fun floor(share: Float, minDp: Float) = maxOf(height * share, minDp * metrics.density)

    private companion object {
        /** The size of Android's body text. */
        const val BODY_SP = 16f
    }
}
