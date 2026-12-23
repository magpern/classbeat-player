package org.classbeat.player.mode

import android.webkit.WebView

/**
 * A change of the system's text size while the app runs (issue #1271). The activity is not made anew for it, so that
 * the pairing goes on with the same code; what a new activity would have done is done here. The native screen
 * showing is built again at the new size ([screens]), and the web views take it, the phone's and the external
 * display's ([room]): a web view reads the system's text size by itself only when it is made.
 */
internal class TextSize(private var fontScale: Float, private val screens: () -> Unit, private val room: (zoom: Int) -> Unit) {
    fun follow(fontScale: Float, page: WebView) {
        if (fontScale == this.fontScale) return
        this.fontScale = fontScale
        screens()
        page.settings.textZoom = zoom(fontScale)
        // The page measures what fits when its window changes, and this change is none.
        page.evaluateJavascript(MEASURE_AGAIN, null)
        room(zoom(fontScale))
    }

    companion object {
        const val MEASURE_AGAIN = "requestAnimationFrame(() => dispatchEvent(new Event('resize')))"

        /** The text zoom a web view made at [fontScale] starts with. */
        fun zoom(fontScale: Float): Int = (100 * fontScale).toInt()
    }
}
