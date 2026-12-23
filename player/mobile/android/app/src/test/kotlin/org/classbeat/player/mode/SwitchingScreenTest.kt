package org.classbeat.player.mode

import android.app.Activity
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The native switching screen of docs/design/app-modes.md (issue #1259): its words and their order, and
 * the title a screen reader is told when it appears.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class SwitchingScreenTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val screens = ModeScreens(activity)

    private val root: View
        get() = activity.findViewById<ViewGroup>(android.R.id.content).let { it.getChildAt(it.childCount - 1) }

    private fun texts(from: View): List<String> = when (from) {
        is TextView -> listOf(from.text.toString())
        is ViewGroup -> (0 until from.childCount).flatMap { texts(from.getChildAt(it)) }
        else -> emptyList()
    }

    @Test
    fun `the tag, the title and what is closing, in that order`() {
        screens.switching(rider = true)
        assertEquals(listOf("●  Rider mode", "Switching to rider mode", "○", "Closing instructor mode"), texts(root))
        screens.switching(rider = false)
        assertEquals(listOf("●  Instructor mode", "Switching to instructor mode", "○", "Closing rider mode"), texts(root))
    }

    @Test
    fun `the screen's pane title is its title, so a screen reader says it as it appears`() {
        screens.switching(rider = true)
        assertEquals("Switching to rider mode", root.accessibilityPaneTitle?.toString())
        screens.switching(rider = false)
        assertEquals("Switching to instructor mode", root.accessibilityPaneTitle?.toString())
    }

    @Test
    fun `a screen with keys has no pane title`() {
        screens.riderQuestion(stay = {}, switch = {})
        assertNull(root.accessibilityPaneTitle)
    }
}
