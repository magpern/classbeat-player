package org.classbeat.player.mode

/**
 * Where an e-mail address too long for one line is broken (docs/design/app.md, issue #1274): before the "@", and inside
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
     * "-" or "_", and where there is none, after the last character that fits.
     */
    private fun part(whole: String, fits: (String) -> Boolean): List<String> {
        val lines = mutableListOf<String>()
        var rest = whole
        while (rest.length > 1 && !fits(rest)) {
            var longest = if (rest[0].isHighSurrogate()) 2 else 1
            var natural = 0
            for (end in 1 until rest.length) {
                // Never between the two halves of one character.
                if (rest[end].isLowSurrogate()) continue
                if (!fits(rest.substring(0, end))) break
                longest = end
                if (rest[end] == '.' || rest[end - 1] == '-' || rest[end - 1] == '_') natural = end
            }
            val cut = if (natural > 0) natural else longest
            lines += rest.substring(0, cut)
            rest = rest.substring(cut)
        }
        if (rest.isNotEmpty()) lines += rest
        return lines
    }
}
