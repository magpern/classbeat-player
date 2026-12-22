package org.classbeat.player.classes

import org.classbeat.player.fake.FakeBackend.Companion.ORIGIN
import org.classbeat.player.fake.Secrets
import org.classbeat.player.pairing.PairingRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class AccountKeyTest {
    private fun key(email: String?, token: Char = 'A', origin: String = ORIGIN) = accountKey(PairingRecord(origin, Secrets.token(token), email))

    @Test
    fun `the key is the one the desktop's accountKey gives`() {
        // Both values come from player/app/src/main/sync/link.ts with the same input.
        assertEquals("7b1b263d164724ec1c6f88cfb69d36e6129326c5f9e8b2466f1c80935db27991", key("coach@example.test"))
        assertEquals("d31c362e245f9bcc10a6b2abf5c86c71b8073b37280a20077f91cff3f07b79ff", key(null))
    }

    @Test
    fun `an email is one account whatever its token, no email is one account per pairing`() {
        assertEquals(key("coach@example.test", 'A'), key("coach@example.test", 'C'))
        assertNotEquals(key("coach@example.test"), key("other@example.test"))
        assertNotEquals(key("coach@example.test"), key("coach@example.test", origin = "https://other.test"))
        assertNotEquals(key(null, 'A'), key(null, 'C'))
    }
}
