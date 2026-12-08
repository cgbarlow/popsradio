package nz.chrisbarlow.popsradio

/**
 * The capture thread's side of an open Radio (RFC 0012, #658): every 20 ms Frame the microphone
 * reads goes through [hear], which keeps it in a ring of the last [RING] Frames with its index,
 * and, while [hearing], gives it to a [VoiceActivity]. What that hears comes back through [heard]
 * on the capture thread: [VoiceActivity.Heard.STARTED] with the index of the first Pre-roll Frame
 * (VoiceActivity's `preroll` Frames, the one that said it the last), and
 * [VoiceActivity.Heard.ENDED] with the index of the Frame that said it. Post them on to
 * [OpenMode], which belongs to the main thread.
 *
 * The ring is a little longer than the 300 ms Pre-roll, so the Frames read while the main thread
 * gets round to starting the Turn are still in it: [since] hands them over from an index.
 *
 * [hearing] and [reset] are set from the main thread (OpenMode's `hearing` and RESET_VAD); the
 * rest runs on the capture thread, except [since], which either may call.
 */
class OpenEar(private val heard: (VoiceActivity.Heard, Long) -> Unit) {
    private val vad = VoiceActivity()
    private val ring = Array(RING) { ShortArray(VoiceActivity.FRAME_SAMPLES) }

    /** Frames heard so far: the next Frame's index. */
    var count = 0L
        @Synchronized get
        private set

    /** True while the microphone goes into the voice detection: OpenMode's `hearing`. */
    @Volatile var hearing = false

    @Volatile private var resetAsked = false

    /** OpenMode's RESET_VAD: the voice detection starts afresh before the next Frame it hears. */
    fun reset() { resetAsked = true }

    /** One Frame from the microphone. Returns its index. */
    fun hear(pcm: ShortArray, offset: Int = 0): Long {
        val index = synchronized(this) {
            pcm.copyInto(ring[(count % RING).toInt()], 0, offset, offset + VoiceActivity.FRAME_SAMPLES)
            count++
        }
        if (!hearing) return index // read first: a reset asked for with it is seen below
        if (resetAsked) { resetAsked = false; vad.reset() }
        when (vad.frame(pcm, offset)) {
            VoiceActivity.Heard.STARTED -> heard(VoiceActivity.Heard.STARTED, index - vad.preroll + 1)
            VoiceActivity.Heard.ENDED -> heard(VoiceActivity.Heard.ENDED, index)
            VoiceActivity.Heard.NONE -> Unit
        }
        return index
    }

    /** Copies of the Frames from index [from] on that the ring still holds, oldest first. */
    @Synchronized fun since(from: Long): List<ShortArray> {
        val start = maxOf(from, count - RING, 0L)
        return (start until count).map { ring[(it % RING).toInt()].copyOf() }
    }

    companion object {
        /** 500 ms: the 300 ms Pre-roll and time for the main thread to start the Turn. */
        const val RING = 25
    }
}
