package org.classbeat.player.classes

/**
 * The phone's copy of one account's classes, in native storage the web view cannot reach. It belongs
 * to one account id ([org.classbeat.player.pairing.PairingRecord.accountId]) at a time: [bind] says
 * whose, and every write names the account it is for and is refused when the cache is another's. Each
 * write is whole or not made, and throws if it could not be; the ones before a [commit] are on the disk
 * before it is. Whoever uses it does so in a [ClassWork], never on the main thread (issue #1215).
 */
interface ClassCache {
    /** A write named an account the cache is not bound to. Nothing was written. Carries no id. */
    class NotThisAccount : IllegalStateException("not this account's cache")

    /** What one class file was when it was read just now. */
    sealed class Saved {
        /** The class as it was stored: the content hash of its document, and its row in the list; null when it has none. */
        class Whole(val hash: String, val row: ClassRows.Row?) : Saved()

        /** It was read, and it is not that any more. */
        object Damaged : Saved()

        /** It could not be read, so nothing is known about it, stored for it or deleted (issue #1179). */
        object Unread : Saved()
    }

    /** A stored class: canonical JSON text, and the document it was read as to see that it is. */
    class Document(val text: String, val document: Any?)

    /**
     * Makes the cache [account]'s. Called with the current pairing's account id before anything is
     * read, served or synced. A cache of another account, or of none on record, is wiped first
     * (issue #1132); true when it was. Throws when that could not be done: nothing may be read then.
     */
    fun bind(account: String): Boolean

    /** The last place synced to; 0 for none. */
    fun cursor(): Long

    /**
     * Reads every class file once and gives [visit] its id and what it is. A whole one's row is of the bytes
     * that are there now (issue #1215). Every one is given, so that the list can account for each. Throws when the files are there and cannot be listed, and what [visit]
     * throws, which ends the read at that file.
     */
    fun eachSaved(visit: (String, Saved) -> Unit)

    /**
     * Every class held, by id, with the content hash of its stored document; null for one whose file is
     * damaged. That file stays, never served, until the class is fetched again ([put]) or removed: it is
     * the trace that a class is missing here (issue #1184). One whose file cannot be read is left out. [going]
     * is asked at each file, and what it throws ends the read there.
     */
    fun held(going: () -> Unit = {}): Map<String, String?>

    /**
     * The id of every class there is a file of, whether it can be read or not. No file is read. Throws when
     * they are there and cannot be listed.
     */
    fun ids(): Set<String>

    /** The stored class, read and parsed once, only when it is still what was stored; else null. */
    fun whole(id: String): Document?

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
     * something is left: then the cache is nobody's, and the next [bind], of any account, wipes it. Only this
     * object remembers that, so only until the app restarts or its activity is made anew. After that, classes
     * whose state file is gone are still nobody's, and a state file that could not go names its account again.
     */
    fun clear()
}
