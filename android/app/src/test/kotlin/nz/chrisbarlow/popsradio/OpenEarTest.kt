package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The capture thread's side of an open Radio (#658): the ring of recent Frames and the voice detection. */
class OpenEarTest {
    private val heard = mutableListOf<Pair<VoiceActivity.Heard, Long>>()
    private val ear = OpenEar { h, index -> heard += h to index }

    private fun frame(level: Int) = ShortArray(VoiceActivity.FRAME_SAMPLES) { if (it % 2 == 0) level.toShort() else (-level).toShort() }
    private val quiet = frame(30)
    private val loud = frame(8000)

    @Test fun eachFrameGetsTheNextIndex() {
        assertEquals(0L, ear.hear(quiet))
        assertEquals(1L, ear.hear(quiet))
        assertEquals(2L, ear.count)
    }

    @Test fun hearsNothingUntilHearing() {
        repeat(100) { ear.hear(quiet) }
        repeat(30) { ear.hear(loud) }
        assertTrue(heard.isEmpty())
    }

    @Test fun startedGivesTheFirstPreRollFramesIndex() {
        ear.hearing = true
        repeat(100) { ear.hear(quiet) } // indices 0 to 99
        var said = -1L
        while (heard.isEmpty()) said = ear.hear(loud)
        val (h, first) = heard.single()
        assertEquals(VoiceActivity.Heard.STARTED, h)
        // The Frame that said it is the last of the Pre-roll: 15 Frames, 300 ms.
        assertEquals(said - VoiceActivity.RING_FRAMES + 1, first)
        val pre = ear.since(first)
        assertEquals(VoiceActivity.RING_FRAMES, pre.size)
        assertEquals(loud.toList(), pre.last().toList())
        assertEquals(quiet.toList(), pre.first().toList()) // from before the speech
    }

    @Test fun endedComesAfterTheQuiet() {
        ear.hearing = true
        repeat(100) { ear.hear(quiet) }
        repeat(20) { ear.hear(loud) }
        repeat(VoiceActivity.END_FRAMES) { ear.hear(quiet) }
        assertEquals(listOf(VoiceActivity.Heard.STARTED, VoiceActivity.Heard.ENDED), heard.map { it.first })
    }

    @Test fun sinceKeepsOnlyWhatTheRingHolds() {
        repeat(40) { ear.hear(frame(it + 1)) }
        val all = ear.since(0)
        assertEquals(OpenEar.RING, all.size)
        assertEquals(frame(40 - OpenEar.RING + 1).toList(), all.first().toList())
        assertTrue(ear.since(40).isEmpty())
    }

    @Test fun theRingKeepsACopy() {
        val f = frame(100)
        ear.hear(f)
        f[0] = 0 // the microphone reuses its buffer
        assertEquals(100.toShort(), ear.since(0).single()[0])
    }

    @Test fun resetStartsTheVoiceDetectionAfresh() {
        ear.hearing = true
        repeat(100) { ear.hear(quiet) }
        repeat(5) { ear.hear(loud) } // speech started, not yet a Turn
        ear.reset()
        repeat(5) { ear.hear(loud) } // the floor starts again from these: they are not loud above it
        assertTrue(heard.isEmpty())
    }
}
