package nz.chrisbarlow.popsradio

import nz.chrisbarlow.popsradio.VoiceActivity.Companion.END_FRAMES
import nz.chrisbarlow.popsradio.VoiceActivity.Companion.FLOOR_FRAMES
import nz.chrisbarlow.popsradio.VoiceActivity.Companion.FLOOR_MIN
import nz.chrisbarlow.popsradio.VoiceActivity.Companion.FRAME_SAMPLES
import nz.chrisbarlow.popsradio.VoiceActivity.Companion.ONSET_FRAMES
import nz.chrisbarlow.popsradio.VoiceActivity.Companion.RING_FRAMES
import nz.chrisbarlow.popsradio.VoiceActivity.Companion.SHORTEST_FRAMES
import nz.chrisbarlow.popsradio.VoiceActivity.Heard
import nz.chrisbarlow.popsradio.VoiceActivity.State
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** core/test_vad.c's tests, and the vectors in core/vectors/vad/ read from there, not copied. */
class VoiceActivityTest {
    private val frame = ShortArray(FRAME_SAMPLES)

    /** A Frame whose level is exactly a * a. */
    private fun steady(a: Int): ShortArray {
        for (i in 0 until FRAME_SAMPLES) frame[i] = (if (i % 2 == 1) -a else a).toShort()
        return frame
    }

    /** Hears n Frames of steady(a) and asserts that none says anything. */
    private fun VoiceActivity.hearNone(a: Int, n: Int) = repeat(n) { assertEquals(Heard.NONE, frame(steady(a))) }

    /** Hears n Frames of steady(a), whatever they say. */
    private fun VoiceActivity.hear(a: Int, n: Int) = repeat(n) { frame(steady(a)) }

    /** Hears quiet Frames, then loud ones until the Turn starts. Returns how many loud ones it took. */
    private fun VoiceActivity.start(quiet: Int): Int {
        hearNone(QUIET, quiet)
        for (n in 1 until 1000) {
            val e = frame(steady(LOUD))
            assertNotEquals(Heard.ENDED, e)
            if (e == Heard.STARTED) return n
        }
        fail("never started")
        return 0
    }

    // ---- the level and the floor

    @Test fun levelIsTheMeanSquare() {
        assertEquals(0L, VoiceActivity.level(steady(0)))
        assertEquals(10000L, VoiceActivity.level(steady(100)))
        assertEquals(1073741824L, VoiceActivity.level(steady(-32768)))
        assertEquals(1073676289L, VoiceActivity.level(steady(32767)))
        // Rounded down: one sample of 17 in a Frame of zeros is 289 / 320.
        frame.fill(0)
        frame[7] = 17
        assertEquals(0L, VoiceActivity.level(frame))
        frame[8] = -17
        assertEquals(1L, VoiceActivity.level(frame))
        // From an offset into a longer buffer.
        val two = ShortArray(2 * FRAME_SAMPLES) { if (it < FRAME_SAMPLES) 0 else 100 }
        assertEquals(10000L, VoiceActivity.level(two, FRAME_SAMPLES))
    }

    @Test fun loudIsMoreThan12DbOverTheFloor() {
        val v = VoiceActivity()
        v.hearNone(QUIET, 20)
        assertEquals(10000L, v.floor)
        // 12 dB is 15.849 times: 158404 is under 158490, 160000 is over.
        v.hearNone(ALMOST, 60)
        assertEquals(State.QUIET, v.state)
        v.hearNone(LOUD, 2)
        assertEquals(State.QUIET, v.state)
        v.hearNone(LOUD, 1)
        assertEquals(State.ONSET, v.state)
    }

    @Test fun theFloorNeverGoesBelowItsLeast() {
        val v = VoiceActivity()
        v.hearNone(0, 10)
        assertEquals(FLOOR_MIN, v.floor)
        // 64 * 64 = 4096 is 16x the least floor: loud. 63 * 63 is not.
        v.hearNone(63, 20)
        assertEquals(State.QUIET, v.state)
        v.hearNone(64, 3)
        assertEquals(State.ONSET, v.state)
    }

    @Test fun theFloorIsTheQuietestOfTheLast3s() {
        val v = VoiceActivity()
        // The floor counts this Frame: steady noise from the start is never loud.
        v.hearNone(LOUD, 20)
        assertEquals(160000L, v.floor)
        v.hear(QUIET, 1)
        v.hear(LOUD, FLOOR_FRAMES - 1)
        assertEquals(10000L, v.floor)
        v.hear(LOUD, 1) // the quiet Frame is now 3 s back, and gone
        assertEquals(160000L, v.floor)
    }

