package org.classbeat.player.mode

import android.icu.text.BreakIterator

/**
 * Where an e-mail address too long for one line is broken (docs/design/app.md, issue #1274): before the (last) "@", and inside
 * a part only if that part alone does not fit. The iPhone has the same rule (PairingFit.swift).
 */
internal object AddressBreaks {
    /** The lines of [address]; [fits] says whether a text takes one line. */
    fun lines(address: String, fits: (String) -> Boolean): List<String> {
        val at = address.lastIndexOf('@')
        if (at <= 0) return part(address, fits)
        return part(address.substring(0, at), fits) + part(address.substring(at), fits)
    }

    /**
     * [whole] on as few lines as it needs. Each is broken at the last place that still fits before a "." or after a
     * "-" or "_", and where there is none, after the last character that fits. A character is what a reader sees as
     * one, as on the iPhone: a letter keeps its marks, and a joined emoji stays one.
     */
    private fun part(whole: String, fits: (String) -> Boolean): List<String> {
        val characters = BreakIterator.getCharacterInstance().apply { setText(whole) }
        val ends = generateSequence { characters.next().takeIf { it != BreakIterator.DONE } }.toList()
        val lines = mutableListOf<String>()
        var from = 0
        while (!fits(whole.substring(from))) {
            val inside = ends.filter { it > from && it < whole.length }
            if (inside.isEmpty()) break
            val fitting = inside.takeWhile { fits(whole.substring(from, it)) }
            val cut = fitting.lastOrNull { whole[it] == '.' || whole[it - 1] == '-' || whole[it - 1] == '_' }
                ?: fitting.lastOrNull() ?: inside.first()
            lines += whole.substring(from, cut)
            from = cut
        }
        if (from < whole.length) lines += whole.substring(from)
        return lines
    }
}
