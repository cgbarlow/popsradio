package nz.chrisbarlow.popsradio

/**
 * The state machine of an open Radio (RFC 0012; docs/protocol.md "Open Turns" and "Open Mode";
 * docs/client-behaviour.md "Open mode"): core/open.c in Kotlin, the same rules and values, with
 * core/README.md's "Open mode" tables. Events in, actions out. No threads, no Android types and
 * no clock of its own: every event carries the time in milliseconds from any start (such as
 * `SystemClock.elapsedRealtime()`), and it keeps the low 32 bits, so the sums wrap as core's do.
 *
 * While the switch is at OPEN the talk button goes here, not to the push-to-talk path. The caller
 * feeds the microphone's 20 ms Frames into a [VoiceActivity] only while [hearing], and tells this
 * machine what it heard as [Event.SPEECH_STARTED] and [Event.SPEECH_ENDED]. Not thread-safe:
 * call it from one thread.
 */
class OpenMode {
    enum class State {
        CLOSED,    // not open: the switch is at PUSH, the link is down, or no receipt came
        WAITING,   // sent `open` on, showing OPEN, waiting for the receipt
        LISTENING, // open and hearing: speech asks for the Floor
        ASKING,    // sent `floor`, capturing into the Pre-roll, waiting for the answer
        TALKING,   // an open Turn: sending Frames
        MUTED,     // open but hearing nothing: playing, 300 ms after, or 2 s after its own Turn
        PAUSED,    // the talk button or 10 quiet minutes paused it: `open` off, shows PAUSED
    }

    enum class Event {
        SWITCH_ON,      // the person switched to OPEN (or the on-screen switch)
        SWITCH_OFF,     // back to PUSH, or the app left the screen
        RECEIPT,        // the service's `open` with this Radio's own `who` and `on` true
        LINK_UP,        // joined the Channel
        LINK_DOWN,      // off the Channel
        SPEECH_STARTED, // VoiceActivity said STARTED
        SPEECH_ENDED,   // VoiceActivity said ENDED
        GRANTED,
        DENIED,
        OTHER_TALKING,  // another Member's Turn started: `talking`
        OTHER_END,      // `end` for another Member's Turn
        END_MINE,       // `end` for this Radio's own Turn, any reason, `yield` included
        PLAYED,         // the speaker went quiet: playout drained, roger tail and chimes done
        BUTTON,         // the talk button pressed (down), while the switch is at OPEN
        TICK,           // the clock: send it at least every 100 ms
    }

    var state = State.CLOSED; private set
    private var switchOn = false       // the switch is at OPEN
    private var link = false           // on the Channel
    private var otherTalking = false   // another Member's Turn is on
    private var awaitingPlayed = false // deaf until PLAYED: an announcement, or another's Turn, still playing
    private var speechEnded = false    // ASKING: the speech ended before the answer; capture has stopped
    private var receiptBy = 0          // WAITING: when to give up
    private var playedBy = 0           // when to stop waiting for PLAYED
    private var deafUntil = 0          // hearing nothing before this: 300 ms after playing, 2 s after its Turn
    private var endBy = 0              // TALKING: when to send `end`
    private var lastTurn = 0           // the last Turn, anyone's, or going open: for the quiet pause

    /** True while the microphone goes into the [VoiceActivity]: LISTENING, ASKING and TALKING. */
    val hearing get() = state == State.LISTENING || state == State.ASKING || state == State.TALKING

    /** True while the Radio shows that it is open (the red light): WAITING to TALKING, never PAUSED. */
    val showing get() = state != State.CLOSED && state != State.PAUSED

    /**
     * One event at [nowMs]. Returns the action bits ([SHOW_OPEN] and the rest) to carry out, in
     * ascending bit order: OPEN shows before `open` on goes, capture stops before `end`, and `end`
     * goes before `open` off.
     */
    fun event(ev: Event, nowMs: Long): Int {
        val now = nowMs.toInt()
        return on(ev, now) or settle(now)
    }

    /** Shows OPEN, then sends `open` on, and waits for the receipt. */
    private fun goOpen(now: Int): Int {
        state = State.WAITING
        receiptBy = now + RECEIPT_MS
        return SHOW_OPEN or SEND_OPEN_ON
    }

