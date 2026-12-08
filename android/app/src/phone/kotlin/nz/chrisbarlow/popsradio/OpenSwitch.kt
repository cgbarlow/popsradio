package nz.chrisbarlow.popsradio

/**
 * The phone's PUSH / OPEN switch (#656, RFC 0012, docs/client-behaviour.md "Open mode"): the
 * shared [OpenMode] machine, and what each of its actions means on the phone. Plain Kotlin, so
 * the JVM tests drive it; [PhoneRadio] feeds it events on the main thread and carries out [Out].
 *
 * The switch starts at PUSH each time the app starts. At OPEN the phone shows the red OPEN band,
 * sends `open`, and once the receipt comes says "Channel open to family. Everyone on this channel
 * can hear you" and listens. The talk button, the notification's Talk and a headset's button
 * pause and carry on. Back at PUSH, or leaving the screen, it closes and says "Channel closed".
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
    /** Paused by the talk button or 10 quiet minutes: PAUSED until a press carries on. */
    val paused get() = open && machine.state == OpenMode.State.PAUSED

    /** The talk button's words while the switch is at OPEN, or null for HOLD TO TALK. */
    val button: String?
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

    private fun act(acts: Int) {
        // Ascending bit order, as OpenMode asks. FLUSH_PREROLL and a lone SEND_END are the
        // client's own: its TurnSender sends the Pre-roll on `granted`, and `end` with it if
        // capture had already stopped. SEND_END with STOP_CAPTURE is the client's talkUp.
        if (acts and OpenMode.SEND_OPEN_ON != 0) out.sendOpen(true)
        if (acts and OpenMode.SEND_FLOOR != 0) out.talkDown()
        if (acts and OpenMode.STOP_CAPTURE != 0) out.talkUp()
        if (acts and OpenMode.DISCARD_PREROLL != 0) out.abandon()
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
    }

    companion object {
        const val PAUSE = "PAUSE"
        const val CARRY_ON = "CARRY ON"
        const val CLOSED_WORDS = "Channel closed"
        const val PAUSED_WORDS = "Paused. Press to carry on"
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
