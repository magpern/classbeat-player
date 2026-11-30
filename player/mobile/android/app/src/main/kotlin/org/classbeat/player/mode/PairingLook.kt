package org.classbeat.player.mode

/** The three bundled faces (assets/fonts, issue #1014): the number face and the text face in two weights. */
enum class Face(val file: String) {
    /** Big Shoulders Display 800: the code, the titles and the step numerals (system.md: every number). */
    NUMBER("big-shoulders-display-800.ttf"),

    /** Atkinson Hyperlegible 400: status lines, step words, notes, plate bodies. */
    TEXT("atkinson-hyperlegible-400.ttf"),

    /** Atkinson Hyperlegible 700: the mode tag, the "Code" label, plate heads and key words. */
    TEXT_BOLD("atkinson-hyperlegible-700.ttf"),
}

/**
 * What docs/design/app-pairing.md and its mock-ups fix about how the pairing screens look, apart
 * from the views that draw it (ScreenViews.kt). Pure: no Android import, so a JVM test reads it.
 */
object PairingLook {
    /** The code's letter spacing in em (`.pcode .v`), and its size over the value tier. */
    const val CODE_SPACING_EM = 0.12f
    const val CODE_SCALE = 1.25f

    /** The code panel's border, in dp, as `.pcode` draws it in `stage-line`. */
    const val PANEL_BORDER_DP = 2f

    /** A key is at least this high and this far from its neighbour (app.md A6), and says at most two lines. */
    const val KEY_MIN_DP = 64f
    const val KEY_GAP_DP = 12f
    const val KEY_MAX_LINES = 2

    /**
     * The value tier is a cap height as a share of the window (app.md A1). iOS turns it into a font
     * size through the number face's cap-height ratio (1600 over 2000) and a 5.1 % margin, so rounding
     * stays over the floor; the code does the same here, so it fills the panel as it does on iOS.
     */
    const val NUMBER_CAP = 0.8f
    const val CAP_MARGIN = 1.051f

    /** The code's font size in px for the value tier [valuePx]. */
    fun codePx(valuePx: Float): Float = valuePx * CAP_MARGIN / NUMBER_CAP * CODE_SCALE

    /** The step numeral's column and its gap to the words, in em of the step text (`.steps li`). */
    const val NUMERAL_EM = 1.6f
    const val NUMERAL_GAP_EM = 0.6f

    /** The most dead space between two blocks of a portrait page, in dp (issue #1014, 4). */
    const val MAX_GAP_DP = 24f

    /** The face of a line's main text; a step's is its numeral's, its words use [STEP_WORDS]. */
    fun face(line: ScreenLine): Face = when (line) {
        is ScreenLine.Title, is ScreenLine.Code, is ScreenLine.Step -> Face.NUMBER
        is ScreenLine.Tag -> Face.TEXT_BOLD
        is ScreenLine.Plate -> PLATE_HEAD
        is ScreenLine.Text, is ScreenLine.Note, is ScreenLine.Working -> Face.TEXT
    }

    val CODE_LABEL = Face.TEXT_BOLD
    val STEP_WORDS = Face.TEXT
    val PLATE_HEAD = Face.TEXT_BOLD
    val PLATE_BODY = Face.TEXT
    val KEY = Face.TEXT_BOLD

    /**
     * Whether the screen's two keys share one row, "Cancel" at the left and the main key at the right.
     * A plate's keys stay stacked, in the order built; a single key is full width.
     */
    fun keysInARow(lead: List<ScreenLine>, keyCount: Int): Boolean = keyCount == 2 && lead.none { it is ScreenLine.Plate }
}