    /**
     * What stopping a Turn of its own takes, in whatever state it is: ASKING or TALKING. With
     * [send], TALKING also sends `end`; without, the link is gone or the service ended it.
     */
    private fun stopTurn(send: Boolean): Int = when (state) {
        State.ASKING -> (if (speechEnded) 0 else STOP_CAPTURE) or DISCARD_PREROLL
        State.TALKING -> STOP_CAPTURE or (if (send) SEND_END else 0)
        else -> 0
    }

    /** Its own open Turn is over, for any reason: no `floor` for 2 s. */
    private fun afterOwnTurn(now: Int) {
        state = State.MUTED
        deafUntil = now + RETAKE_MS
        lastTurn = now
    }

    /** The speaker has gone quiet: hear nothing for 300 ms more. */
    private fun played(now: Int) {
        awaitingPlayed = false
        val t = now + AFTER_PLAY_MS
        if (reached(now, deafUntil) || reached(t, deafUntil)) deafUntil = t // keep a later 2 s
    }

    /** Waits for the speaker to go quiet, or for [PLAYED_MAX_MS]. */
    private fun awaitPlayed(now: Int) {
        awaitingPlayed = true
        playedBy = now + PLAYED_MAX_MS
    }

    private fun pause(): Int {
        val acts = stopTurn(true) or SEND_OPEN_OFF or SHOW_PAUSED
        state = State.PAUSED
        return acts
    }

    /** The clock, after every event: the receipt, the 30 s, the end of muting, the quiet pause. */
    private fun settle(now: Int): Int = when (state) {
        State.WAITING -> {
            if (!reached(now, receiptBy)) 0
            else {
                state = State.CLOSED
                SEND_OPEN_OFF or SHOW_CLOSED or NO_RECEIPT
            }
        }
        State.TALKING -> {
            if (!reached(now, endBy)) 0
            else {
                afterOwnTurn(now)
                STOP_CAPTURE or SEND_END
            }
        }
        State.MUTED -> when {
            otherTalking -> 0
            else -> {
                if (awaitingPlayed && reached(now, playedBy)) played(now)
                when {
                    reached(now, lastTurn + QUIET_MS) -> pause()
                    awaitingPlayed || !reached(now, deafUntil) -> 0
                    else -> {
                        state = State.LISTENING
                        RESET_VAD
                    }
                }
            }
        }
        State.LISTENING -> if (reached(now, lastTurn + QUIET_MS)) pause() else 0
        else -> 0
    }

