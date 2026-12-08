package nz.chrisbarlow.popsradio

/**
 * The Talker's side of a Turn, protocol v0.1 ("Turn-taking" and "Pre-roll"), with no
 * socket and no Android in it, so the JVM tests can drive it.
 *
 * - Button down: the source starts and `floor` goes out.
 * - `granted`: what the source captured goes out from `seq` 0, then live on each tick.
 * - `denied`: the captured audio is thrown away.
 * - Button up before `granted`: wait for the answer; on `granted`, send what was
 *   captured, then `end`.
 *
 * Waiting in the Line (#694, RFC 0013, docs/protocol.md "The Line"), as core/ptt.c's IN_LINE:
 *
 * - [waitInLine]: a press on a Line up Channel while another holds the Floor. `floor` goes
 *   with `line:true`, and nothing is captured.
 * - [line]: the Line changed. The first time this Radio's id is in it, [Lined.JOINED] (the
 *   in-line tone). A press that went as a plain ask (the Floor looked free) but was put in the
 *   Line stops capturing and drops its Pre-roll; let go already, it sends `end`. Out of the
 *   Line once in, with no `granted` or `denied`, [Lined.LEFT]: WAIT, with no sound.
 * - [up] while in the Line leaves it, quietly: `end`.
 * - [granted] from the Line: the source starts afresh (its Pre-roll is empty) and it sends.
 * - [denied] (a full Line, or the Channel became Break in): it is out, as any `denied`.
 */
class TurnSender(private val source: FrameSource, private val out: Out) {

    interface Out {
        /** `floor`; with [line], `{"t":"floor","line":true}`, from a Radio that can wait in the Line. */
        fun floor(line: Boolean = false)
        fun end()
        /** One Frame for the wire, and the PCM it was made from (the recording POSTed for transcribing). */
        fun frame(bytes: ByteArray, pcm: ByteArray)
    }

    /**
     * [IN_LINE]: held, waiting in the Line for the Floor, capturing nothing (#694). It is sent
     * as `floor` with `line:true`, and shows LISTENING with its place.
     */
    enum class State { IDLE, ASKING_HELD, ASKING_RELEASED, SENDING, IN_LINE }

    /** What a change to the Line means for the press: [line]'s answer. */
    enum class Lined {
        /** This Radio's id came in the Line: the in-line tone, one soft tick, the first time only. */
        JOINED,
        /** Out of the Line with no `granted` or `denied`: WAIT, with no sound, until let go. */
        LEFT,
    }

    var state = State.IDLE
        private set

    /** Our sender id, from `joined`. */
    var you = 0

    /** The last spurt sent: the next `floor` is one more. */
    var spurt = -1

    private var seq = 0

    /**
     * Pressed again while the last press still waits for its answer. It asks for the
     * Floor once that Turn is settled: its audio and `end` sent, or `denied`. Until
     * then the source is still holding the last press's audio, so it can't start yet.
     */
    private var queued = false
    /** The queued press's [down] went with `line:true`. */
    private var queuedLine = false

    /** In the Line, this Radio's id has come in a `line`. */
    private var lined = false

    /** In the Line and next: `granted` follows the Turn's `end`, so its roger beep is skipped. */
    var next = false
        private set

    /** Button down: capture from now (the Pre-roll) and ask; with [line], `floor` with `line:true`. */
    fun down(line: Boolean = false) {
        if (state == State.ASKING_RELEASED) { queued = true; queuedLine = line; return }
        if (state != State.IDLE) return
        newTurn()
        source.start()
        state = State.ASKING_HELD
        out.floor(line)
    }

    /**
     * Button down on a Line up Channel while another Member holds the Floor (#694): `floor` with
     * `line:true`, and no capture. Only from IDLE; otherwise as [down] would be.
     */
    fun waitInLine() {
        if (state != State.IDLE) return down(line = true)
        newTurn()
        state = State.IN_LINE
        lined = false; next = false
        out.floor(true)
    }

