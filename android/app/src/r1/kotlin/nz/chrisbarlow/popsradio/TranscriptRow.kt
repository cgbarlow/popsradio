package nz.chrisbarlow.popsradio

/**
 * The words of one row of the R1's list, after its time: "Pop: Dinner's at six", or a Note's
 * "✎ Bob: On my way" (#608, docs/client-behaviour.md "Notes"). Plain Kotlin, so the JVM tests
 * can check which part is bold.
 */
object TranscriptRow {
    fun words(t: Transcript, names: Map<Int, String>): String = t.line(names)

    /** How many of [words]' characters are bold: the byline and its colon, "Pop:" or "✎ Bob:". */
    fun bold(t: Transcript, names: Map<Int, String>): Int = t.byline(names).length + 1
}
