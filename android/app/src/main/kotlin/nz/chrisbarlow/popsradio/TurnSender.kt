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
 * Tapping to wait in the Line (#694, #727, RFC 0013 and 0014, docs/protocol.md "The Line"), as
 * core/ptt.c's IN_LINE and YOUR_TURN. A PUSH Radio acts on the press:
 *
 * - [waitInLine]: a press on a Line up Channel while another holds the Floor. `floor` goes
 *   with `line:true`, and nothing is captured.
 * - [line]: the Line changed. The first time this Radio's id is in it, [Lined.JOINED] (the
 *   in-line tone). A press that went as a plain ask (the Floor looked free) but was put in the
 *   Line drops its Pre-roll and stays in it, held or let go, as a tap does. Out of the Line
 *   once in, with no `granted` or `denied`, [Lined.LEFT]: WAIT while held, with no sound.
 * - [up] while in the Line stays in it: nothing is sent.
 * - [down] while in the Line and let go leaves it, quietly: `end`.
 * - [granted] from the Line with `within` (RFC 0014): held, the source starts afresh (its
 *   Pre-roll is empty) and it sends, [Grant.LIVE_FROM_LINE]; let go, [Grant.YOUR_TURN], and a
 *   [down] within the window sends from the press. With no `within` (a service before RFC
 *   0014) and let go, it sends `end` at once, so the next is granted: [Grant.MISSED].
 * - [endedByService] or [windowPassed] in YOUR_TURN: the turn is missed, nothing is sent.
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
     * [IN_LINE]: waiting in the Line for the Floor, held or let go, capturing nothing (#694,
     * #727). It is sent as `floor` with `line:true`, and shows LISTENING with its place.
     * [YOUR_TURN]: granted from the Line with `within` while let go (#727): TALKING with "Your
     * turn: hold to talk", capturing nothing until a press.
     */
    enum class State { IDLE, ASKING_HELD, ASKING_RELEASED, SENDING, IN_LINE, YOUR_TURN }

    /** What a change to the Line means for the press: [line]'s answer. */
    enum class Lined {
        /** This Radio's id came in the Line: the in-line tone, one soft tick, the first time only. */
        JOINED,
        /** Out of the Line with no `granted` or `denied`: WAIT while held, with no sound. */
        LEFT,
    }

    /** What `granted` means for the press: [granted]'s answer. */
    enum class Grant {
        /** The Turn is live: one chirp, TALKING. */
        LIVE,
        /** Your turn from the Line (`within`), held already: two chirps, and it talks at once. */
        LIVE_FROM_LINE,
        /** Your turn from the Line (`within`), let go: two chirps, and "Your turn: hold to talk". */
        YOUR_TURN,
        /** From the Line with no `within`, let go: `end` went at once. "Missed your turn". */
        MISSED,
        /** Not live: the button already came up, so its audio and `end` went, or no press asked. */
        SPENT,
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

    /** In the Line with the button down: `granted` talks at once. */
    private var held = false

    /** In the Line and next: `granted` follows the Turn's `end`, so its roger beep is skipped. */
    var next = false
        private set

    /**
     * Button down: capture from now (the Pre-roll) and ask; with [line], `floor` with `line:true`.
     * In the Line and let go, it leaves (#727); in YOUR_TURN, it talks from now.
     */
    fun down(line: Boolean = false) {
        when (state) {
            State.ASKING_RELEASED -> { queued = true; queuedLine = line; return }
            State.IN_LINE -> {
                if (held) return
                unline(); state = State.IDLE; out.end() // another tap leaves the Line, quietly
                return
            }
            // A press within the window: capture from now, and send it live.
            State.YOUR_TURN -> { source.start(); state = State.SENDING; flush(); return }
            State.IDLE -> Unit
            else -> return
        }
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
        lined = false; next = false; held = true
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
            State.IN_LINE -> held = false // letting go stays in the Line: nothing is sent (#727)
            else -> Unit
        }
    }

    /**
     * `granted` arrived; [within] when it came with `within`, your turn from the Line (RFC 0014).
     * Says what that means for the press.
     */
    fun granted(within: Boolean = false): Grant = when (state) {
        State.ASKING_HELD -> { state = State.SENDING; flush(); Grant.LIVE }
        State.ASKING_RELEASED -> { flush(); out.end(); state = State.IDLE; askIfQueued(); Grant.SPENT }
        State.SENDING -> Grant.LIVE // asked again while holding: still ours
        State.IN_LINE -> {
            val wasHeld = held
            unline()
            when {
                // Held: the Pre-roll starts afresh, from now.
                wasHeld -> { source.start(); state = State.SENDING; flush(); if (within) Grant.LIVE_FROM_LINE else Grant.LIVE }
                within -> { state = State.YOUR_TURN; Grant.YOUR_TURN } // a press within the window talks
                // A service with no `within` waits only 1.5 s: give the Turn up, so the next is granted.
                else -> { state = State.IDLE; out.end(); Grant.MISSED }
            }
        }
        State.YOUR_TURN -> Grant.YOUR_TURN
        State.IDLE -> Grant.SPENT
    }

    /**
     * The your-turn window passed by this Radio's clock with no press. True if that missed the
     * turn: out of the Line, with nothing sent, since the service's `end` is the rule.
     */
    fun windowPassed(): Boolean {
        if (state != State.YOUR_TURN) return false
        state = State.IDLE
        return true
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
                lined = false; held = true
            }
            State.ASKING_RELEASED -> {
                if (place == 0) return null
                // Let go already, it stays there, as a tap does (#727). A press since, still down, holds it.
                source.discard()
                state = State.IN_LINE
                lined = false; held = queued
                queued = false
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

    /**
     * An open Radio's tap into the Line (#728, RFC 0014): `floor` with `line:true`, and nothing
     * captured, let go at once, so a tap or a pause leaves it. Only from IDLE; true if it went.
     */
    fun tapInLine(): Boolean {
        if (state != State.IDLE) return false
        waitInLine()
        held = false
        return true
    }

    /**
     * An open Radio leaves the Line, or gives up its turn from it before speaking (#728): a tap,
     * a pause or the switch to PUSH. `end` goes; true if it was in either.
     */
    fun leave(): Boolean {
        if (state != State.IN_LINE && state != State.YOUR_TURN) return false
        unline()
        state = State.IDLE
        out.end()
        return true
    }

    private fun unline() { lined = false; next = false; held = false }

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

    /**
     * The service ended our Turn (silence or the 60 s limit): stop sending. True if that missed
     * a turn from the Line (#727): no Frame went in its window, and it is out of the Line.
     */
    fun endedByService(): Boolean {
        if (state == State.YOUR_TURN) { state = State.IDLE; return true }
        if (state == State.IDLE || state == State.IN_LINE) return false // in the Line, it isn't ours
        source.stop(); source.discard()
        state = State.IDLE
        return false
    }

    /** The connection dropped: forget the Turn. */
    fun reset() {
        if (state != State.IDLE && state != State.IN_LINE && state != State.YOUR_TURN) { source.stop(); source.discard() }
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