    // ---- starting

    @Test fun twoLoudFramesAreNotSpeech() {
        val v = VoiceActivity()
        v.hearNone(QUIET, 20)
        repeat(10) {
            v.hearNone(LOUD, ONSET_FRAMES - 1)
            v.hearNone(QUIET, 1)
        }
        assertEquals(State.QUIET, v.state)
    }

    @Test fun aTurnStartsAfter200msOfSpeech() {
        val v = VoiceActivity()
        assertEquals(SHORTEST_FRAMES, v.start(20))
        assertEquals(State.TURN, v.state)
        assertEquals(RING_FRAMES, v.preroll)
        // It started once.
        v.hearNone(LOUD, 30)
    }

    @Test fun speechShorterThan200msIsNotATurn() {
        val v = VoiceActivity()
        v.hearNone(QUIET, 20)
        v.hearNone(LOUD, SHORTEST_FRAMES - 1)
        assertEquals(State.ONSET, v.state)
        v.hearNone(QUIET, END_FRAMES - 1)
        assertEquals(State.ONSET, v.state)
        v.hearNone(QUIET, 1) // 800 ms after it: dropped, and nothing was sent
        assertEquals(State.QUIET, v.state)
        v.hearNone(QUIET, 100)
    }

    @Test fun speechWithShortGapsCountsItsLoudFrames() {
        val v = VoiceActivity()
        v.hearNone(QUIET, 20)
        v.hearNone(LOUD, 4)
        v.hearNone(QUIET, 5)
        v.hearNone(LOUD, 5)
        // The tenth loud Frame since speech started.
        assertEquals(Heard.STARTED, v.frame(steady(LOUD)))
        assertEquals(RING_FRAMES, v.preroll)
    }

    @Test fun thePrerollIsWhatWasHeardSinceTheLastTurn() {
        val v = VoiceActivity()
        // Just opened: only 2 Frames before the speech are in the ring.
        assertEquals(SHORTEST_FRAMES, v.start(2))
        assertEquals(2 + SHORTEST_FRAMES, v.preroll)
        // The Turn ends...
        v.hearNone(QUIET, END_FRAMES - 1)
        assertEquals(Heard.ENDED, v.frame(steady(QUIET)))
        // ...and speech comes again at once: the Frames before are in the last Turn.
        assertEquals(SHORTEST_FRAMES, v.start(0))
        assertEquals(SHORTEST_FRAMES, v.preroll)
    }

    @Test fun resetStartsAfresh() {
        val v = VoiceActivity()
        v.start(20)
        v.reset()
        assertEquals(State.QUIET, v.state)
        assertEquals(SHORTEST_FRAMES, v.start(1))
        assertEquals(1 + SHORTEST_FRAMES, v.preroll)
    }

    // ---- ending

    @Test fun aTurnEnds800msAfterTheLastSpeech() {
        val v = VoiceActivity()
        v.start(20)
        // Pauses up to 780 ms keep it going.
        repeat(3) {
            v.hearNone(QUIET, END_FRAMES - 1)
            v.hearNone(LOUD, 1)
        }
        v.hearNone(QUIET, END_FRAMES - 1)
        assertEquals(Heard.ENDED, v.frame(steady(QUIET)))
        assertEquals(State.QUIET, v.state)
        v.hearNone(QUIET, 100)
    }

    @Test fun aNewTurnNeedsItsOwnOnset() {
        val v = VoiceActivity()
        v.start(20)
        v.hearNone(QUIET, END_FRAMES - 1)
        assertEquals(Heard.ENDED, v.frame(steady(QUIET)))
        v.hearNone(LOUD, ONSET_FRAMES - 1)
        v.hearNone(QUIET, 1)
        assertEquals(State.QUIET, v.state)
    }

    @Test fun aSteadyNoiseEndsOnceTheFloorReachesIt() {
        val v = VoiceActivity()
        v.hearNone(QUIET, 20)
        // A television comes on: it is a Turn at first, as any sudden sound is...
        assertEquals(SHORTEST_FRAMES, v.start(0))
        // ...until the floor is the television, when the last quiet Frame, 19, is 3 s back: Frame
        // 19 + 150 = 169. The Turn started at Frame 29, its last loud Frame is 168, and it ends
        // 800 ms after that.
        v.hearNone(LOUD, 168 - 29)
        v.hearNone(LOUD, END_FRAMES - 1)
        assertEquals(Heard.ENDED, v.frame(steady(LOUD)))
        v.hearNone(LOUD, 300)
    }

