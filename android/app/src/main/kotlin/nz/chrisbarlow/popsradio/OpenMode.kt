package nz.chrisbarlow.popsradio

/**
 * The state machine of an open Radio (RFC 0012 and 0014; docs/protocol.md "Open Turns", "Open
 * Mode" and "The Line"; docs/client-behaviour.md "Open mode" and "Taking turns"): core/open.c in
 * Kotlin, the same rules and values, with core/README.md's "Open mode" tables. Events in, actions
 * out. No threads, no Android types and no clock of its own: every event carries the time in
 * milliseconds from any start (such as `SystemClock.elapsedRealtime()`), and it keeps the low 32
 * bits, so the sums wrap as core's do.
 *
 * While the switch is at OPEN the talk button goes here, not to the push-to-talk path, as
 * [Event.BUTTON_DOWN] and [Event.BUTTON_UP] (#728): held 3 s it pauses, or carries on; let go
 * sooner, it is a tap, which lines up on a Line up Channel while another Member talks, leaves the
 * Line, or shows a hint. The caller feeds the microphone's 20 ms Frames into a [VoiceActivity]
 * only while [hearing], and tells this machine what it heard as [Event.SPEECH_STARTED] and
 * [Event.SPEECH_ENDED]. Not thread-safe: call it from one thread.
 */
class OpenMode {
    enum class State {
        CLOSED,    // not open: the switch is at PUSH, the link is down, or no receipt came
        WAITING,   // sent `open` on, showing OPEN, waiting for the receipt
        LISTENING, // open and hearing: speech asks for the Floor
        ASKING,    // sent `floor`, capturing into the Pre-roll, waiting for the answer
        TALKING,   // an open Turn: sending Frames
        MUTED,     // open but hearing nothing: playing, 300 ms after, or 2 s after its own Turn
        PAUSED,    // a 3 s hold or 10 quiet minutes paused it: `open` off, shows PAUSED
        YOUR_TURN, // granted from the Line, its chirps played: speech starts the open Turn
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
        /**
         * RFC 0012's press, which pauses or carries on at once: only for a button that can't be
         * held, the phone's notification and headset button. The R1's side button holds 3 s, as
         * the talk button does (#729). As RFC 0014 asks, a Radio that pauses by a press never lines up.
         */
        BUTTON,
        BUTTON_DOWN,    // the talk button pressed, while the switch is at OPEN
        BUTTON_UP,      // and let go: before 3 s it is a tap
        TICK,           // the clock: send it at least every 100 ms
        // The Line, after every `line` and `joined`: this Radio's place in it, as TurnSender's.
        NEXT_IN_LINE,
        IN_LINE,
        NOT_IN_LINE,
        YOUR_TURN,      // `granted` with `within`, from the Line
        WINDOW_PASSED,  // the your-turn window passed by this Radio's clock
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
    /** The talk button is down. */
    var held = false; private set
    private var holdDone = false       // and it has paused or carried on: its release is not a tap
    private var downAt = 0             // when it went down
    /** A tap may join the Line: turn it on while the Channel is Line up. It changes no state. */
    var lineUp = false
    /** Tapped into the Line: no `floor` for speech. */
    var inLine = false; private set
    private var lined = false          // inLine, and a `line` has had this Radio's id in it
    /** Lined, and first: skip the roger, since `granted` follows. */
    var next = false; private set
    /** Granted from the Line, no speech yet: MUTED for the chirps, or YOUR_TURN. */
    var yourTurn = false; private set

    /** True while the microphone goes into the [VoiceActivity]: LISTENING, ASKING, TALKING and YOUR_TURN. */
    val hearing get() = state == State.LISTENING || state == State.ASKING || state == State.TALKING ||
        state == State.YOUR_TURN

    /** True while the Radio shows that it is open (the red light): WAITING to TALKING, never PAUSED. */
    val showing get() = state != State.CLOSED && state != State.PAUSED

