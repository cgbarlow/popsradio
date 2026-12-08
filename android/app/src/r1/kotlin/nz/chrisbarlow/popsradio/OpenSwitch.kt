package nz.chrisbarlow.popsradio

/**
 * The R1's OPEN switch (#658, RFC 0012's Decision 4, docs/client-behaviour.md "Open mode"): a 2 s
 * touch-hold on the state word goes open, and another closes. While it is at OPEN the side button
 * pauses and resumes and never talks, and the wheel is locked. The shared [OpenMode] makes every
 * decision; this carries out its actions, in ascending bit order, through [Does]. Plain Kotlin, so
 * the JVM tests can drive it. Main thread only.
 *
 * An open Turn goes through the Channel client's own push-to-talk path: [Does.startTurn] is its
 * `talkDown()` and [Does.endTurn] its `talkUp()`, so the Pre-roll, `granted`, `denied` and the
 * Frames work as for a press. The one difference is speech that ends before `granted`: capture
 * stops but the client still waits, and [granted] then sends `end` with what was kept.
 */
class OpenSwitch(private val does: Does) {
    interface Does {
        /** The red OPEN band with the Channel's name; the screen stays on (dimmed). */
        fun showOpen()
        /** `{"t":"open","on":on}`. */
        fun sendOpen(on: Boolean)
        /** `floor`, the Pre-roll from ring Frame [from] on, then live: the client's `talkDown()`. */
        fun startTurn(from: Long)
        /** The microphone stops going into the Turn; what it kept still goes. */
        fun stopCapture()
        /** Throw away the kept Pre-roll, quietly. */
        fun discard()
        /** The rest of the Turn, then `end`: the client's `talkUp()`. */
        fun endTurn()
        /** PAUSED, "Paused. Press to carry on". */
        fun showPaused()
        /** The band gone; the screen sleeps as usual again. */
        fun showClosed()
        /** No receipt in 5 s: it stayed closed, and says so. */
        fun noReceipt()
        /** The rising chime and "Channel open to …", or the falling chime and "Channel closed". */
        fun announce(open: Boolean)
        /** RESET_VAD: the voice detection starts afresh. */
        fun resetEar()
        /** The button went nowhere: the no-connection buzz. */
        fun noLink()
        /** Whether the microphone goes into the voice detection now. */
        fun hearing(on: Boolean)
    }

    val machine = OpenMode()

    /** The switch: true from the touch-hold that opens to the one that closes (or the screen going off). */
    var atOpen = false; private set

    /** Asked for the Floor for an open Turn, with no `granted` or `denied` yet. */
    var asking = false; private set

    private var from = 0L // the ring index of the next open Turn's first Pre-roll Frame

    /** The 2 s touch-hold on the state word: OPEN if it was at PUSH, PUSH if it was at OPEN. */
    fun hold(now: Long) {
        atOpen = !atOpen
        run(if (atOpen) OpenMode.Event.SWITCH_ON else OpenMode.Event.SWITCH_OFF, now)
    }

    /** Back to PUSH without a hold: the screen went off by the power button, or Pop left the radio screen. */
    fun close(now: Long) {
        if (!atOpen) return
        atOpen = false
        run(OpenMode.Event.SWITCH_OFF, now)
    }

    /** The side button or the on-screen button went down. True if open mode took it: it never talks then. */
    fun button(now: Long): Boolean {
        if (!atOpen) return false
        run(OpenMode.Event.BUTTON, now)
        return true
    }

    fun linkUp(now: Long) = run(OpenMode.Event.LINK_UP, now)

    fun linkDown(now: Long) {
        asking = false // the client forgets the Turn with the connection
        run(OpenMode.Event.LINK_DOWN, now)
    }

    /** The service's `open` for [who]: this Radio's own, on, is the receipt. */
    fun opened(who: Int, on: Boolean, you: Int, now: Long) {
        if (who == you && on) run(OpenMode.Event.RECEIPT, now)
    }

    /** The voice detection heard speech start; its Pre-roll begins at ring Frame [first]. */
    fun speechStarted(first: Long, now: Long) {
        from = first
        run(OpenMode.Event.SPEECH_STARTED, now)
    }