    private fun on(ev: Event, now: Int): Int {
        val s = state
        when (ev) {
            Event.SWITCH_ON -> {
                if (switchOn) return 0
                switchOn = true
                return if (link) goOpen(now) else 0
            }

            Event.SWITCH_OFF -> {
                if (!switchOn) return 0
                switchOn = false
                val acts = stopTurn(true)
                state = State.CLOSED
                return when (s) {
                    State.CLOSED -> 0
                    State.PAUSED -> SHOW_CLOSED // `open` off went with the pause
                    State.WAITING -> SEND_OPEN_OFF or SHOW_CLOSED
                    else -> acts or SEND_OPEN_OFF or SHOW_CLOSED or CHIME_CLOSED
                }
            }

            Event.RECEIPT -> {
                if (s != State.WAITING) return 0
                state = State.MUTED
                lastTurn = now
                deafUntil = now // open from now: nothing older counts
                awaitPlayed(now) // the announcement
                return CHIME_OPEN
            }

            Event.LINK_UP -> {
                if (link) return 0
                link = true
                otherTalking = false
                return if (switchOn && s == State.CLOSED) goOpen(now) else 0
            }

            Event.LINK_DOWN -> {
                if (!link) return 0
                link = false
                otherTalking = false
                if (s == State.CLOSED || s == State.PAUSED) return 0
                val acts = stopTurn(false)
                state = State.CLOSED
                return acts or SHOW_CLOSED
            }

            Event.SPEECH_STARTED -> {
                if (s != State.LISTENING) return 0
                state = State.ASKING
                speechEnded = false
                return SEND_FLOOR or START_CAPTURE
            }

            Event.SPEECH_ENDED -> {
                if (s == State.ASKING && !speechEnded) {
                    speechEnded = true // keep the Pre-roll; send it and `end` if granted
                    return STOP_CAPTURE
                }
                if (s != State.TALKING) return 0
                afterOwnTurn(now)
                return STOP_CAPTURE or SEND_END
            }

            Event.GRANTED -> {
                if (s != State.ASKING) return 0
                if (speechEnded) {
                    afterOwnTurn(now)
                    return FLUSH_PREROLL or SEND_END
                }
                state = State.TALKING
                endBy = now + TURN_END_MS
                lastTurn = now
                return FLUSH_PREROLL
            }

            Event.DENIED -> {
                if (s != State.ASKING) return 0
                val acts = stopTurn(false)
                state = if (otherTalking) State.MUTED else State.LISTENING
                return acts
            }

            Event.OTHER_TALKING -> {
                if (!link) return 0
                otherTalking = true
                lastTurn = now
                if (s == State.LISTENING) state = State.MUTED
                return 0
            }

            Event.OTHER_END -> {
                if (!otherTalking) return 0
                otherTalking = false
                lastTurn = now
                awaitPlayed(now) // the rest of the playout and the roger tail
                return 0
            }

            Event.END_MINE -> {
                if (s != State.TALKING) return 0
                afterOwnTurn(now)
                return STOP_CAPTURE
            }

            Event.PLAYED -> {
                if (awaitingPlayed && !otherTalking) played(now)
                return 0
            }

            Event.BUTTON -> {
                if (!switchOn) return 0
                if (!link) return NO_LINK
                if (s == State.CLOSED || s == State.PAUSED) return goOpen(now)
                return pause()
            }

            Event.TICK -> return 0
        }
    }

    companion object {
        const val RECEIPT_MS = 5000     // no receipt in this long: stay closed and say so
        const val TURN_END_MS = 29000   // send `end` this long after `granted`: an open Turn is 30 s at most
        const val RETAKE_MS = 2000      // after its own open Turn, no `floor` for this long
        const val AFTER_PLAY_MS = 300   // nothing heard for this long after the speaker goes quiet
        const val PLAYED_MAX_MS = 8000  // no PLAYED this long after a Turn ends or the receipt: carry on
        const val QUIET_MS = 600000     // 10 minutes with no Turn, anyone's: pause

        // The actions, numbered so that ascending bit order is the order to carry them out. There
        // is no squelch chirp and no busy tone: nobody pressed anything for an open Turn.
        const val SHOW_OPEN = 1 shl 0        // the red light steady, or the red OPEN band
        const val SEND_OPEN_ON = 1 shl 1     // {"t":"open","on":true}
        const val SEND_FLOOR = 1 shl 2
        const val START_CAPTURE = 1 shl 3    // the VAD's Pre-roll Frames from the ring, then live, into the Pre-roll
        const val STOP_CAPTURE = 1 shl 4
        const val FLUSH_PREROLL = 1 shl 5    // send the Pre-roll, then every Frame live while capturing
        const val DISCARD_PREROLL = 1 shl 6  // quietly
        const val SEND_END = 1 shl 7
        const val SEND_OPEN_OFF = 1 shl 8    // {"t":"open","on":false}
        const val SHOW_PAUSED = 1 shl 9      // the light out, PAUSED, "Paused. Press to carry on"
        const val SHOW_CLOSED = 1 shl 10     // the light out, the band gone
        const val NO_RECEIPT = 1 shl 11      // say it stayed closed: the service didn't answer
        const val CHIME_OPEN = 1 shl 12      // rising chime, or "Channel open to family. Everyone on this channel can hear you"
        const val CHIME_CLOSED = 1 shl 13    // falling chime, or "Channel closed"
        const val RESET_VAD = 1 shl 14       // VoiceActivity.reset(): it starts hearing again, fresh
        const val NO_LINK = 1 shl 15         // the button went nowhere: the no-connection buzz

        /** True once [now] has reached [t], with the clock wrapping. */
        private fun reached(now: Int, t: Int) = now - t >= 0
    }
}