    /**
     * How long the talk button has been held at [nowMs], up to [HOLD_MS], for a screen to fill a
     * ring or bar over the 3 s; 0 when it isn't held, or once the hold has paused or carried on.
     */
    fun holdMs(nowMs: Long): Int {
        if (!held || holdDone) return 0
        val h = nowMs.toInt() - downAt
        return if (h < HOLD_MS) h else HOLD_MS
    }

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

    /** Out of the Line, and out of a turn from it not yet started. Nothing is sent. */
    private fun unline() {
        inLine = false; lined = false; next = false
        yourTurn = false
        if (state == State.YOUR_TURN) state = State.LISTENING
    }

    /**
     * What stopping a Turn of its own takes, in whatever state it is: ASKING or TALKING, or in the
     * Line, or granted from it with no speech yet. With [send], TALKING, the Line and the turn from
     * it send `end`; without, the link is gone or the service ended it.
     */
    private fun stopTurn(send: Boolean): Int {
        var acts = 0
        if (send && (inLine || yourTurn)) acts = acts or SEND_END
        unline()
        return when (state) {
            State.ASKING -> acts or (if (speechEnded) 0 else STOP_CAPTURE) or DISCARD_PREROLL
            State.TALKING -> acts or STOP_CAPTURE or (if (send) SEND_END else 0)
            else -> acts
        }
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

    /** Your turn passed with no speech: out of the Line, and nothing sent. */
    private fun missed(): Int {
        unline()
        return MISSED_TURN
    }

    /** The talk button let go before 3 s, on the Channel with the switch at OPEN. */
    private fun tap(now: Int): Int {
        val s = state
        if (s == State.CLOSED) return goOpen(now) // no receipt came: try again
        if (s == State.PAUSED) return PAUSED_HINT
        if (inLine || yourTurn) {
            unline() // leave the Line, or give up the turn from it
            return SEND_END
        }
        if (lineUp && otherTalking && (s == State.LISTENING || s == State.MUTED)) {
            inLine = true
            return SEND_FLOOR or FLOOR_LINE
        }
        return TAP_HINT
    }

    /**
     * The clock, after every event: the 3 s hold, the receipt, the 30 s, the end of muting, the
     * quiet pause.
     */
    private fun settle(now: Int): Int {
        if (held && !holdDone && reached(now, downAt + HOLD_MS)) {
            holdDone = true
            val acts = if (state == State.CLOSED || state == State.PAUSED) goOpen(now) else pause()
            return acts or settle(now)
        }
        return when (state) {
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
                            state = if (yourTurn) State.YOUR_TURN else State.LISTENING
                            RESET_VAD
                        }
                    }
                }
            }
            State.LISTENING -> if (reached(now, lastTurn + QUIET_MS)) pause() else 0
            else -> 0
        }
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
                held = false // the button is push-to-talk's again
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
                held = false // a hold cut short does nothing
                if (s == State.CLOSED || s == State.PAUSED) return 0
                val acts = stopTurn(false)
                state = State.CLOSED
                return acts or SHOW_CLOSED
            }

            Event.SPEECH_STARTED -> {
                if (s == State.YOUR_TURN) {
                    // The Floor is its own already: the ring, then live. 30 s from `granted`, as any.
                    state = State.TALKING
                    yourTurn = false
                    lastTurn = now
                    return START_CAPTURE or FLUSH_PREROLL
                }
                if (s != State.LISTENING || inLine) return 0 // in the Line, its voice asks nothing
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
                if (inLine) {
                    // From the Line with no `within`: that service waits only 1.5 s. Give it up at once.
                    unline()
                    return SEND_END or MISSED_TURN
                }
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

            Event.YOUR_TURN -> {
                if (!inLine) return 0
                // Two chirps, then deaf while they play and 300 ms after; then speech starts the Turn.
                unline()
                yourTurn = true
                otherTalking = false
                state = State.MUTED
                endBy = now + TURN_END_MS
                lastTurn = now
                deafUntil = now
                awaitPlayed(now)
                return CHIRP_TWICE
            }

            Event.WINDOW_PASSED -> return if (yourTurn) missed() else 0

            Event.DENIED -> {
                if (inLine) {
                    // The Line is full, the service predates open Members in it, or it became Break in.
                    unline()
                    return BUSY
                }
                if (s != State.ASKING) return 0
                val acts = stopTurn(false)
                state = if (otherTalking) State.MUTED else State.LISTENING
                return acts
            }

            Event.NEXT_IN_LINE, Event.IN_LINE -> {
                if (!inLine) return 0
                val acts = if (lined) 0 else IN_LINE_TONE
                lined = true
                next = ev == Event.NEXT_IN_LINE
                return acts
            }

            Event.NOT_IN_LINE -> {
                // Before its own `floor` reached the service, a `line` without it means nothing.
                if (inLine && lined) unline()
                return 0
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
                if (yourTurn) return missed() // `silence`: no speech in the window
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

            Event.BUTTON_DOWN -> {
                if (!switchOn) return 0
                if (!link) return NO_LINK
                held = true
                holdDone = false
                downAt = now
                return 0
            }

            Event.BUTTON_UP -> {
                if (!held) return 0
                held = false
                return if (holdDone) 0 else tap(now)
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
        const val HOLD_MS = 3000        // the talk button held this long pauses, or carries on
        const val HINT_MS = 3000        // how long a tap's hint stays up

        // The words, for a Radio to show. Your turn's seconds are TakingTurns.window's.
        const val PAUSED_WORDS = "Paused. Hold for 3 seconds to carry on"
        const val TAP_HINT_WORDS = "Just talk. Hold for 3 seconds to pause"
        const val YOUR_TURN_WORDS = "Your turn: go ahead"

        // The actions, numbered so that ascending bit order is the order to carry them out. There
        // is no squelch chirp and no busy tone for an open Turn: nobody pressed anything. The
        // chirps and the busy tone below are a tap's, into the Line.
        const val SHOW_OPEN = 1 shl 0        // the red light steady, or the red OPEN band
        const val SEND_OPEN_ON = 1 shl 1     // {"t":"open","on":true}
        const val SEND_FLOOR = 1 shl 2
        const val START_CAPTURE = 1 shl 3    // the VAD's Pre-roll Frames from the ring, then live, into the Pre-roll
        const val STOP_CAPTURE = 1 shl 4
        const val FLUSH_PREROLL = 1 shl 5    // send the Pre-roll, then every Frame live while capturing
        const val DISCARD_PREROLL = 1 shl 6  // quietly
        const val SEND_END = 1 shl 7
        const val SEND_OPEN_OFF = 1 shl 8    // {"t":"open","on":false}
        const val SHOW_PAUSED = 1 shl 9      // the light out, PAUSED, PAUSED_WORDS
        const val SHOW_CLOSED = 1 shl 10     // the light out, the band gone
        const val NO_RECEIPT = 1 shl 11      // say it stayed closed: the service didn't answer
        const val CHIME_OPEN = 1 shl 12      // rising chime, or "Channel open to family. Everyone on this channel can hear you"
        const val CHIME_CLOSED = 1 shl 13    // falling chime, or "Channel closed"
        const val RESET_VAD = 1 shl 14       // VoiceActivity.reset(): it starts hearing again, fresh
        const val NO_LINK = 1 shl 15         // the button went nowhere: the no-connection buzz
        const val FLOOR_LINE = 1 shl 16      // only with SEND_FLOOR: it is {"t":"floor","line":true}
        const val IN_LINE_TONE = 1 shl 17    // the in-line tone, one soft tick
        const val CHIRP_TWICE = 1 shl 18     // your turn: the squelch chirp twice, 120 ms apart
        const val MISSED_TURN = 1 shl 19     // "Missed your turn" for 5 s, no sound
        const val TAP_HINT = 1 shl 20        // TAP_HINT_WORDS for 3 s, no sound
        const val PAUSED_HINT = 1 shl 21     // PAUSED_WORDS for 3 s, no sound
        const val BUSY = 1 shl 22            // the tap's `floor` was `denied`: the busy tone and WAIT

        /** True once [now] has reached [t], with the clock wrapping. */
        private fun reached(now: Int, t: Int) = now - t >= 0
    }
}
