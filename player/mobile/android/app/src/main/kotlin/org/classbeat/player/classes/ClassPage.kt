package org.classbeat.player.classes

import org.classbeat.player.classes.ClassAnswers.Change

/**
 * One page of the class sync being applied (split out of ClassSync in issue #1215): what goes, what is
 * fetched and what is asked for again, as iOS's ClassPage. It touches no file and makes no call. Pure.
 * [held] is what was held when the page came, less what it removed or fetched.
 */
class ClassPage(
    private val page: ClassAnswers.ListResult.Page,
    /** Where it was asked from: with that cursor stored it comes again. */
    val from: Long,
    private val held: MutableMap<String, String?>,
    /** Non-null during a resync: every class id the full walk has listed so far. */
    val seen: MutableSet<String>?,
) {
    /** Where it leads. */
    val cursor: Long get() = page.cursor
    val more: Boolean get() = page.more

    private val rest = page.changes.iterator()

    /** The ids to remove, and then the class to fetch; null when every change of the page is dealt with. */
    class Step(val removed: List<String>, val fetch: String?)

    /** Goes on through the changes in order, up to the next class that is to be fetched. */
    fun next(skipped: MutableSet<String>): Step {
        val removed = ArrayList<String>()
        while (rest.hasNext()) {
            val c: Change = rest.next()
            if (c.removed) {
                seen?.remove(c.id)
                removed += c.id
                skipped.remove(c.id)
                held.remove(c.id)
                continue
            }
            seen?.add(c.id)
            // Held and verified at this hash: any earlier rejection of this class is over.
            if (held[c.id] == c.hash) {
                skipped.remove(c.id)
                continue
            }
            held.remove(c.id)
            return Step(removed, c.id)
        }
        return Step(removed, null)
    }

    /** The classes whose file is damaged and that the page said nothing new of. */
    fun damaged(): List<String> = held.filter { (id, hash) -> hash == null && seen?.contains(id) != false }.keys.toList()
}
