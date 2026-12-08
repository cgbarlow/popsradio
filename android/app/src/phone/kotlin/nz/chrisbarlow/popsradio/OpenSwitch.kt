package nz.chrisbarlow.popsradio

/**
 * The phone's PUSH / OPEN switch (#656, RFC 0012, docs/client-behaviour.md "Open mode"): the
 * shared [OpenMode] machine, and what each of its actions means on the phone. Plain Kotlin, so
 * the JVM tests drive it; [PhoneRadio] feeds it events on the main thread and carries out [Out].
 *
 * The switch starts at PUSH each time the app starts. At OPEN the phone shows the red OPEN band,
 * sends `open`, and once the receipt comes says "Channel open to family. Everyone on this channel
 * can hear you" and listens. Back at PUSH, or leaving the screen, it closes and says "Channel closed".
 *
 * The talk button (#728, RFC 0014): held 3 s it pauses, or carries on, filling as it goes; a tap
 * lines up on a Line up Channel while another Member talks, leaves the Line, or shows "Just talk.
 * Hold for 3 seconds to pause" for 3 s. The notification's and a headset's single press can't be
 * held, so they pause and carry on at once, as before ([OpenMode.Event.BUTTON]); they never line up.
 */
class OpenSwitch(private val out: Out) {
    /** What the machine's actions do on the phone. */
    interface Out {
        /** `{"t":"open","on":...}`. */
        fun sendOpen(on: Boolean)
        /** `floor`, and capture from the Pre-roll ring (the client's talkDown). */
        fun talkDown()
        /** Capture stops; a live Turn's last Frames and `end` go (the client's talkUp). */
        fun talkUp()
        /** The Turn's Pre-roll is thrown away before its answer (the client's talkAbandon). */
        fun abandon()
        /** Said with the phone's speech, and shown. */
        fun say(words: String)
        /** The no-connection buzz. */
        fun buzz()
        /** The voice detection starts afresh. */
        fun resetVad()
        /** `floor` with `line:true`, and nothing captured: a tap into the Line (the client's openLineUp). */
        fun lineUp()
        /** `end` for the Line, or for a turn from it not yet started (the client's openLeaveLine). */
        fun leaveLine()
        /** Shown for [OpenMode.HINT_MS], with no sound. */
        fun hint(words: String)
        /** The in-line tone, one soft tick. */
        fun inLineTone()
        /** Your turn: the squelch chirp twice, 120 ms apart; the microphone hears none of it. */
        fun chirpTwice()
        /** The tap's `floor` was `denied`: the busy tone. */
        fun busy()
    }

    private val machine = OpenMode()

    /** The switch is at OPEN. */
    var open = false
        private set

    /** The Channel's name, for the words as it opens. */
    var channel = ""

    val state get() = machine.state
    /** The microphone goes into the voice detection. */
    val hearing get() = machine.hearing
    /** The red OPEN band shows: from switching to OPEN until it closes or pauses. */
    val showing get() = machine.showing
    /** Paused by a 3 s hold or 10 quiet minutes: PAUSED until a 3 s hold carries on. */
    val paused get() = open && machine.state == OpenMode.State.PAUSED

    /** Tapped into the Line, waiting (#728). */
    val inLine get() = machine.inLine

    /** Granted from the Line, before its voice starts the Turn (#728). */
    val yourTurn get() = machine.yourTurn

    /** Whether a tap may join the Line: the Channel is Line up. Set before each tap. */
    var lineUp: Boolean
        get() = machine.lineUp
        set(v) { machine.lineUp = v }

    /** The talk button is held, at OPEN. */
    val held get() = machine.held

    /** How far the talk button's 3 s hold has filled at [now], 0 to 1: 0 when not held. */
    fun fill(now: Long): Float = machine.holdMs(now).toFloat() / OpenMode.HOLD_MS

    /** The talk button's words while the switch is at OPEN, or null for HOLD TO TALK (#728). */
    val button: String?
        get() = when {
            !open -> null
            machine.state == OpenMode.State.PAUSED || machine.state == OpenMode.State.CLOSED -> HOLD_TO_CARRY_ON
            else -> HOLD_TO_PAUSE
        }

    /** The notification's Talk while the switch is at OPEN: [PAUSE] or [CARRY_ON], or null at PUSH. */
    val press: String?
        get() = when {
            !open -> null
            machine.state == OpenMode.State.PAUSED || machine.state == OpenMode.State.CLOSED -> CARRY_ON
            else -> PAUSE
        }

    /** The band's words: "OPEN · #family" while open, "PAUSED" while paused, else null. */
    fun band(): String? = when {
        showing -> if (channel.isEmpty()) "OPEN" else "OPEN · #$channel"
        paused -> "PAUSED"
        else -> null
    }

