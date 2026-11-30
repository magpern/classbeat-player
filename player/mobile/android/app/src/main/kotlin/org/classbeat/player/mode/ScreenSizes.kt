package org.classbeat.player.mode

import android.app.Activity

/** The spec's floors: a share of the window height, portrait or landscape, never under the minimum (app.md A1). */
internal class Sizes(activity: Activity, landscape: Boolean) {
    private val metrics = activity.resources.displayMetrics
    private val height = metrics.heightPixels.toFloat()
    val value = floor(if (landscape) 0.06f else 0.034f, 21f)
    val text = floor(if (landscape) 0.045f else 0.026f, 16.5f)
    val key = floor(if (landscape) 0.034f else 0.019f, 12.5f)

    /** The pairing code: the value tier's cap height as iOS sizes it, then [PairingLook.CODE_SCALE] (issue #1020, 2). */
    val code = PairingLook.codePx(value)
    val label = floor(if (landscape) 0.027f else 0.015f, 10f)

    fun dp(value: Float): Int = (value * metrics.density + 0.5f).toInt()

    private fun floor(share: Float, minDp: Float) = maxOf(height * share, minDp * metrics.density)
}
