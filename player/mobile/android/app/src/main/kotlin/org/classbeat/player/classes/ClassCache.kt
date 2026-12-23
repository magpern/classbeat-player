package org.classbeat.player.classes

/**
 * The phone's copy of one account's classes, in native storage the web view cannot reach. It belongs
 * to one account id ([org.classbeat.player.pairing.PairingRecord.accountId]) at a time: [bind] says
 * whose, and every write names the account it is for and is refused when the cache is another's. Each
 * write is durable before it returns and throws if it could not be made.
 */
interface ClassCache {
    /** A write named an account the cache is not bound to. Nothing was written. Carries no id. */
    class NotThisAccount : IllegalStateException("not this account's cache")

    /**
     * Makes the cache [account]'s. Called with the current pairing's account id before anything is
     * read, served or synced. A cache of another account, or of none on record, is wiped first
     * (issue #1132); true when it was. Throws when that could not be done: nothing may be read then.
     */
    fun bind(account: String): Boolean

    /** The last place synced to; 0 for none. */
    fun cursor(): Long

    /**
     * Every class held, by id, with the content hash of its stored document; null for one whose file is
     * damaged. That file stays, never served, until the class is fetched again ([put]) or removed: it is
     * the trace that a class is missing here (issue #1184).
     */
    fun held(): Map<String, String?>

    /** The stored document, as canonical JSON text, only when it is still that; else null. */
    fun document(id: String): String?

    fun put(account: String, id: String, hash: String, text: String)

    fun remove(account: String, id: String)

    /**
     * The ids whose newer version was rejected as unusable and not yet replaced or removed. Only ids:
     * nothing of the rejected document is kept (docs/design/class-list.md, "What each client keeps").
     */
    fun skipped(): Set<String>

    /** Stores the cursor and the skipped ids in one write, so a restart never has one without the other. */
    fun commit(account: String, cursor: Long, skipped: Set<String>)

    /**
     * Deletes every class, the cursor, the skipped ids and the account they were bound to. Throws when
     * something is left: then the cache is nobody's, and the next [bind], of any account, wipes it.
     */
    fun clear()
}
