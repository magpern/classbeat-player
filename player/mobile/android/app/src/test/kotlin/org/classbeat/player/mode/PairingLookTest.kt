package org.classbeat.player.mode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What the pairing screens fix about their look (issue #1014), and the bundled font files behind it. Pure JVM. */
class PairingLookTest {
    private val fonts = File("src/main/assets/fonts")
    private val ios = File("../../ios/App/App")

    @Test
    fun `the number face draws the title, the code and the numerals, the text face the rest`() {
        assertEquals(Face.NUMBER, PairingLook.face(ScreenLine.Title("Pair this phone")))
        assertEquals(Face.NUMBER, PairingLook.face(ScreenLine.Code("WDJB-MJHT")))
        assertEquals(Face.NUMBER, PairingLook.face(ScreenLine.Step(1, "Open")))
        assertEquals(Face.TEXT_BOLD, PairingLook.face(ScreenLine.Tag("Instructor mode")))
        for (plain in listOf(ScreenLine.Text("x"), ScreenLine.Note("x"), ScreenLine.Working("x"))) assertEquals(Face.TEXT, PairingLook.face(plain))
        assertEquals(Face.TEXT, PairingLook.STEP_WORDS)
        assertEquals(Face.TEXT_BOLD, PairingLook.CODE_LABEL)
        assertEquals(Face.TEXT_BOLD, PairingLook.KEY)
        assertEquals(Face.TEXT_BOLD, PairingLook.PLATE_HEAD)
        assertEquals(Face.TEXT, PairingLook.PLATE_BODY)
        assertEquals(0.12f, PairingLook.CODE_SPACING_EM)
    }

    @Test
    fun `only the code page's two keys share a row`() {
        val lead = listOf(ScreenLine.Tag("t"), ScreenLine.Code("WDJB-MJHT"))
        assertTrue(PairingLook.keysInARow(lead, 2))
        assertFalse(PairingLook.keysInARow(lead, 1))
        assertFalse(PairingLook.keysInARow(lead + ScreenLine.Plate("a", "b"), 2))
        assertFalse(PairingLook.keysInARow(lead, 0))
    }

    @Test
    fun `each face has its file, a TrueType font, the same as the iOS copy, with the licences beside them`() {
        for (face in Face.values()) {
            val file = File(fonts, face.file)
            assertTrue("${face.file} is missing", file.isFile)
            // 0x00010000: a TrueType outline font, the form Typeface reads.
            assertEquals(listOf(0, 1, 0, 0), file.readBytes().take(4).map { it.toInt() })
            assertTrue("${face.file} differs from the iOS copy", file.readBytes().contentEquals(File(ios, face.file).readBytes()))
        }
        for (licence in listOf("OFL-atkinson-hyperlegible.txt", "OFL-big-shoulders-display.txt")) {
            assertTrue(File(fonts, licence).readBytes().contentEquals(File(ios, licence).readBytes()))
        }
        assertEquals(setOf("big-shoulders-display-800.ttf", "atkinson-hyperlegible-400.ttf", "atkinson-hyperlegible-700.ttf"), Face.values().map { it.file }.toSet())
    }

    @Test
    fun `no pairing view takes the system face or monospace`() {
        for (name in listOf("ModeScreens.kt", "ScreenViews.kt", "PairingFaces.kt")) {
            val source = File("src/main/kotlin/org/classbeat/player/mode/$name").readText().lines().filterNot { it.trim().startsWith("*") || it.trim().startsWith("//") || it.trim().startsWith("/**") }.joinToString("\n")
            assertFalse("$name names MONOSPACE", source.contains("MONOSPACE"))
            // A view is given its face only through PairingFaces, never `setTypeface(typeface, ...)` on the system's.
            assertFalse("$name restyles the system face", Regex("""setTypeface\(\s*typeface""").containsMatchIn(source))
        }
    }
}