    fun speechEnded(now: Long) = run(OpenMode.Event.SPEECH_ENDED, now)

    /**
     * `granted`, while the client still held the Turn. True if it was an open Turn's, so no squelch
     * chirp. If the open Turn is no longer wanted (the speech ended first, or it paused or closed
     * meanwhile) the client is told to send what it has and `end`.
     */
    fun granted(now: Long): Boolean {
        if (!asking) return false
        asking = false
        val acts = run(OpenMode.Event.GRANTED, now)
        if (machine.state != OpenMode.State.TALKING && acts and OpenMode.SEND_END == 0) does.endTurn()
        return true
    }

    /** `denied`. True if it was an open Turn's, so no busy tone. */
    fun denied(now: Long): Boolean {
        if (!asking) return false
        asking = false
        run(OpenMode.Event.DENIED, now)
        return true
    }

    /** `talking` for another Member, or `end` for another Member's Turn. */
    fun otherTalking(now: Long) = run(OpenMode.Event.OTHER_TALKING, now)
    fun otherEnd(now: Long) = run(OpenMode.Event.OTHER_END, now)

    /** `end` for this Radio's own Turn, any reason, `yield` included. */
    fun endMine(now: Long) {
        asking = false
        run(OpenMode.Event.END_MINE, now)
    }

    /** Every 100 ms while at OPEN. [quiet]: nothing playing, no roger tail, no chime or voice. */
    fun tick(quiet: Boolean, now: Long) {
        if (quiet) run(OpenMode.Event.PLAYED, now)
        run(OpenMode.Event.TICK, now)
    }

    /** The band above the state word: OPEN with the Channel's name, PAUSED, or none. */
    fun band(channel: String): String? = when {
        machine.showing -> "OPEN · #$channel"
        atOpen && machine.state == OpenMode.State.PAUSED -> "PAUSED"
        else -> null
    }

    /** The on-screen talk button's words: "Pause" and "Carry on" at OPEN, else null for HOLD TO TALK. */
    fun buttonLabel(): String? = when {
        !atOpen -> null
        machine.showing -> "Pause"
        else -> "Carry on"
    }

    private fun run(ev: OpenMode.Event, now: Long): Int {
        val acts = machine.event(ev, now)
        var bit = 1
        while (bit <= OpenMode.NO_LINK) {
            if (acts and bit != 0) act(bit)
            bit = bit shl 1
        }
        does.hearing(machine.hearing)
        return acts
    }

    private fun act(bit: Int) {
        when (bit) {
            OpenMode.SHOW_OPEN -> does.showOpen()
            OpenMode.SEND_OPEN_ON -> does.sendOpen(true)
            OpenMode.SEND_FLOOR -> Unit // with START_CAPTURE: the client's talkDown() sends it
            OpenMode.START_CAPTURE -> { asking = true; does.startTurn(from) }
            OpenMode.STOP_CAPTURE -> does.stopCapture()
            OpenMode.FLUSH_PREROLL -> Unit // the client sent it on `granted`
            OpenMode.DISCARD_PREROLL -> does.discard()
            OpenMode.SEND_END -> does.endTurn()
            OpenMode.SEND_OPEN_OFF -> does.sendOpen(false)
            OpenMode.SHOW_PAUSED -> does.showPaused()
            OpenMode.SHOW_CLOSED -> does.showClosed()
            OpenMode.NO_RECEIPT -> does.noReceipt()
            OpenMode.CHIME_OPEN -> does.announce(true)
            OpenMode.CHIME_CLOSED -> does.announce(false)
            OpenMode.RESET_VAD -> does.resetEar()
            OpenMode.NO_LINK -> does.noLink()
        }
    }

    companion object {
        /** How long the touch on the state word is held to switch (RFC 0012, Decision 4). */
        const val HOLD_MS = 2_000L
        /** How often [tick] comes while at OPEN: OpenMode wants it at least every 100 ms. */
        const val TICK_MS = 100L

        fun openLine(channel: String) = "Channel open to $channel. Everyone on this channel can hear you"
        const val CLOSED_LINE = "Channel closed"
        const val PAUSED_LINE = "Paused. Press to carry on"
        const val NO_RECEIPT_LINE = "Not open: the Channel service didn't answer"
    }
}