    // ---- the vectors every Radio's voice activity passes

    /** The samples of a 16 kHz, 16-bit mono WAV. */
    private fun wavSamples(file: File): ShortArray {
        val w = ByteBuffer.wrap(file.readBytes()).order(ByteOrder.LITTLE_ENDIAN)
        fun tag(at: Int) = String(w.array(), at, 4, Charsets.US_ASCII)
        assertTrue(tag(0) == "RIFF" && tag(8) == "WAVE")
        var fmt = false
        var at = 12
        while (at + 8 <= w.limit()) {
            val size = w.getInt(at + 4)
            val body = at + 8
            assertTrue(body + size <= w.limit())
            when (tag(at)) {
                "fmt " -> {
                    assertEquals(1, w.getShort(body).toInt())       // PCM
                    assertEquals(1, w.getShort(body + 2).toInt())   // mono
                    assertEquals(16000, w.getInt(body + 4))         // 16 kHz
                    assertEquals(16, w.getShort(body + 14).toInt()) // 16-bit
                    fmt = true
                }
                "data" -> {
                    assertTrue(fmt)
                    return ShortArray(size / 2) { w.getShort(body + 2 * it) }
                }
            }
            at += 8 + size + (size and 1)
        }
        fail("no data")
        return ShortArray(0)
    }

    private fun vector(json: File): Int {
        val name = json.nameWithoutExtension
        val doc = JSONObject(json.readText())
        val turns = doc.getJSONArray("turns")
        val speech = doc.getJSONArray("speech")
        val pcm = wavSamples(File(json.parentFile, "$name.wav"))
        val frames = pcm.size / FRAME_SAMPLES
        assertEquals(name, doc.getInt("frames"), frames)

        val v = VoiceActivity()
        var turn = 0
        var started = -1
        for (f in 0 until frames) {
            when (v.frame(pcm, f * FRAME_SAMPLES)) {
                Heard.STARTED -> {
                    if (turn >= turns.length()) fail("$name: a Turn starts at Frame $f, and none should")
                    val t = turns.getJSONObject(turn)
                    assertEquals("$name: Turn $turn's start", t.getInt("start"), f)
                    assertEquals("$name: Turn $turn's Pre-roll", t.getInt("preroll"), v.preroll)
                    started = f
                }
                Heard.ENDED -> {
                    assertEquals("$name: Turn $turn's end", turns.getJSONObject(turn).getInt("end"), f)
                    // The Turn lines up with the speech the vector was made with: it starts inside
                    // a stretch of speech, and ends 800 ms after the end of one, give or take a
                    // Frame or two of a syllable fading out.
                    var inside = false
                    var after = false
                    val last = f - END_FRAMES // the last loud Frame
                    for (i in 0 until speech.length()) {
                        val a = speech.getJSONArray(i).getInt(0)
                        val b = speech.getJSONArray(i).getInt(1)
                        if (started in a until b) inside = true
                        if (last >= b - 3 && last < b) after = true
                    }
                    assertTrue("$name: Turn $turn lines up with the speech", inside && after)
                    turn++
                    started = -1
                }
                Heard.NONE -> {}
            }
        }
        assertEquals("$name: a Turn still on at the end", -1, started)
        assertEquals("$name: every Turn heard", turns.length(), turn)
        return turn
    }

    @Test fun theVectors() {
        val dir = File("../../core/vectors/vad")
        val vectors = dir.listFiles { f -> f.extension == "json" }.orEmpty().sortedBy { it.name }
        // At least core's six: silence, speech, speech-with-pauses, cough, television, television-under-speech.
        assertTrue("the vectors in ${dir.absolutePath}", vectors.size >= 6)
        // Some of them have Turns, so this is not passing by hearing nothing.
        assertTrue(vectors.sumOf { vector(it) } > 0)
    }

    private companion object {
        const val QUIET = 100  // level 10000, the floor below
        const val LOUD = 400   // level 160000: 16x, just over 12 dB above it
        const val ALMOST = 398 // level 158404: just under
    }
}
