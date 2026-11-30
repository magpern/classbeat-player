package org.classbeat.player.mode

import android.content.res.AssetManager
import android.graphics.Typeface

/**
 * The bundled faces of the native screens (issue #1014, docs/design/app-pairing.md): TrueType copies
 * of the fonts the web pages use, in assets/fonts with their OFL licences, because [Typeface] cannot
 * read the pages' .woff2. The system face is only a fallback for a build that lost a font file; the
 * tests fail then (PairingFontsTest, PairingLayoutTest).
 */
internal class PairingFaces(private val assets: AssetManager) {
    private val loaded = HashMap<Face, Typeface>()

    fun of(face: Face): Typeface = loaded.getOrPut(face) {
        try {
            Typeface.createFromAsset(assets, "fonts/${face.file}")
        } catch (e: RuntimeException) {
            if (face == Face.TEXT) Typeface.DEFAULT else Typeface.DEFAULT_BOLD
        }
    }
}
