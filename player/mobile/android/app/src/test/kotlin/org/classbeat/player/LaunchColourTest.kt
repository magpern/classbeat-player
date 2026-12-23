package org.classbeat.player

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.view.ContextThemeWrapper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

/** The app starts in its own black stage (issue #1263): the window the system draws first, and the web view. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class LaunchColourTest {
    @Test
    fun `the activity's window is black, in light and dark appearance`() {
        for (night in listOf("notnight", "night")) {
            RuntimeEnvironment.setQualifiers("+$night")
            val themed = ContextThemeWrapper(RuntimeEnvironment.getApplication(), R.style.AppTheme_NoActionBar)
            val values = themed.obtainStyledAttributes(intArrayOf(android.R.attr.windowBackground))
            val background = values.getDrawable(0)
            values.recycle()
            assertTrue("$night: $background", background is ColorDrawable)
            assertEquals(night, Color.BLACK, (background as ColorDrawable).color)
        }
    }

    @Test
    fun `the web view is black until its page has painted`() {
        val config = File("src/main/assets/capacitor.config.json").readText()
        assertTrue(config, Regex("\"backgroundColor\"\\s*:\\s*\"#000000\"").containsMatchIn(config))
    }
}
