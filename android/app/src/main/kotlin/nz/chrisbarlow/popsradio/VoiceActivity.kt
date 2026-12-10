package nz.chrisbarlow.popsradio

/**
 * Voice activity for an open Radio (RFC 0012; docs/client-behaviour.md, "Open mode"): core/vad.c
 * in Kotlin, the same rules and values and the same whole-number arithmetic, so it finds the same
 * Turns in the same Frames. core/vectors/vad/ checks it (VoiceActivityTest). One 20 ms Frame of
 * 16 kHz PCM in, a decision out. Plain Kotlin, no Android types, so both flavours use it.
 *
 * A Frame's level is its mean square, in whole numbers: the sum of its 320 samples squared,
 * divided by 320 and rounded down. The noise floor is the lowest level of the last 3 s of Frames,
 * this one included, but never below [FLOOR_MIN]. A Frame is loud when its level is more than
 * the floor plus 12 dB: `level * 1000 > floor * ABOVE_FLOOR_X1000`.
 *
 * Speech starts after 3 loud Frames in a row (60 ms). It is a Turn once 10 Frames of it (200 ms)
 * have been loud, so a cough is never sent: that Frame says [Heard.STARTED]. Speech that goes
 * quiet for 800 ms (40 Frames) before then is dropped. A Turn ends on the 40th quiet Frame after
 * its last loud one, which says [Heard.ENDED].
 *
 * Not thread-safe: hear every Frame on the one thread that reads the microphone.
 */
class VoiceActivity {
    enum class Heard { NONE, STARTED, ENDED }

    enum class State { QUIET, ONSET, TURN }

    private val levels = LongArray(FLOOR_FRAMES) // the last 3 s of levels, a ring
    private var next = 0
    private var count = 0
    private var run = 0    // loud Frames in a row, while quiet
    private var speech = 0 // loud Frames since speech started, before it is a Turn
    private var quiet = 0  // Frames since the last loud one, once speech has started
    private var unsent = 0 // Frames since the last Turn ended (or since reset), up to the ring's

    var state = State.QUIET; private set

    /** The last Frame's level and floor, for a person tuning it. */
    var level = 0L; private set
    var floor = 0L; private set

    /**
     * After [Heard.STARTED]: how many Frames to send first from the Pre-roll ring, the Frame that
     * said it the last of them. Up to [RING_FRAMES], and never a Frame an earlier Turn sent. From
     * then on every Frame goes in the Turn, up to and including the one that says [Heard.ENDED].
     */
    var preroll = 0; private set

    /** Starts again with no floor heard and no speech: OpenMode's RESET_VAD. */
    fun reset() {
        next = 0; count = 0
        state = State.QUIET
        run = 0; speech = 0; quiet = 0; unsent = 0
        level = 0; floor = 0; preroll = 0
    }

    /** Hears one Frame: the [FRAME_SAMPLES] samples of [pcm] from [offset]. */
    fun frame(pcm: ShortArray, offset: Int = 0): Heard {
        level = level(pcm, offset)
        floor = floorWith(level)
        val loud = level * 1000 > floor * ABOVE_FLOOR_X1000
        if (unsent < RING_FRAMES) unsent++

        when (state) {
            State.QUIET -> {
                run = if (loud) run + 1 else 0
                if (run < ONSET_FRAMES) return Heard.NONE
                state = State.ONSET
                speech = run
                quiet = 0
            }
            State.ONSET -> {
                if (loud) {
                    speech++
                    quiet = 0
                } else if (++quiet == END_FRAMES) {
                    state = State.QUIET // too short to be a Turn: nothing was sent
                    run = 0
                    return Heard.NONE
                }
            }
            State.TURN -> {
                if (loud) {
                    quiet = 0
                } else if (++quiet == END_FRAMES) {
                    state = State.QUIET
                    run = 0
                    unsent = 0 // every Frame so far went in this Turn
                    return Heard.ENDED
                }
                return Heard.NONE
            }
        }

        if (speech < SHORTEST_FRAMES) return Heard.NONE
        state = State.TURN
        quiet = 0
        preroll = unsent
        return Heard.STARTED
    }

    /** Keeps [level] as the newest of the last 3 s and returns the quietest of them, at least [FLOOR_MIN]. */
    private fun floorWith(level: Long): Long {
        levels[next] = level
        next = (next + 1) % FLOOR_FRAMES
        if (count < FLOOR_FRAMES) count++
        var least = level
        for (i in 0 until count) if (levels[i] < least) least = levels[i]
        return maxOf(least, FLOOR_MIN)
    }

    companion object {
        const val FRAME_MS = 20
        const val FRAME_SAMPLES = 320 // 20 ms at 16 kHz
        const val RING_MS = 300        // the Pre-roll ring: what a Turn may send from before it started
        const val ONSET_MS = 60        // speech starts after this long loud
        const val END_MS = 800         // a Turn ends this long after the last speech
        const val SHORTEST_MS = 200    // less speech than this is not a Turn
        const val FLOOR_MS = 3000      // "the last few seconds" the noise floor follows

        /** 10^(12/10) * 1000, rounded: 12 dB as a ratio of mean squares, in thousandths. */
        const val ABOVE_FLOOR_X1000 = 15849L

        /** The lowest the floor goes: about -62 dBFS (16 in amplitude). */
        const val FLOOR_MIN = 256L

        const val RING_FRAMES = RING_MS / FRAME_MS         // 15
        const val ONSET_FRAMES = ONSET_MS / FRAME_MS       // 3
        const val END_FRAMES = END_MS / FRAME_MS           // 40
        const val SHORTEST_FRAMES = SHORTEST_MS / FRAME_MS // 10
        const val FLOOR_FRAMES = FLOOR_MS / FRAME_MS       // 150

        /** One Frame's level: the mean square of its [FRAME_SAMPLES] samples, rounded down. */
        fun level(pcm: ShortArray, offset: Int = 0): Long {
            var sum = 0L
            for (i in offset until offset + FRAME_SAMPLES) {
                val s = pcm[i].toLong()
                sum += s * s
            }
            return sum / FRAME_SAMPLES
        }
    }
}
