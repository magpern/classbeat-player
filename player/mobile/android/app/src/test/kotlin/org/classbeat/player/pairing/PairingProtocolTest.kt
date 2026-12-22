package org.classbeat.player.pairing

import org.classbeat.player.backend.HttpAnswer
import org.classbeat.player.backend.Json
import org.classbeat.player.fake.Accounts
import org.classbeat.player.fake.FakeBackend
import org.classbeat.player.fake.FakeBackend.Companion.ORIGIN
import org.classbeat.player.fake.Secrets
import org.classbeat.player.pairing.PairingProtocol.Device
import org.classbeat.player.pairing.PairingProtocol.Poll
import org.classbeat.player.pairing.PairingProtocol.Start
import org.classbeat.player.policy.OriginPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class PairingProtocolTest {
    @Test
    fun `a start is read strictly and never polls faster than five seconds`() {
        val ok = PairingProtocol.parseStart(FakeBackend.started(), ORIGIN) as Start.Started
        assertEquals(5_000L, ok.intervalMs)
        assertFalse(ok.toString().contains(Secrets.deviceCode()))
        val fast = (FakeBackend.started().body as Map<*, *>) + ("interval" to 1.0)
        assertEquals(5_000L, (PairingProtocol.parseStart(FakeBackend.ok(fast), ORIGIN) as Start.Started).intervalMs)
        assertEquals(Start.TooMany, PairingProtocol.parseStart(FakeBackend.status(429), ORIGIN))
        assertEquals(Start.Unreachable, PairingProtocol.parseStart(HttpAnswer.Unreachable, ORIGIN))
        // The page must be on the backend's own origin.
        assertEquals(Start.Unexpected, PairingProtocol.parseStart(FakeBackend.started(origin = "https://evil.test"), ORIGIN))
        assertEquals(Start.Unexpected, PairingProtocol.parseStart(FakeBackend.started(code = "short"), ORIGIN))
    }

    @Test
    fun `a poll keeps only a well-formed device token`() {
        assertTrue(PairingProtocol.parsePoll(FakeBackend.token()) is Poll.Ok)
        assertEquals(Poll.Unexpected, PairingProtocol.parsePoll(FakeBackend.token(token = "cbp_x")))
        assertEquals(Poll.Retry(30_000), PairingProtocol.parsePoll(HttpAnswer.Http(503, null, 30)))
        assertEquals(Poll.Refused(PairingProtocol.PENDING), PairingProtocol.parsePoll(FakeBackend.error(400, "authorization_pending")))
        assertEquals(Poll.Unexpected, PairingProtocol.parsePoll(FakeBackend.error(400, "other")))
    }

    @Test
    fun `the 401 codes split into gone and expired`() {
        assertEquals(PairingProtocol.Refusal.GONE, PairingProtocol.tokenRefusal(FakeBackend.error(401, "token_revoked")))
        assertEquals(PairingProtocol.Refusal.GONE, PairingProtocol.tokenRefusal(FakeBackend.error(401, "token_unknown")))
        assertEquals(PairingProtocol.Refusal.EXPIRED, PairingProtocol.tokenRefusal(FakeBackend.error(401, "token_expired")))
        assertNull(PairingProtocol.tokenRefusal(FakeBackend.error(401, "other")))
        assertNull(PairingProtocol.tokenRefusal(FakeBackend.error(403, "token_revoked")))
        assertEquals(Device.Ok("Pixel", Accounts.A), PairingProtocol.parseDevice(FakeBackend.device()))
        assertEquals(Device.Unknown, PairingProtocol.parseDevice(FakeBackend.status(500)))
    }

    @Test
    fun `a record round-trips, hides its token and refuses another shape`() {
        val r = PairingRecord(ORIGIN, Secrets.token(), "coach@example.test", Accounts.A)
        assertEquals(r, PairingRecord.parse(r.text(), false))
        assertFalse(r.toString().contains(Secrets.token()))
        assertNull(PairingRecord.parse(PairingRecord("http://example.test", Secrets.token(), null, Accounts.A).text(), true))
        assertNull(PairingRecord.parse(PairingRecord(ORIGIN, "cbp_short", null, Accounts.A).text(), false))
    }

    @Test
    fun `the build origin is HTTPS, or loopback HTTP in a debug build`() {
        assertEquals(ORIGIN, OriginPolicy.parseBackendOrigin("$ORIGIN/", false))
        assertNull(OriginPolicy.parseBackendOrigin("http://127.0.0.1:8000", false))
        assertEquals("http://127.0.0.1:8000", OriginPolicy.parseBackendOrigin("http://127.0.0.1:8000", true))
        assertNull(OriginPolicy.parseBackendOrigin("http://example.test", true))
        assertNull(OriginPolicy.parseBackendOrigin("https://example.test/path", false))
        assertNull(OriginPolicy.parseBackendOrigin("", false))
        assertNull(OriginPolicy.pairingPageOn(ORIGIN, "$ORIGIN/pair?code=X"))
        assertNull(OriginPolicy.pairingPageOn(ORIGIN, "$ORIGIN/../x"))
        assertNull(OriginPolicy.pairingPageOn(ORIGIN, "$ORIGIN.evil.test/pair"))
    }

    /** The contract's own examples (schema/pairing-api/v1), read by the names of their files. */
    private fun examples(kind: String) = File("../../../../schema/pairing-api/v1/examples/$kind").listFiles()!!
        .associate { it.name to FakeBackend.ok(Json.tryParse(it.readText()).getOrThrow()) }

    @Test
    fun `every valid example names its account`() {
        val tokens = examples("token/valid").values.map { PairingProtocol.parsePoll(it) as Poll.Ok }
        val devices = examples("device/valid").values.map { PairingProtocol.parseDevice(it) as Device.Ok }
        assertTrue(tokens.isNotEmpty() && devices.isNotEmpty())
        for (id in tokens.map { it.accountId } + devices.map { it.accountId }) assertTrue(PairingProtocol.isAccountId(id))
    }

    @Test
    fun `a missing or malformed account id is an unknown account and spoils nothing else of the answer`() {
        val tokens = examples("token/invalid").filterKeys { it.startsWith("account-id-") }
        val devices = examples("device/invalid").filterKeys { it.startsWith("account-id-") }
        assertTrue(tokens.size >= 8 && devices.size >= 9)
        for ((name, answer) in tokens) {
            val ok = PairingProtocol.parsePoll(answer) as Poll.Ok
            assertNull(name, ok.accountId)
            assertTrue(name, PairingProtocol.isDeviceToken(ok.token))
            assertEquals(name, "rider@example.com", ok.email)
        }
        for ((name, answer) in devices) assertNull(name, (PairingProtocol.parseDevice(answer) as Device.Ok).accountId)
    }

    @Test
    fun `a record keeps the id, and one without it, or with a malformed one, is still a pairing`() {
        val r = PairingRecord(ORIGIN, Secrets.token(), null, null)
        assertEquals(r, PairingRecord.parse(r.text(), false))
        val known = r.withAccount(Accounts.A)
        assertEquals(Accounts.A, PairingRecord.parse(known.text(), false)!!.accountId)
        assertNotEquals(r, known)
        assertEquals(r, PairingRecord.parse(known.text().replace(Accounts.A, "coach@example.test"), false))
        assertEquals(r, PairingRecord.parse(r.text().replace("\"account_id\":null,", ""), false))
        assertFalse(r.text().replace("\"account_id\":null,", "").contains("account_id"))
        // Neither a record nor an answer says the id in its words.
        assertFalse(known.toString().contains(Accounts.A))
        assertFalse(PairingProtocol.parsePoll(FakeBackend.token()).toString().contains(Accounts.A))
        assertFalse(PairingProtocol.parseDevice(FakeBackend.device()).toString().contains(Accounts.A))
    }
}
