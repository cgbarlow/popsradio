package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The R1's scroll-back list of the Channel's Transcripts (#116). */
class TranscriptListTest {
    private val list = TranscriptList().apply { channel("family") }

    private fun t(spurt: Int) = Transcript(1, spurt, "Words $spurt")

    @Test fun startsEmpty() = assertTrue(TranscriptList().items.isEmpty())

    @Test fun newestIsFirst() {
        list.add(t(1)); list.add(t(2)); list.add(t(3))
        assertEquals(listOf(3, 2, 1), list.items.map { it.spurt })
    }

    @Test fun keepsTheLastTwenty() {
        (1..25).forEach { list.add(t(it)) }
        assertEquals(20, list.items.size)
        assertEquals(25, list.items.first().spurt)
        assertEquals(6, list.items.last().spurt)
    }

    @Test fun aChannelChangeClearsIt() {
        list.add(t(1))
        assertTrue(list.channel("test"))
        assertTrue(list.items.isEmpty())
    }

    @Test fun theSameChannelAgainKeepsIt() {
        list.add(t(1))
        assertFalse(list.channel("family")) // a restart for a new name or microphone, on the same Channel
        assertEquals(listOf(1), list.items.map { it.spurt })
    }

    // #120: the Channel's recent Transcripts, sent on each join, oldest first.

    @Test fun theJoinListReplacesIt() {
        list.add(t(1)); list.add(t(2))
        list.replace(listOf(t(2), t(3))) // a rejoin after a drop: 2 again, and 3 missed while off
        assertEquals(listOf(3, 2), list.items.map { it.spurt })
    }

    @Test fun theJoinListKeepsTheNewestTwenty() {
        list.replace((1..25).map { t(it) })
        assertEquals(20, list.items.size)
        assertEquals(25, list.items.first().spurt)
    }

    // #606: Notes go in among the Transcripts by `at` (docs/protocol.md "Notes", "Order").

    private fun at(spurt: Int?, at: Long) = Transcript(1, spurt, "Words", at = at, note = spurt == null)

    @Test fun aNoteSentWhileATranscriptWasBeingMadeSortsAfterIt() {
        list.add(at(1, 100))
        list.add(at(null, 300)) // the Note arrives first
        list.add(at(2, 200)) // then the Transcript of the Turn that ended before it
        assertEquals(listOf(300L, 200L, 100L), list.items.map { it.at })
    }

    @Test fun theLiveListIsTheJoinList() {
        val joined = listOf(at(1, 100), at(2, 200), at(null, 300), at(3, 400))
        listOf(joined[0], joined[2], joined[1], joined[3]).forEach(list::add)
        assertEquals(TranscriptList().apply { replace(joined) }.items, list.items)
    }

    @Test fun oneOlderThanAFullListFallsOff() {
        list.replace((1..20).map { at(it, it * 100L) })
        list.add(at(null, 50))
        assertEquals(20, list.items.size)
        assertEquals(100L, list.items.last().at)
    }

    @Test fun oneWithoutATimeGoesOnTop() {
        list.add(at(1, 100))
        list.add(t(2))
        assertEquals(listOf(2, 1), list.items.map { it.spurt })
    }

    @Test fun anEmptyJoinListEmptiesIt() {
        list.add(t(1))
        list.replace(emptyList())
        assertTrue(list.items.isEmpty())
    }
}