    /** The switch moved to OPEN ([to]) or PUSH. */
    fun switch(to: Boolean, now: Long) {
        if (to == open) return
        open = to
        act(machine.event(if (to) OpenMode.Event.SWITCH_ON else OpenMode.Event.SWITCH_OFF, now))
    }

    /** The app left the screen (`onStop`): back to PUSH, closed, and it doesn't reopen by itself. */
    fun leftScreen(now: Long) = switch(false, now)

    /** Anything else the machine hears: the receipt, the link, speech, the Floor, the speaker, the clock. */
    fun event(ev: OpenMode.Event, now: Long) = act(machine.event(ev, now))

    /**
     * The client's turn from the Line was missed (#728): its window passed, the service ended it,
     * or a grant with no `within` gave it up. The machine hears the matching event.
     */
    fun missed(now: Long) = event(if (machine.inLine) OpenMode.Event.GRANTED else OpenMode.Event.WINDOW_PASSED, now)

    private fun act(acts: Int) {
        // Ascending bit order, as OpenMode asks. FLUSH_PREROLL is the client's own: its TurnSender
        // sends the Pre-roll on `granted`, and `end` with it if capture had already stopped.
        // SEND_END with STOP_CAPTURE is the client's talkUp; with FLUSH_PREROLL, the client's
        // own; alone, it leaves the Line or a turn from it (#728). START_CAPTURE alone is a turn
        // from the Line, started by speech: the client's talkDown, which talks from the ring.
        val floor = acts and OpenMode.SEND_FLOOR != 0
        if (acts and OpenMode.SEND_OPEN_ON != 0) out.sendOpen(true)
        if (floor && acts and OpenMode.FLOOR_LINE != 0) out.lineUp()
        else if (floor || acts and OpenMode.START_CAPTURE != 0) out.talkDown()
        if (acts and OpenMode.STOP_CAPTURE != 0) out.talkUp()
        if (acts and OpenMode.DISCARD_PREROLL != 0) out.abandon()
        if (acts and OpenMode.SEND_END != 0 && acts and (OpenMode.STOP_CAPTURE or OpenMode.FLUSH_PREROLL) == 0) out.leaveLine()
        if (acts and OpenMode.SEND_OPEN_OFF != 0) out.sendOpen(false)
        if (acts and OpenMode.SHOW_PAUSED != 0) out.say(PAUSED_WORDS)
        if (acts and OpenMode.NO_RECEIPT != 0) {
            open = false // back to PUSH, saying so
            machine.event(OpenMode.Event.SWITCH_OFF, 0)
            out.say(NO_RECEIPT_WORDS)
        }
        if (acts and OpenMode.CHIME_OPEN != 0) out.say(openWords(channel))
        if (acts and OpenMode.CHIME_CLOSED != 0) out.say(CLOSED_WORDS)
        if (acts and OpenMode.RESET_VAD != 0) out.resetVad()
        if (acts and OpenMode.NO_LINK != 0) out.buzz()
        if (acts and OpenMode.IN_LINE_TONE != 0) out.inLineTone()
        if (acts and OpenMode.CHIRP_TWICE != 0) out.chirpTwice()
        // MISSED_TURN: the client's TakingTurns already shows "Missed your turn" for 5 s.
        if (acts and OpenMode.TAP_HINT != 0) out.hint(OpenMode.TAP_HINT_WORDS)
        if (acts and OpenMode.PAUSED_HINT != 0) out.hint(PAUSED_WORDS)
        if (acts and OpenMode.BUSY != 0) out.busy()
    }

    companion object {
        /** The notification's press at OPEN, which pauses or carries on at once. */
        const val PAUSE = "PAUSE"
        const val CARRY_ON = "CARRY ON"
        /** The talk button at OPEN (#728): it fills over the 3 s hold. */
        const val HOLD_TO_PAUSE = "HOLD 3 S TO PAUSE"
        const val HOLD_TO_CARRY_ON = "HOLD 3 S TO CARRY ON"
        const val CLOSED_WORDS = "Channel closed"
        const val PAUSED_WORDS = OpenMode.PAUSED_WORDS
        const val NO_RECEIPT_WORDS = "The Channel didn't answer, so it's not open. Back to PUSH"

        /**
         * The note under the state when a Turn ends: "Nana ended (silence)", or, for `yield`
         * (a press beat an open Turn), "Pop's open Turn gave way", as talk.html says it.
         */
        fun endNote(name: String?, yours: Boolean, reason: String): String = when {
            reason == "yield" && yours -> "Your open Turn gave way"
            reason == "yield" -> if (name == null) "The open Turn gave way" else "$name's open Turn gave way"
            yours -> "Your turn ended ($reason)"
            else -> "${name ?: "Turn"} ended ($reason)"
        }

        /** "Channel open to family. Everyone on this channel can hear you", naming the Channel. */
        fun openWords(channel: String) =
            "Channel open to ${channel.ifEmpty { "this channel" }}. Everyone on this channel can hear you"
    }
}
