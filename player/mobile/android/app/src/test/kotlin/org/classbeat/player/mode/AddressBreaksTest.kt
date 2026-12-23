package org.classbeat.player.mode

import org.junit.Assert.assertEquals
import org.junit.Test

/** Where a very long e-mail address is broken (issue #1274); the iPhone's OwnLimitTests have the same cases. */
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
    fun `a character of two halves stays whole, and a width too small for one still ends`() {
        assertEquals(listOf("a", "\uD83D\uDEB2", "b", "@", "c"), AddressBreaks.lines("a\uD83D\uDEB2b@c") { false })
    }
}
