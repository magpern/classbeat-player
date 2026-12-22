package org.classbeat.player.classes

import org.classbeat.player.pairing.PairingRecord
import java.security.MessageDigest

/**
 * Whose classes a pairing reads: the backend and the account's email, as a key that names neither;
 * the desktop's `accountKey` (`main/sync/link.ts`), so both players tell accounts apart alike. Pure.
 * An account with no email has nothing that tells it from another such account, so its key is the
 * pairing's own: each pairing of it starts a cache of its own, and no two accounts ever share one. A
 * shown email never holds a control character, so the NUL keeps the two kinds apart. Never logged.
 */
fun accountKey(record: PairingRecord): String {
    val of = if (record.email == null) "${record.origin}\n\u0000${record.token}" else "${record.origin}\n${record.email}"
    val digest = MessageDigest.getInstance("SHA-256").digest(of.toByteArray(Charsets.UTF_8))
    return digest.joinToString("") { "%02x".format(it.toInt() and 0xff) }
}
