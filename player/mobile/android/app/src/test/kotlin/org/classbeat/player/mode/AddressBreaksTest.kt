package org.classbeat.player.mode

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Where a very long e-mail address is broken (issue #1274). The iPhone's OwnLimitTests have the same cases but the one
 * with a mark and a joined emoji: a Swift string is a list of such characters already.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class AddressBreaksTest {
    private fun lines(address: String, most: Int) = AddressBreaks.lines(address) { it.length <= most }

    @Test
    fun `an address breaks before the at sign`() {
        assertEquals(listOf("anna", "@example.test"), lines("anna@example.test", 13))
    }

    @Test
    fun `a part that does not fit breaks before a dot or after a hyphen or underscore`() {
        assertEquals(listOf("a.very", ".long", ".name", "@x.test"), lines("a.very.long.name@x.test", 8))
        assertEquals(listOf("anna-", "lena_", "berg", "@x.test"), lines("anna-lena_berg@x.test", 7))
    }

    @Test
    fun `without such a place a part breaks after the last character that fits`() {
        assertEquals(listOf("abcd", "efgh", "ij", "@x", ".tes", "t"), lines("abcdefghij@x.test", 4))
    }

    @Test
    fun `with more than one at sign it breaks before the last`() {
        assertEquals(listOf("one@two", "@x.test"), lines("one@two@x.test", 9))
        assertEquals(listOf("a@", "@x"), lines("a@@x", 3))
    }

    @Test
    fun `a character of two halves stays whole where the width ends between them`() {
        assertEquals(listOf("ab", "\uD83D\uDEB2c", "d", "@x"), lines("ab\uD83D\uDEB2cd@x", 3))
    }

    @Test
    fun `a letter keeps its mark and a joined emoji stays one`() {
        // "e" and a combining acute accent.
        assertEquals(listOf("ab", "e\u0301c", "@x"), lines("abe\u0301c@x", 3))
        // A woman, a joiner and a bicycle: one character of five halves.
        val joined = "\uD83D\uDC69\u200D\uD83D\uDEB2"
        assertEquals(listOf("ab", joined, "cd", "@x"), lines("ab${joined}cd@x", 3))
    }

    @Test
    fun `a width too small for one character still ends`() {
        assertEquals(listOf("a", "\uD83D\uDEB2", "b", "@", "c"), AddressBreaks.lines("a\uD83D\uDEB2b@c") { false })
    }
}
