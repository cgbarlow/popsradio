package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Test

/** A row of the R1's list (#608): a Note reads "✎ Bob: On my way", with "✎ Bob:" bold, not "✎ Bo". */
class TranscriptRowTest {
    private val known = mapOf(3 to "Bob", 4 to "Pop")

    private fun bold(t: Transcript) = TranscriptRow.words(t, known).substring(0, TranscriptRow.bold(t, known))

    @Test fun aNoteIsItsPencilNameAndWords() {
        val n = Transcript(3, null, "On my way", "Bob", 1_764_792_000_000, note = true)
        assertEquals("✎ Bob: On my way", TranscriptRow.words(n, known))
        assertEquals("✎ Bob:", bold(n))
    }

    @Test fun aTranscriptIsItsNameAndWords() {
        val t = Transcript(4, 7, "Dinner's at six", "Pop", 1_764_792_000_000)
        assertEquals("Pop: Dinner's at six", TranscriptRow.words(t, known))
        assertEquals("Pop:", bold(t))
    }

    @Test fun aNoteWithNoNameTakesTheKnownOne() {
        val n = Transcript(3, null, "On my way", note = true)
        assertEquals("✎ Bob:", bold(n))
    }
}
