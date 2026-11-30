package org.classbeat.player.mode

import android.graphics.Typeface
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import org.classbeat.player.mode.PairingHarness.CODE
import org.classbeat.player.mode.PairingHarness.sizes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The native pairing code page against docs/design/app-pairing.md and its mock-ups (issue #1014): faces,
 * the key row, the flow of the columns, the hanging indents and the panel border, measured in a real
 * view tree at every window size the issue names.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class PairingLayoutTest {
    private val waiting = PairingHarness.screen(PairingHarness.code, returned = true)
    private val codePage = PairingHarness.screen(PairingHarness.code)
    private val states = listOf("code" to codePage, "waiting" to waiting, "plate" to PairingHarness.plate, "asking" to PairingHarness.asking, "paired" to PairingHarness.paired)

    private fun system(t: Typeface) = t === Typeface.DEFAULT || t === Typeface.DEFAULT_BOLD || t === Typeface.MONOSPACE || t === Typeface.SANS_SERIF || t === Typeface.SERIF

    @Test
    fun `no pairing view is in the system face or monospace`() {
        for ((name, screen) in states) {
            val shown = PairingHarness.show(390, 844, screen)
            for (t in shown.texts()) assertFalse("$name: '${t.text}' is in a system face", system(t.typeface))
        }
    }

    @Test
    fun `the code, the title and the step numerals are in the number face, everything else in the text face`() {
        val shown = PairingHarness.show(390, 844, codePage)
        val number = shown.text(CODE).typeface
        assertEquals(800, number.weight)
        assertSame(number, shown.text("Pair this phone").typeface)
        for (n in 1..3) assertSame(number, shown.text("$n").typeface)
        val words = shown.texts().filter { it.typeface !== number }
        assertTrue(words.isNotEmpty())
        // The text face is Atkinson: 400, or 700 for the tag, the "Code" label and the keys.
        for (t in words) assertTrue("'${t.text}' weight ${t.typeface.weight}", t.typeface.weight == 400 || t.typeface.weight == 700)
        for (bold in listOf("Code", "Cancel", "Open the site")) assertEquals(bold, 700, shown.text(bold).typeface.weight)
        assertEquals(700, shown.startingWith("●").typeface.weight)
        for (plain in listOf("The code runs out in 9:41", "Sign in and type the code.")) assertEquals(plain, 400, shown.text(plain).typeface.weight)
    }


    @Test
    fun `the code keeps one line at 0_12 em, never wrapped or shrunk, at every size`() {
        for ((w, h) in sizes) for (density in listOf(1f, 2.75f)) {
            val shown = PairingHarness.show(w, h, codePage, density)
            val code = shown.text(CODE)
            val where = "$w x $h at $density"
            assertEquals(where, 0.12f, code.letterSpacing, 0.0001f)
            assertEquals(where, 1, code.layout.lineCount)
            assertEquals(where, 0, code.layout.getEllipsisCount(0))
            val panel = code.parent as View
            assertTrue(where, code.layout.getLineWidth(0) <= panel.width - panel.paddingLeft - panel.paddingRight)
            // The largest text on the page.
            assertTrue(where, shown.texts().none { it !== code && it.textSize > code.textSize })
        }
    }

    @Test
    fun `the code is sized as on iOS and fills the panel at 360 wide`() {
        for ((w, h) in sizes) for (density in listOf(1f, 2.75f)) {
            val shown = PairingHarness.show(w, h, codePage, density)
            val code = shown.text(CODE)
            val landscape = w > h
            // The value tier's cap height (3.4 % / 6 % of the height, 21 dp at least), over the number face's cap ratio
            // 0.8 with the 5.1 % margin, times 1.25: PairingSizes.swift's formula, not the cap height used as a font size.
            val value = maxOf(h * density * (if (landscape) 0.06f else 0.034f), 21f * density)
            assertEquals("$w x $h at $density", value * 1.051f / 0.8f * 1.25f, code.textSize, 0.6f)
        }
        val shown = PairingHarness.show(360, 640, codePage)
        val code = shown.text(CODE)
        val panel = code.parent as View
        val share = code.layout.getLineWidth(0) / (panel.width - panel.paddingLeft - panel.paddingRight)
        assertTrue("fills $share of the panel", share >= 0.6f && share <= 1f)
    }

    @Test
    fun `the step numeral column is 1_6 em and the gap 0_6 em of the step text, at every size`() {
        for ((w, h) in sizes) for (density in listOf(1f, 2.75f)) for ((name, screen) in listOf("code" to codePage, "waiting" to waiting)) {
            val shown = PairingHarness.show(w, h, screen, density)
            for (n in 1..3) {
                val row = shown.all().first { it.contentDescription?.startsWith("$n. ") == true } as LinearLayout
                val numeral = row.getChildAt(0) as TextView
                val said = row.getChildAt(1) as TextView
                val em = said.textSize
                val where = "$name step $n $w x $h at $density"
                assertEquals(where, 1.6f * em, numeral.width.toFloat(), 1.01f)
                assertEquals(where, 0.6f * em, (shown.left(said) - shown.right(numeral)).toFloat(), 1.01f)
            }
        }
    }

    @Test
    fun `step one says the button below opens the page in the browser`() {
        val shown = PairingHarness.show(390, 844, codePage)
        val one = shown.all().first { it.contentDescription?.startsWith("1. ") == true }
        assertEquals("1. Open https://player.example/pair: the button below opens it in your browser", one.contentDescription)
    }

    @Test
    fun `the step and working rows are read by TalkBack but take no key focus, only the keys do`() {
        for ((w, h) in sizes) for ((name, screen) in listOf("code" to codePage, "waiting" to waiting)) {
            val shown = PairingHarness.show(w, h, screen)
            val rows = shown.all().filter { it is LinearLayout && it.contentDescription != null }
            assertTrue("$name $w x $h", rows.size >= 3)
            for (row in rows) {
                assertFalse("$name $w x $h '${row.contentDescription}' takes key focus", row.isFocusable)
                assertTrue("$name $w x $h '${row.contentDescription}'", row.isScreenReaderFocusable)
            }
            // Walking forward with the keyboard or D-pad stops on the keys and nothing else.
            val stops = shown.root.getFocusables(View.FOCUS_FORWARD).filter { it !== shown.root }
            assertEquals("$name $w x $h", listOf("Cancel", shown.keys()[1].text.toString()), stops.map { (it as Button).text.toString() })
        }
    }

    @Test
    fun `the key the screen names holds the focus, whichever it is`() {
        for ((w, h) in sizes) for ((name, screen) in listOf("code" to codePage, "plate" to PairingHarness.plate)) for (focus in 0..1) {
            val shown = PairingHarness.show(w, h, screen, focus = focus)
            assertEquals("$name $w x $h", shown.keys()[focus].text.toString(), shown.keys().single { it.isFocused }.text.toString())
        }
    }

    @Test
    fun `focus starts on Cancel on the code pages, and on the first key elsewhere, set explicitly`() {
        for ((w, h) in sizes) {
            for ((name, screen) in listOf("code" to codePage, "waiting" to waiting)) {
                val shown = PairingHarness.show(w, h, screen)
                val keys = shown.keys()
                assertEquals("$name $w x $h", "Cancel", keys.single { it.isFocused }.text.toString())
                // The explicit choice and the reading order agree: Cancel is also the first key.
                assertEquals("$name $w x $h", "Cancel", keys.first().text.toString())
                assertEquals("$name $w x $h", "Cancel", screen.keys[screen.focus].label)
            }
            for ((name, screen) in listOf("plate" to PairingHarness.plate, "asking" to PairingHarness.asking, "paired" to PairingHarness.paired)) {
                val shown = PairingHarness.show(w, h, screen)
                assertEquals("$name $w x $h", shown.keys().first().text.toString(), shown.keys().single { it.isFocused }.text.toString())
            }
        }
    }

    @Test
    fun `the code panel draws its two pixel border in the stage line colour`() {
        val shown = PairingHarness.show(390, 844, codePage, 1f)
        val panel = shown.text(CODE).parent as View
        val line = android.graphics.Color.parseColor("#3a3a42")
        val y = shown.top(panel) + panel.height / 2
        assertEquals(line, shown.pixel(shown.left(panel), y))
        assertEquals(line, shown.pixel(shown.left(panel) + 1, y))
        assertNotEquals(line, shown.pixel(shown.left(panel) + 3, y))
    }

    @Test
    fun `the keys share one row, Cancel first, equal and tall enough, at every size`() {
        for ((name, screen) in listOf("code" to codePage, "waiting" to waiting)) for ((w, h) in sizes) for (density in listOf(1f, 2.75f)) {
            val shown = PairingHarness.show(w, h, screen, density)
            val where = "$name $w x $h at $density"
            val cancel = shown.key("Cancel")
            val main = shown.keys().single { it !== cancel }
            assertEquals(where, listOf("Cancel", main.text.toString()), shown.keys().map { it.text.toString() })
            assertTrue(where, main.text.toString() == "Open the site" || main.text.toString() == "Open the page again")
            // One row: the same parent and top, never stacked, Cancel at the left.
            assertSame(cancel.parent as View, main.parent as View)
            assertEquals(where, LinearLayout.HORIZONTAL, ((cancel.parent) as LinearLayout).orientation)
            assertEquals(where, shown.top(cancel), shown.top(main))
            assertEquals(where, cancel.height, main.height)
            assertTrue(where, cancel.height >= 64 * density - 1)
            assertTrue(where, shown.left(main) - shown.right(cancel) >= 12 * density - 1)
            // "Cancel" keeps its words' width plus padding, the main key takes the rest.
            assertTrue(where, cancel.width < main.width)
            assertTrue(where, shown.right(main) <= shown.root.width)
            // Two lines at most, nothing cut off.
            for (k in listOf(cancel, main)) {
                assertTrue(where, k.layout.lineCount <= 2)
                assertEquals(where, 0, k.layout.getEllipsisCount(k.layout.lineCount - 1))
                assertTrue(where, k.height >= k.layout.height)
            }
        }
    }

    @Test
    fun `when one key wraps both keys grow together`() {
        val keys = codePage.keys.map { if (it.main) it.copy(label = "Open the page again in your browser now, and then come back to this phone to see the answer") else it }
        for ((w, h) in listOf(768 to 1024)) {
            val shown = PairingHarness.show(w, h, codePage.copy(keys = keys))
            val cancel = shown.key("Cancel")
            val main = shown.keys().single { it !== cancel }
            assertEquals("$w x $h", 2, main.layout.lineCount)
            assertEquals("$w x $h", 1, cancel.layout.lineCount)
            assertEquals("$w x $h", main.height, cancel.height)
            assertTrue("$w x $h", main.height > 64 * shown.density)
        }
    }

    @Test
    fun `a plate keeps its keys stacked, Start again first, and a lone key is full width`() {
        for ((w, h) in sizes) {
            val plate = PairingHarness.show(w, h, PairingHarness.plate)
            val keys = plate.keys()
            assertEquals(listOf("Start again", "Rider mode"), keys.map { it.text.toString() })
            assertTrue(plate.top(keys[1]) >= plate.bottom(keys[0]) + 12)
            assertEquals(plate.left(keys[0]), plate.left(keys[1]))
            for (lone in listOf(PairingHarness.asking, PairingHarness.paired)) {
                val shown = PairingHarness.show(w, h, lone)
                val key = shown.keys().single()
                assertEquals("$w x $h", (key.parent as View).width, key.width)
            }
        }
    }

    @Test
    fun `portrait flows from the top, steps follow the time left, keys follow the steps, nothing scrolls`() {
        for ((w, h) in listOf(390 to 844, 360 to 640, 768 to 1024)) for (density in listOf(1f, 2.75f)) for ((name, screen) in listOf("code" to codePage, "waiting" to waiting)) {
            val shown = PairingHarness.show(w, h, screen, density)
            val where = "$name $w x $h at $density"
            val limit = (PairingLook.MAX_GAP_DP * density).toInt()
            val left = shown.startingWith("The code runs out")
            val steps = (1..3).map { n -> shown.all().first { it.contentDescription?.startsWith("$n. ") == true } }
            assertTrue(where, shown.top(steps[0]) - shown.bottom(left) in 0..limit)
            assertTrue(where, shown.top(shown.key("Cancel")) - shown.bottom(steps[2]) in 0..limit)
            assertTrue(where, shown.bottom(shown.key("Cancel")) <= shown.root.height)
        }
    }

    @Test
    fun `landscape starts both columns at the top`() {
        for ((w, h) in listOf(844 to 390, 640 to 360, 1024 to 768)) for ((name, screen) in listOf("code" to codePage, "waiting" to waiting, "asking" to PairingHarness.asking, "plate" to PairingHarness.plate)) {
            val shown = PairingHarness.show(w, h, screen)
            val columns = (shown.root.getChildAt(0) as LinearLayout).let { page -> (0 until page.childCount).map { page.getChildAt(it) } }
            val where = "$name $w x $h"
            assertEquals(where, 2, columns.size)
            val first = columns.map { (it as LinearLayout).getChildAt(0) }
            assertEquals(where, shown.top(first[0]), shown.top(first[1]))
            assertEquals(where, shown.top(columns[0]), shown.top(columns[1]))
        }
    }

    @Test
    fun `the three steps start their words at one x, the numerals before them, a wrapped line stays in the words column`() {
        for ((w, h) in listOf(360 to 640, 390 to 844, 640 to 360)) {
            val shown = PairingHarness.show(w, h, codePage)
            val rows = (1..3).map { n -> shown.all().first { it.contentDescription?.startsWith("$n. ") == true } as LinearLayout }
            val numerals = rows.map { it.getChildAt(0) as TextView }
            val said = rows.map { it.getChildAt(1) as TextView }
            val where = "$w x $h"
            assertEquals(where, 1, numerals.map { shown.left(it) }.toSet().size)
            assertEquals(where, 1, said.map { shown.left(it) }.toSet().size)
            assertTrue(where, shown.left(said[0]) > shown.right(numerals[0]) - 1)
            for (s in said) assertEquals(where, shown.left(said[0]), shown.left(s))
            // The words are a view of their own, so every line of them is in that column.
            for (s in said) assertTrue(where, s.layout.getLineLeft(0) >= 0f && shown.left(s) >= shown.right(numerals[0]))
            // One screen-reader stop per step: the row reads numeral and words together.
            for ((i, row) in rows.withIndex()) {
                assertTrue(where, row.isScreenReaderFocusable)
                assertEquals(where, "${i + 1}. ${said[i].text}", row.contentDescription)
                assertEquals(where, View.IMPORTANT_FOR_ACCESSIBILITY_NO, numerals[i].importantForAccessibility)
                assertEquals(where, View.IMPORTANT_FOR_ACCESSIBILITY_NO, said[i].importantForAccessibility)
            }
        }
    }

    @Test
    fun `a wrapped step and a wrapped working line stay in the words column`() {
        val long = "Open https://a-server-with-a-very-long-name.classbeat.example.org/pair in your browser and keep this phone near you"
        val steps = listOf(ScreenLine.Step(1, long), ScreenLine.Step(2, "Sign in and type the code."), ScreenLine.Step(3, "Confirm only if this phone shows the same code."))
        val working = ScreenLine.Working("Not yet confirmed on the website, so look at the other device and check it again")
        val screen = waiting.copy(lead = waiting.lead.map { if (it is ScreenLine.Working) working else it }, act = steps)
        for ((w, h) in listOf(360 to 640, 640 to 360)) {
            val shown = PairingHarness.show(w, h, screen)
            val where = "$w x $h"
            val row = shown.all().first { it.contentDescription?.startsWith("1. ") == true } as LinearLayout
            val numeral = row.getChildAt(0) as TextView
            val said = row.getChildAt(1) as TextView
            assertTrue(where, said.layout.lineCount > 1)
            // Every line of the words is inside the words' view, which starts after the numeral column.
            assertTrue(where, shown.left(said) >= shown.right(numeral))
            assertTrue(where, said.layout.getLineLeft(1) == said.layout.getLineLeft(0))
            val marker = shown.text("○")
            val line = marker.parent as LinearLayout
            val workingWords = line.getChildAt(1) as TextView
            assertEquals(where, working.words, workingWords.text.toString())
            assertTrue(where, workingWords.layout.lineCount > 1)
            assertTrue(where, shown.left(workingWords) >= shown.right(marker))
            assertEquals(where, workingWords.layout.getLineLeft(0), workingWords.layout.getLineLeft(1))
            assertTrue(where, line.isScreenReaderFocusable)
            assertEquals(where, working.words, line.contentDescription)
        }
    }


    @Test
    fun `a countdown retext changes the words and keeps the faces`() {
        val shown = PairingHarness.show(390, 844, codePage)
        val number = shown.text(CODE).typeface
        val next = PairingHarness.screen(PairingHarness.code.copy(expiresAt = 540_000))
        assertTrue(shown.screens.retext(next.lines))
        assertEquals("The code runs out in 9:00", shown.startingWith("The code runs out").text.toString())
        assertSame(number, shown.text(CODE).typeface)
    }
}
