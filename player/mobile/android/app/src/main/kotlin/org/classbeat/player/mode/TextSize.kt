package org.classbeat.player.mode

import android.webkit.WebView

/**
 * A change of the system's text size while the app runs (issue #1271). The activity is not made anew for it, so that
 * the pairing goes on with the same code; what a new activity would have done for the web views is done here, for
 * the phone's and the external display's ([room]): a web view reads the system's text size by itself only when it
 * is made. The native screen showing follows every change of the configuration ([ModeScreens.resized]).
 */
internal class TextSize(private var fontScale: Float, private val room: (zoom: Int) -> Unit) {
    fun follow(fontScale: Float, page: WebView) {
        if (fontScale == this.fontScale) return
        this.fontScale = fontScale
        page.settings.textZoom = zoom(fontScale)
        room(zoom(fontScale))
    }

    companion object {
        /** The text zoom a web view made at [fontScale] starts with. */
        fun zoom(fontScale: Float): Int = (100 * fontScale).toInt()
    }
}
