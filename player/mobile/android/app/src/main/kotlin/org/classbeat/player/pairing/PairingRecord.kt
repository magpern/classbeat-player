package org.classbeat.player.pairing

import org.classbeat.player.backend.CanonicalJson
import org.classbeat.player.backend.Json
import org.classbeat.player.policy.OriginPolicy

/**
 * What the Keystore-encrypted entry holds, as text before encryption: the device token, the
 * account's email (null for an account with none), its stable id and the backend that issued the
 * token. Pure. The token is used with that backend only. Its string form shows neither the token nor
 * the account.
 *
 * [email] is for display only. [accountId] is what everything stored for the account is bound to; null
 * while it is unknown (a phone paired before the backend sent it, or an older backend), when nothing
 * cached is served or stored. A token belongs to one account for its whole life.
 */
class PairingRecord(val origin: String, val token: String, val email: String?, val accountId: String?) {
    fun withAccount(id: String) = PairingRecord(origin, token, email, id)

    /**
     * Whether [other] is this same pairing: the same token, and the same account unless this one did not
     * know it yet.
     */
    fun continues(other: PairingRecord?): Boolean =
        other != null && other.token == token && (accountId == null || other.accountId == accountId)

    override fun toString(): String = "PairingRecord($origin)"

    override fun equals(other: Any?): Boolean =
        other is PairingRecord && other.origin == origin && other.token == token && other.email == email && other.accountId == accountId

    override fun hashCode(): Int = token.hashCode()

    fun text(): String = CanonicalJson.write(mapOf("v" to 1, "origin" to origin, "token" to token, "email" to email, "account_id" to accountId))

    companion object {
        const val MAX_TEXT = 16 * 1024

        fun parse(text: String, allowLoopbackHttp: Boolean): PairingRecord? {
            if (text.length > MAX_TEXT) return null
            val raw = Json.tryParse(text).getOrNull() as? Map<*, *> ?: return null
            val origin = raw["origin"] as? String ?: return null
            val token = raw["token"]
            if (raw["v"] != 1.0 || OriginPolicy.parseBackendOrigin(origin, allowLoopbackHttp) != origin) return null
            if (token !is String || !PairingProtocol.isDeviceToken(token) || !raw.containsKey("email")) return null
            val email = raw["email"]?.let { PairingProtocol.shownText(it, PairingProtocol.MAX_EMAIL) ?: return null }
            // A record of an earlier version has no account id, and a malformed one counts as none.
            val accountId = (raw["account_id"] as? String)?.takeIf(PairingProtocol::isAccountId)
            return PairingRecord(origin, token, email, accountId)
        }
    }
}

/**
 * Where the record is kept: encrypted under a key in the Android Keystore, never in the clear
 * (ADR 0011 §5). Every method is synchronous and never throws.
 */
interface SecretStore {
    /** True only when a Keystore key exists or can be made. No Keystore, no pairing. */
    fun available(): Boolean

    /** Keeps the text, encrypted; false when it could not be kept: what was kept before is then still there. */
    fun save(text: String): Boolean

    /** The text, or null when there is none or it cannot be decrypted. */
    fun load(): String?

    /**
     * True only when it is certain that no pairing is held: [delete] ended the last one, and that can be read.
     * An entry that cannot be read, and a store that cannot say, are not that.
     */
    fun unpaired(): Boolean

    /** Deletes the entry and its key. */
    fun delete()
}