    private fun newTurn() {
        spurt = (spurt + 1) and 0xffff
        seq = 0
    }

    fun up() {
        if (queued) { queued = false; return } // the queued press came up before it could ask
        when (state) {
            State.ASKING_HELD -> { source.stop(); state = State.ASKING_RELEASED }
            State.SENDING -> { source.stop(); flush(); out.end(); state = State.IDLE }
            State.IN_LINE -> { unline(); state = State.IDLE; out.end() } // leaves the Line, quietly
            else -> Unit
        }
    }

    /** `granted` arrived. True if the Turn is live, false if the button already came up. */
    fun granted(): Boolean = when (state) {
        State.ASKING_HELD -> { state = State.SENDING; flush(); true }
        State.ASKING_RELEASED -> { flush(); out.end(); state = State.IDLE; askIfQueued(); false }
        State.SENDING -> true // asked again while holding: still ours
        // From the Line: the Pre-roll starts afresh, from now.
        State.IN_LINE -> { unline(); source.start(); state = State.SENDING; flush(); true }
        State.IDLE -> false
    }

    fun denied() {
        if (state == State.IN_LINE) { unline(); state = State.IDLE; return } // nothing was captured
        if (state != State.ASKING_HELD && state != State.ASKING_RELEASED) return
        source.stop(); source.discard()
        state = State.IDLE
        askIfQueued()
    }

    /**
     * The Line changed (#694), and this Radio's [place] in it is now this, 1 being next, 0 out.
     * Says what that means for the press: [Lined.JOINED] the first time it is in, [Lined.LEFT]
     * when it is out again with no answer, else null.
     */
    fun line(place: Int): Lined? {
        when (state) {
            State.ASKING_HELD -> {
                if (place == 0) return null
                // The Floor was taken before this press reached the service, which put it in the Line.
                source.stop(); source.discard()
                state = State.IN_LINE
                lined = false
            }
            State.ASKING_RELEASED -> {
                if (place == 0) return null
                source.discard(); out.end() // let go already: leave it
                state = State.IDLE
                askIfQueued()
                return null
            }
            State.IN_LINE -> Unit
            else -> return null
        }
        if (place == 0) {
            // Before its own `floor` reached the service, a `line` without it means nothing.
            if (!lined) return null
            unline()
            state = State.IDLE
            return Lined.LEFT
        }
        next = place == 1
        if (lined) return null
        lined = true
        return Lined.JOINED
    }

    private fun unline() { lined = false; next = false }

    private fun askIfQueued() {
        if (!queued) return
        queued = false
        down(queuedLine)
    }

    /** Every 20 ms: send whatever the source has ready. */
    fun tick() {
        if (state == State.SENDING) flush()
    }

    /**
     * An open Turn given up while it still waits for its answer (#656, RFC 0012): a pause, or the
     * switch back to PUSH. Its Pre-roll is thrown away; if `granted` comes anyway, only `end` goes.
     */
    fun abandon() {
        if (state == State.IN_LINE) { unline(); state = State.IDLE; out.end(); return }
        if (state != State.ASKING_HELD && state != State.ASKING_RELEASED) return
        source.stop(); source.discard()
        state = State.ASKING_RELEASED
        queued = false
    }

    /** The service ended our Turn (silence or the 60 s limit): stop sending. */
    fun endedByService() {
        if (state == State.IDLE || state == State.IN_LINE) return // in the Line, it isn't ours
        source.stop(); source.discard()
        state = State.IDLE
    }

    /** The connection dropped: forget the Turn. */
    fun reset() {
        if (state != State.IDLE && state != State.IN_LINE) { source.stop(); source.discard() }
        state = State.IDLE
        unline()
        queued = false
    }

    private fun flush() {
        for (f in source.drain()) {
            out.frame(FrameHeader(f.codec, you, spurt, seq).frame(f.payload), f.pcm)
            seq = (seq + 1) and 0xffff
        }
    }
}
