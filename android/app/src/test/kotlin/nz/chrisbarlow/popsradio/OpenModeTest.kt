package nz.chrisbarlow.popsradio

import nz.chrisbarlow.popsradio.OpenMode.Companion.AFTER_PLAY_MS
import nz.chrisbarlow.popsradio.OpenMode.Companion.BUSY
import nz.chrisbarlow.popsradio.OpenMode.Companion.CHIRP_TWICE
import nz.chrisbarlow.popsradio.OpenMode.Companion.FLOOR_LINE
import nz.chrisbarlow.popsradio.OpenMode.Companion.HOLD_MS
import nz.chrisbarlow.popsradio.OpenMode.Companion.IN_LINE_TONE
import nz.chrisbarlow.popsradio.OpenMode.Companion.MISSED_TURN
import nz.chrisbarlow.popsradio.OpenMode.Companion.PAUSED_HINT
import nz.chrisbarlow.popsradio.OpenMode.Companion.TAP_HINT
import nz.chrisbarlow.popsradio.OpenMode.Companion.CHIME_CLOSED
import nz.chrisbarlow.popsradio.OpenMode.Companion.CHIME_OPEN
import nz.chrisbarlow.popsradio.OpenMode.Companion.DISCARD_PREROLL
import nz.chrisbarlow.popsradio.OpenMode.Companion.FLUSH_PREROLL
import nz.chrisbarlow.popsradio.OpenMode.Companion.NO_LINK
import nz.chrisbarlow.popsradio.OpenMode.Companion.NO_RECEIPT
import nz.chrisbarlow.popsradio.OpenMode.Companion.PLAYED_MAX_MS
import nz.chrisbarlow.popsradio.OpenMode.Companion.QUIET_MS
import nz.chrisbarlow.popsradio.OpenMode.Companion.RECEIPT_MS
import nz.chrisbarlow.popsradio.OpenMode.Companion.RESET_VAD
import nz.chrisbarlow.popsradio.OpenMode.Companion.RETAKE_MS
import nz.chrisbarlow.popsradio.OpenMode.Companion.SEND_END
import nz.chrisbarlow.popsradio.OpenMode.Companion.SEND_FLOOR
import nz.chrisbarlow.popsradio.OpenMode.Companion.SEND_OPEN_OFF
import nz.chrisbarlow.popsradio.OpenMode.Companion.SEND_OPEN_ON
import nz.chrisbarlow.popsradio.OpenMode.Companion.SHOW_CLOSED
import nz.chrisbarlow.popsradio.OpenMode.Companion.SHOW_OPEN
import nz.chrisbarlow.popsradio.OpenMode.Companion.SHOW_PAUSED
import nz.chrisbarlow.popsradio.OpenMode.Companion.START_CAPTURE
import nz.chrisbarlow.popsradio.OpenMode.Companion.STOP_CAPTURE
import nz.chrisbarlow.popsradio.OpenMode.Companion.TURN_END_MS
import nz.chrisbarlow.popsradio.OpenMode.Event
import nz.chrisbarlow.popsradio.OpenMode.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** core/test_open.c's tests, one for one, and the phone's notification and headset press ([Event.BUTTON]). */
class OpenModeTest {
    /** The clock, as an unsigned 32-bit count of milliseconds, as core's is: it wraps. */
    private var now = 0L

    private var o = OpenMode()

    private fun ev(e: Event) = o.event(e, now)
    private fun tick(ms: Int): Int {
        now = (now + ms) and 0xFFFFFFFFL
        return o.event(Event.TICK, now)
    }

    /** A tap: down, and let go at once. Returns what the release does. */
    private fun tap(): Int {
        assertEquals(0, ev(Event.BUTTON_DOWN))
        return ev(Event.BUTTON_UP)
    }

    /** Held for 3 s, the hold filling as it goes. Returns what 3 s does; the release does nothing. */
    private fun hold(): Int {
        assertEquals(0, ev(Event.BUTTON_DOWN))
        assertEquals(0, o.holdMs(now))
        tick(1000)
        assertEquals(1000, o.holdMs(now))
        tick(HOLD_MS - 1001)
        assertEquals(HOLD_MS - 1, o.holdMs(now))
        val acts = tick(1)
        assertEquals(0, o.holdMs(now)) // done: nothing more to fill
        assertEquals(0, ev(Event.BUTTON_UP))
        return acts
    }

    /** Switched on, on the Channel, receipt in, announcement played: LISTENING. */
    private fun listening() {
        o = OpenMode()
        ev(Event.LINK_UP)
        assertEquals(SHOW_OPEN or SEND_OPEN_ON, ev(Event.SWITCH_ON))
        assertEquals(CHIME_OPEN, ev(Event.RECEIPT))
        ev(Event.PLAYED)
        assertEquals(RESET_VAD, tick(AFTER_PLAY_MS))
        assertEquals(State.LISTENING, o.state)
    }

    /** LISTENING, then speech and the grant: TALKING. */
    private fun talking() {
        listening()
        assertEquals(SEND_FLOOR or START_CAPTURE, ev(Event.SPEECH_STARTED))
        assertEquals(FLUSH_PREROLL, ev(Event.GRANTED))
        assertEquals(State.TALKING, o.state)
    }

    @Test fun nothingOpensItButTheSwitch() {
        assertTrue(o.state == State.CLOSED && !o.hearing && !o.showing)
        // Nothing received, and no time passing, sends `open` on while the switch is at PUSH.
        val e = listOf(
            Event.LINK_UP, Event.RECEIPT, Event.SPEECH_STARTED, Event.GRANTED, Event.DENIED,
            Event.OTHER_TALKING, Event.OTHER_END, Event.END_MINE, Event.PLAYED, Event.BUTTON,
            Event.BUTTON_DOWN, Event.BUTTON_UP, Event.IN_LINE, Event.NEXT_IN_LINE, Event.YOUR_TURN,
            Event.WINDOW_PASSED, Event.NOT_IN_LINE,
            Event.SPEECH_ENDED, Event.LINK_DOWN, Event.LINK_UP, Event.SWITCH_OFF,
        )
        for (x in e) assertEquals(x.name, 0, ev(x))
        assertEquals(0, tick(QUIET_MS))
        assertEquals(State.CLOSED, o.state)
        // Switched on off the Channel: nothing yet; joining sends it.
        ev(Event.LINK_DOWN)
        assertEquals(0, ev(Event.SWITCH_ON))
        assertEquals(State.CLOSED, o.state)
        assertEquals(SHOW_OPEN or SEND_OPEN_ON, ev(Event.LINK_UP))
        assertEquals(State.WAITING, o.state)
    }

    @Test fun listeningOnlyAfterTheReceipt() {
        ev(Event.LINK_UP)
        // Red light first, then `open` on, in that order of bits.
        assertTrue(SHOW_OPEN < SEND_OPEN_ON)
        assertEquals(SHOW_OPEN or SEND_OPEN_ON, ev(Event.SWITCH_ON))
        assertTrue(o.state == State.WAITING && o.showing && !o.hearing)
        assertEquals(0, ev(Event.SPEECH_STARTED))
        assertEquals(0, ev(Event.SWITCH_ON)) // already on
        // The receipt: announce it, and hear nothing until the announcement has played and 300 ms.
        assertEquals(CHIME_OPEN, ev(Event.RECEIPT))
        assertTrue(o.state == State.MUTED && !o.hearing)
        assertEquals(0, ev(Event.RECEIPT)) // a repeat changes nothing
        assertEquals(0, tick(1000)); assertEquals(State.MUTED, o.state)
        assertEquals(0, ev(Event.PLAYED))
        assertEquals(0, tick(AFTER_PLAY_MS - 1)); assertEquals(State.MUTED, o.state)
        assertEquals(RESET_VAD, tick(1))
        assertTrue(o.state == State.LISTENING && o.hearing && o.showing)
    }

    @Test fun theReceiptTimeout() {
        ev(Event.LINK_UP)
        ev(Event.SWITCH_ON)
        assertEquals(0, tick(RECEIPT_MS - 1)); assertEquals(State.WAITING, o.state)
        assertEquals(SEND_OPEN_OFF or SHOW_CLOSED or NO_RECEIPT, tick(1))
        assertTrue(o.state == State.CLOSED && !o.showing)
        // A receipt that comes late doesn't open it.
        assertEquals(0, ev(Event.RECEIPT)); assertEquals(State.CLOSED, o.state)
        // The person can try again with the button, the switch still at OPEN: a tap, or a 3 s hold.
        assertEquals(SHOW_OPEN or SEND_OPEN_ON, tap())
        assertEquals(State.WAITING, o.state)
        tick(RECEIPT_MS)
        assertEquals(State.CLOSED, o.state)
        assertEquals(SHOW_OPEN or SEND_OPEN_ON, hold())
        assertEquals(State.WAITING, o.state)
    }

    @Test fun anOpenTurn() {
        listening()
        // Speech asks for the Floor; the VAD's Pre-roll goes into the Pre-roll. No chirp on the grant.
        assertEquals(SEND_FLOOR or START_CAPTURE, ev(Event.SPEECH_STARTED))
        assertTrue(o.state == State.ASKING && o.hearing)
        assertEquals(0, ev(Event.SPEECH_STARTED))
        assertEquals(FLUSH_PREROLL, ev(Event.GRANTED))
        assertTrue(o.state == State.TALKING && o.hearing)
        assertEquals(0, ev(Event.GRANTED))
        // The speech ends: `end`, then 2 s before it can ask again.
        assertEquals(0, tick(5000))
        assertEquals(STOP_CAPTURE or SEND_END, ev(Event.SPEECH_ENDED))
        assertTrue(o.state == State.MUTED && !o.hearing)
        assertEquals(0, ev(Event.SPEECH_STARTED))
        assertEquals(0, ev(Event.END_MINE)) // the service's `end` back for it
        assertEquals(0, tick(RETAKE_MS - 1)); assertEquals(State.MUTED, o.state)
        assertEquals(RESET_VAD, tick(1)); assertEquals(State.LISTENING, o.state)
        assertEquals(SEND_FLOOR or START_CAPTURE, ev(Event.SPEECH_STARTED))
    }

    @Test fun endBefore30Seconds() {
        talking()
        assertEquals(0, tick(TURN_END_MS - 1)); assertEquals(State.TALKING, o.state)
        assertTrue(TURN_END_MS < 30000)
        assertEquals(STOP_CAPTURE or SEND_END, tick(1))
        assertEquals(State.MUTED, o.state)
        // The speech carrying on is not heard for 2 s, then is heard afresh.
        assertEquals(0, ev(Event.SPEECH_ENDED))
        assertEquals(RESET_VAD, tick(RETAKE_MS)); assertEquals(State.LISTENING, o.state)
    }

    @Test fun theServiceEndsItAndYield() {
        // The service's `limit` or `silence`: stop, quietly, and wait 2 s.
        talking()
        assertEquals(STOP_CAPTURE, ev(Event.END_MINE))
        assertEquals(State.MUTED, o.state)
        assertEquals(RESET_VAD, tick(TURN_END_MS)) // no `end` of its own later
        assertEquals(State.LISTENING, o.state)

        // `yield`: a pressed button beat it. Nothing plays; the presser's Turn mutes it.
        talking()
        assertEquals(STOP_CAPTURE, ev(Event.END_MINE))
        assertEquals(0, ev(Event.OTHER_TALKING)); assertEquals(State.MUTED, o.state)
        assertEquals(0, tick(RETAKE_MS * 5)); assertEquals(State.MUTED, o.state) // still playing it
        assertEquals(0, ev(Event.OTHER_END))
        assertEquals(0, ev(Event.PLAYED))
        assertEquals(RESET_VAD, tick(AFTER_PLAY_MS)); assertEquals(State.LISTENING, o.state)
    }

    @Test fun deniedQuietly() {
        listening()
        ev(Event.SPEECH_STARTED)
        // No busy tone: discard the Pre-roll and listen again.
        assertEquals(STOP_CAPTURE or DISCARD_PREROLL, ev(Event.DENIED))
        assertEquals(State.LISTENING, o.state)
        assertEquals(0, ev(Event.DENIED))
        // Denied because another's Turn started first: muted for it.
        ev(Event.SPEECH_STARTED)
        assertEquals(0, ev(Event.OTHER_TALKING)); assertEquals(State.ASKING, o.state)
        assertEquals(STOP_CAPTURE or DISCARD_PREROLL, ev(Event.DENIED))
        assertEquals(State.MUTED, o.state)
    }

    @Test fun speechEndsBeforeTheGrant() {
        listening()
        ev(Event.SPEECH_STARTED)
        // Keep the Pre-roll; send it and `end` if granted.
        assertEquals(STOP_CAPTURE, ev(Event.SPEECH_ENDED))
        assertEquals(State.ASKING, o.state)
        assertEquals(FLUSH_PREROLL or SEND_END, ev(Event.GRANTED))
        assertEquals(State.MUTED, o.state)
        assertEquals(RESET_VAD, tick(RETAKE_MS))
        // Or denied: capture has already stopped.
        ev(Event.SPEECH_STARTED)
        ev(Event.SPEECH_ENDED)
        assertEquals(DISCARD_PREROLL, ev(Event.DENIED))
        assertEquals(State.LISTENING, o.state)
    }

    @Test fun nothingHeardWhilePlaying() {
        listening()
        assertEquals(0, ev(Event.OTHER_TALKING))
        assertTrue(o.state == State.MUTED && !o.hearing && o.showing)
        assertEquals(0, ev(Event.SPEECH_STARTED))
        // A gap in the playout mid-Turn is not the end of it.
        assertEquals(0, ev(Event.PLAYED))
        assertEquals(0, tick(1000)); assertEquals(State.MUTED, o.state)
        // The Turn ends; the roger tail plays; 300 ms after the speaker goes quiet it hears again.
        assertEquals(0, ev(Event.OTHER_END))
        assertEquals(0, tick(400)); assertEquals(State.MUTED, o.state)
        assertEquals(0, ev(Event.PLAYED))
        assertEquals(0, tick(AFTER_PLAY_MS - 1)); assertEquals(State.MUTED, o.state)
        assertEquals(RESET_VAD, tick(1)); assertEquals(State.LISTENING, o.state)
        // A Radio that never says PLAYED still hears again, PLAYED_MAX_MS after the end.
        ev(Event.OTHER_TALKING)
        ev(Event.OTHER_END)
        assertEquals(0, tick(PLAYED_MAX_MS - 1)); assertEquals(State.MUTED, o.state)
        assertEquals(0, tick(1))
        assertEquals(RESET_VAD, tick(AFTER_PLAY_MS)); assertEquals(State.LISTENING, o.state)
    }

    @Test fun a3SecondHoldPausesAndResumes() {
        val pause = SEND_OPEN_OFF or SHOW_PAUSED
        listening()
        // At 3 s, not on the release.
        assertEquals(pause, hold())
        assertTrue(o.state == State.PAUSED && !o.showing && !o.hearing)
        assertEquals(0, ev(Event.SPEECH_STARTED))
        assertEquals(0, tick(QUIET_MS * 2))
        // Resuming goes open again: the receipt and the announcement before it listens.
        assertEquals(SHOW_OPEN or SEND_OPEN_ON, hold())
        assertEquals(State.WAITING, o.state)
        assertEquals(CHIME_OPEN, ev(Event.RECEIPT))

        // While talking: `end`, then `open` off.
        talking()
        assertEquals(STOP_CAPTURE or SEND_END or pause, hold())
        assertEquals(0, ev(Event.END_MINE)); assertEquals(State.PAUSED, o.state)

        // While asking: the service ends a grant that crosses `open` off; this Radio ignores it.
        listening()
        ev(Event.SPEECH_STARTED)
        assertEquals(STOP_CAPTURE or DISCARD_PREROLL or pause, hold())
        assertEquals(0, ev(Event.GRANTED)); assertEquals(0, ev(Event.END_MINE))
        assertEquals(State.PAUSED, o.state)

        // While waiting for the receipt, or muted.
        o = OpenMode()
        ev(Event.LINK_UP)
        ev(Event.SWITCH_ON)
        assertEquals(pause, hold())
        assertEquals(0, ev(Event.RECEIPT)); assertEquals(State.PAUSED, o.state)
        assertEquals(0, tick(RECEIPT_MS))
        listening()
        ev(Event.OTHER_TALKING)
        assertEquals(pause, hold())
        // Resumed while another's Turn plays: muted once the receipt comes.
        hold()
        ev(Event.RECEIPT)
        ev(Event.PLAYED) // the playout's gap, not the end
        assertEquals(0, tick(PLAYED_MAX_MS * 2)); assertEquals(State.MUTED, o.state)
        ev(Event.OTHER_END)
        ev(Event.PLAYED)
        assertEquals(RESET_VAD, tick(AFTER_PLAY_MS))

        // Held on past 3 s: one pause, not a pause and a resume.
        listening()
        ev(Event.BUTTON_DOWN)
        assertEquals(pause, tick(HOLD_MS))
        assertEquals(0, tick(HOLD_MS * 3)); assertEquals(State.PAUSED, o.state)
        assertEquals(0, ev(Event.BUTTON_UP)); assertEquals(State.PAUSED, o.state)
    }

    @Test fun aReleaseAt2Point9SecondsDoesNotPause() {
        listening()
        assertEquals(0, ev(Event.BUTTON_DOWN))
        assertEquals(0, tick(2900))
        assertEquals(2900, o.holdMs(now))
        // Let go at 2.9 s: cancelled, and the tap's hint, since it does nothing else here.
        assertEquals(TAP_HINT, ev(Event.BUTTON_UP))
        assertEquals(0, o.holdMs(now))
        assertEquals(0, tick(HOLD_MS)); assertEquals(State.LISTENING, o.state)
        // Paused, the same: a release at 2.9 s doesn't carry on.
        hold()
        ev(Event.BUTTON_DOWN)
        tick(2900)
        assertEquals(PAUSED_HINT, ev(Event.BUTTON_UP)); assertEquals(State.PAUSED, o.state)
        assertEquals(0, tick(HOLD_MS)); assertEquals(State.PAUSED, o.state)
        // A hold cut short by the link or the switch does nothing at 3 s, and its release nothing.
        listening()
        ev(Event.BUTTON_DOWN)
        ev(Event.LINK_DOWN)
        assertEquals(0, tick(HOLD_MS)); assertEquals(0, ev(Event.BUTTON_UP))
        listening()
        ev(Event.BUTTON_DOWN)
        ev(Event.SWITCH_OFF)
        assertEquals(0, tick(HOLD_MS)); assertEquals(0, ev(Event.BUTTON_UP))
        assertEquals(State.CLOSED, o.state)
    }

    @Test fun aTapsHint() {
        // Break in: no Line, whoever talks.
        listening()
        assertEquals(TAP_HINT, tap()); assertEquals(State.LISTENING, o.state)
        ev(Event.OTHER_TALKING)
        assertEquals(TAP_HINT, tap()); assertTrue(o.state == State.MUTED && !o.inLine)
        // Line up, nobody talking.
        listening()
        o.lineUp = true
        assertEquals(TAP_HINT, tap()); assertFalse(o.inLine)
        // In its own Turn, or waiting for the receipt.
        talking()
        assertEquals(TAP_HINT, tap()); assertEquals(State.TALKING, o.state)
        o = OpenMode()
        ev(Event.LINK_UP)
        ev(Event.SWITCH_ON)
        assertEquals(TAP_HINT, tap()); assertEquals(State.WAITING, o.state)
        // Paused: the paused words, and nothing starts.
        listening()
        hold()
        assertEquals(PAUSED_HINT, tap()); assertEquals(State.PAUSED, o.state)
        // Off the Channel, the buzz on the press.
        ev(Event.LINK_DOWN)
        assertEquals(NO_LINK, ev(Event.BUTTON_DOWN))
        assertEquals(0, ev(Event.BUTTON_UP))
    }

    /** Open on a Line up Channel, another Member talking. */
    private fun lineUpWhileAnotherTalks() {
        listening()
        o.lineUp = true
        ev(Event.OTHER_TALKING)
        assertEquals(State.MUTED, o.state)
    }

    /** ... and tapped into the Line, its place come back. */
    private fun inTheLine(place: Event) {
        lineUpWhileAnotherTalks()
        assertEquals(SEND_FLOOR or FLOOR_LINE, tap())
        assertEquals(IN_LINE_TONE, ev(place))
    }

    @Test fun aTapJoinsAndLeavesTheLine() {
        lineUpWhileAnotherTalks()
        // On the release, not the press. No capture.
        assertEquals(0, ev(Event.BUTTON_DOWN))
        assertEquals(SEND_FLOOR or FLOOR_LINE, ev(Event.BUTTON_UP))
        assertTrue(o.inLine && o.state == State.MUTED && o.showing)
        // A `line` sent before its `floor` arrived means nothing.
        assertEquals(0, ev(Event.NOT_IN_LINE)); assertTrue(o.inLine)
        // Its place: the soft tick once.
        assertEquals(IN_LINE_TONE, ev(Event.IN_LINE))
        assertEquals(0, ev(Event.NEXT_IN_LINE)); assertTrue(o.next)
        // Another tap leaves, quietly.
        assertEquals(SEND_END, tap()); assertFalse(o.inLine)
        assertEquals(0, ev(Event.NOT_IN_LINE))
        assertEquals(0, ev(Event.IN_LINE)) // not joined: nothing
        // And again joins.
        assertEquals(SEND_FLOOR or FLOOR_LINE, tap()); assertTrue(o.inLine)

        // Taken out of the Line by the service, once in it.
        inTheLine(Event.IN_LINE)
        assertEquals(0, ev(Event.NOT_IN_LINE)); assertFalse(o.inLine)
        assertEquals(SEND_FLOOR or FLOOR_LINE, tap())

        // A full Line, or a service that predates it: `denied`, the busy tone and WAIT.
        lineUpWhileAnotherTalks()
        tap()
        assertEquals(BUSY, ev(Event.DENIED)); assertTrue(!o.inLine && o.state == State.MUTED)

        // A 3 s hold never lines it up first, and in the Line pauses with `end` before `open` off.
        lineUpWhileAnotherTalks()
        assertEquals(SEND_OPEN_OFF or SHOW_PAUSED, hold())
        inTheLine(Event.IN_LINE)
        assertEquals(SEND_END or SEND_OPEN_OFF or SHOW_PAUSED, hold())
        assertTrue(!o.inLine && o.state == State.PAUSED)
        // Switched to PUSH in the Line: `end` too. Off the Channel: nothing to send.
        inTheLine(Event.IN_LINE)
        assertEquals(SEND_END or SEND_OPEN_OFF or SHOW_CLOSED or CHIME_CLOSED, ev(Event.SWITCH_OFF))
        inTheLine(Event.IN_LINE)
        assertEquals(SHOW_CLOSED, ev(Event.LINK_DOWN)); assertFalse(o.inLine)
    }

    @Test fun noVoiceFloorInTheLine() {
        inTheLine(Event.IN_LINE) // 2nd: another is granted next
        ev(Event.OTHER_END)
        ev(Event.PLAYED)
        assertEquals(RESET_VAD, tick(AFTER_PLAY_MS)); assertEquals(State.LISTENING, o.state)
        // Its person speaks: no `floor`, no capture.
        assertEquals(0, ev(Event.SPEECH_STARTED)); assertEquals(State.LISTENING, o.state)
        assertEquals(0, ev(Event.SPEECH_ENDED))
        // The next Turn mutes it as ever; once out of the Line, its voice asks again.
        ev(Event.OTHER_TALKING)
        assertEquals(SEND_END, tap())
        ev(Event.OTHER_END)
        ev(Event.PLAYED)
        tick(AFTER_PLAY_MS)
        assertEquals(SEND_FLOOR or START_CAPTURE, ev(Event.SPEECH_STARTED))
    }

    /** In the Line and next; the Turn before ends and this Radio is granted with `within`. */
    private fun grantedFromTheLine() {
        inTheLine(Event.NEXT_IN_LINE)
        assertEquals(0, ev(Event.OTHER_END))
        // Two chirps; deaf while they play and 300 ms after.
        assertEquals(CHIRP_TWICE, ev(Event.YOUR_TURN))
        assertTrue(!o.inLine && o.state == State.MUTED && !o.hearing && o.showing)
        assertEquals(0, ev(Event.NOT_IN_LINE)) // the `line` after `granted`
        assertEquals(0, ev(Event.SPEECH_STARTED))
        assertEquals(0, tick(500))
        ev(Event.PLAYED)
        assertEquals(0, tick(AFTER_PLAY_MS - 1)); assertFalse(o.hearing)
        assertEquals(RESET_VAD, tick(1))
        assertTrue(o.state == State.YOUR_TURN && o.hearing && o.showing)
    }

    @Test fun aTurnFromTheLine() {
        grantedFromTheLine()
        val grantedAt = now - 500 - AFTER_PLAY_MS
        assertEquals(0, tick(1000)); assertEquals(State.YOUR_TURN, o.state)
        // Speech starts the open Turn: the ring as Pre-roll, then live. No `floor`: it has the Floor.
        assertEquals(START_CAPTURE or FLUSH_PREROLL, ev(Event.SPEECH_STARTED))
        assertTrue(o.state == State.TALKING && !o.yourTurn)
        // It ends as any open Turn: 29 s from `granted` at most.
        assertEquals(0, tick((grantedAt + TURN_END_MS - 1 - now).toInt()))
        assertEquals(STOP_CAPTURE or SEND_END, tick(1)); assertEquals(State.MUTED, o.state)
        assertEquals(RESET_VAD, tick(RETAKE_MS)); assertEquals(State.LISTENING, o.state)

        // Or by its speech ending.
        grantedFromTheLine()
        ev(Event.SPEECH_STARTED)
        assertEquals(STOP_CAPTURE or SEND_END, ev(Event.SPEECH_ENDED))
        assertEquals(State.MUTED, o.state)

        // Paused in its turn: `end` before `open` off.
        grantedFromTheLine()
        assertEquals(SEND_END or SEND_OPEN_OFF or SHOW_PAUSED, hold())
        assertFalse(o.yourTurn); assertEquals(0, ev(Event.END_MINE))
        // A tap in its turn gives it up.
        grantedFromTheLine()
        assertEquals(SEND_END, tap()); assertTrue(o.state == State.LISTENING && !o.yourTurn)
        assertEquals(0, ev(Event.END_MINE))
    }

    @Test fun aTurnFromTheLineMissed() {
        // The service's `end`, `silence`: "Missed your turn", nothing sent, and out of the Line.
        grantedFromTheLine()
        assertEquals(0, tick(4000))
        assertEquals(MISSED_TURN, ev(Event.END_MINE))
        assertTrue(o.state == State.LISTENING && !o.yourTurn && !o.inLine)
        // Its voice is its own again: the Floor is free.
        assertEquals(SEND_FLOOR or START_CAPTURE, ev(Event.SPEECH_STARTED))

        // Or its own count first; the service's `end` after it changes nothing.
        grantedFromTheLine()
        assertEquals(MISSED_TURN, ev(Event.WINDOW_PASSED)); assertEquals(State.LISTENING, o.state)
        assertEquals(0, ev(Event.END_MINE)); assertEquals(0, ev(Event.WINDOW_PASSED))

        // Missed while its chirps still play.
        inTheLine(Event.NEXT_IN_LINE)
        ev(Event.OTHER_END)
        ev(Event.YOUR_TURN)
        assertEquals(MISSED_TURN, ev(Event.END_MINE)); assertEquals(State.MUTED, o.state)
        ev(Event.PLAYED)
        assertEquals(RESET_VAD, tick(AFTER_PLAY_MS)); assertEquals(State.LISTENING, o.state)

        // A service with no `within`: granted from the Line, it gives the Turn up at once.
        inTheLine(Event.NEXT_IN_LINE)
        ev(Event.OTHER_END)
        assertEquals(SEND_END or MISSED_TURN, ev(Event.GRANTED))
        assertTrue(!o.inLine && o.state == State.MUTED)

        // `within` with no tap: not from this Radio's Line, so nothing.
        listening()
        assertEquals(0, ev(Event.YOUR_TURN)); assertEquals(State.LISTENING, o.state)
    }

    /** The phone's notification and headset press: RFC 0012's press, which pauses or carries on at once. */
    @Test fun aSinglePressPausesAndResumes() {
        listening()
        assertEquals(SEND_OPEN_OFF or SHOW_PAUSED, ev(Event.BUTTON))
        assertTrue(o.state == State.PAUSED && !o.showing && !o.hearing)
        assertEquals(0, ev(Event.SPEECH_STARTED))
        assertEquals(0, tick(QUIET_MS * 2))
        // Resuming goes open again: the receipt and the announcement before it listens.
        assertEquals(SHOW_OPEN or SEND_OPEN_ON, ev(Event.BUTTON))
        assertEquals(State.WAITING, o.state)
        assertEquals(CHIME_OPEN, ev(Event.RECEIPT))

        // While talking: `end`, then `open` off.
        talking()
        assertEquals(STOP_CAPTURE or SEND_END or SEND_OPEN_OFF or SHOW_PAUSED, ev(Event.BUTTON))
        assertEquals(0, ev(Event.END_MINE)); assertEquals(State.PAUSED, o.state)

        // While asking: the service ends a grant that crosses `open` off; this Radio ignores it.
        listening()
        ev(Event.SPEECH_STARTED)
        assertEquals(STOP_CAPTURE or DISCARD_PREROLL or SEND_OPEN_OFF or SHOW_PAUSED, ev(Event.BUTTON))
        assertEquals(0, ev(Event.GRANTED))
        assertEquals(0, ev(Event.END_MINE))
        assertEquals(State.PAUSED, o.state)

        // While waiting for the receipt, or muted.
        o = OpenMode()
        ev(Event.LINK_UP)
        ev(Event.SWITCH_ON)
        assertEquals(SEND_OPEN_OFF or SHOW_PAUSED, ev(Event.BUTTON))
        assertEquals(0, ev(Event.RECEIPT)); assertEquals(State.PAUSED, o.state)
        assertEquals(0, tick(RECEIPT_MS))
        listening()
        ev(Event.OTHER_TALKING)
        assertEquals(SEND_OPEN_OFF or SHOW_PAUSED, ev(Event.BUTTON))
        // Resumed while another's Turn plays: muted once the receipt comes.
        ev(Event.BUTTON)
        ev(Event.RECEIPT)
        ev(Event.PLAYED) // the playout's gap, not the end
        assertEquals(0, tick(PLAYED_MAX_MS * 2)); assertEquals(State.MUTED, o.state)
        ev(Event.OTHER_END)
        ev(Event.PLAYED)
        assertEquals(RESET_VAD, tick(AFTER_PLAY_MS))
    }

    @Test fun theQuietPause() {
        val pause = SEND_OPEN_OFF or SHOW_PAUSED
        // 10 minutes from going open with no Turn.
        listening()
        assertEquals(0, tick(QUIET_MS - AFTER_PLAY_MS - 1))
        assertEquals(pause, tick(1)); assertEquals(State.PAUSED, o.state)

        // Another Member's Turn counts, from its end.
        listening()
        tick(QUIET_MS - 5000)
        ev(Event.OTHER_TALKING)
        assertEquals(0, tick(30000)) // never during a Turn
        ev(Event.OTHER_END)
        ev(Event.PLAYED)
        assertEquals(RESET_VAD, tick(QUIET_MS - 1))
        assertEquals(pause, tick(1))

        // Its own Turn counts, from its end.
        talking()
        tick(20000)
        ev(Event.SPEECH_ENDED)
        assertEquals(RESET_VAD, tick(QUIET_MS - 1))
        assertEquals(pause, tick(1))
    }

    @Test fun aDroppedLinkCloses() {
        // Talking: stop, show closed; nothing to send without a link.
        talking()
        assertEquals(STOP_CAPTURE or SHOW_CLOSED, ev(Event.LINK_DOWN))
        assertTrue(o.state == State.CLOSED && !o.showing)
        assertEquals(NO_LINK, ev(Event.BUTTON_DOWN))
        ev(Event.BUTTON_UP)
        assertEquals(NO_LINK, ev(Event.BUTTON)) // a single press, the same
        assertEquals(0, tick(QUIET_MS))
        // Rejoined with the switch at OPEN: open again, through the receipt.
        assertEquals(SHOW_OPEN or SEND_OPEN_ON, ev(Event.LINK_UP))
        assertEquals(CHIME_OPEN, ev(Event.RECEIPT))

        // Asking, waiting or muted.
        listening()
        ev(Event.SPEECH_STARTED)
        assertEquals(STOP_CAPTURE or DISCARD_PREROLL or SHOW_CLOSED, ev(Event.LINK_DOWN))
        ev(Event.LINK_UP)
        assertEquals(SHOW_CLOSED, ev(Event.LINK_DOWN))
        assertEquals(0, tick(RECEIPT_MS))
        ev(Event.LINK_UP)
        ev(Event.RECEIPT)
        ev(Event.OTHER_TALKING)
        assertEquals(SHOW_CLOSED, ev(Event.LINK_DOWN))
        // Another's Turn doesn't outlive the link.
        ev(Event.LINK_UP)
        ev(Event.RECEIPT)
        ev(Event.PLAYED)
        assertEquals(RESET_VAD, tick(AFTER_PLAY_MS))

        // Paused: it stays paused through the drop and the rejoin.
        listening()
        hold()
        assertEquals(0, ev(Event.LINK_DOWN))
        assertEquals(0, ev(Event.LINK_UP)); assertEquals(State.PAUSED, o.state)
        ev(Event.LINK_DOWN)
        assertEquals(NO_LINK, ev(Event.BUTTON_DOWN)); assertEquals(State.PAUSED, o.state)
        assertEquals(0, tick(HOLD_MS)); assertEquals(0, ev(Event.BUTTON_UP))

        // Switched to PUSH while off the Channel: the rejoin doesn't open it.
        talking()
        ev(Event.LINK_DOWN)
        assertEquals(0, ev(Event.SWITCH_OFF))
        assertEquals(0, ev(Event.LINK_UP)); assertEquals(State.CLOSED, o.state)
    }

    @Test fun switchedToPush() {
        val closed = SEND_OPEN_OFF or SHOW_CLOSED or CHIME_CLOSED
        listening()
        assertEquals(closed, ev(Event.SWITCH_OFF))
        assertTrue(o.state == State.CLOSED && !o.showing)
        assertEquals(0, ev(Event.SWITCH_OFF))
        assertEquals(0, ev(Event.BUTTON_DOWN)) // the button is push-to-talk's again
        assertEquals(0, tick(HOLD_MS)); assertEquals(0, ev(Event.BUTTON_UP))
        assertEquals(0, ev(Event.BUTTON))

        talking()
        assertEquals(STOP_CAPTURE or SEND_END or closed, ev(Event.SWITCH_OFF))
        listening()
        ev(Event.SPEECH_STARTED)
        assertEquals(STOP_CAPTURE or DISCARD_PREROLL or closed, ev(Event.SWITCH_OFF))
        listening()
        ev(Event.OTHER_TALKING)
        assertEquals(closed, ev(Event.SWITCH_OFF))

        // Waiting: it never said it was open, so no chime.
        o = OpenMode()
        ev(Event.LINK_UP)
        ev(Event.SWITCH_ON)
        assertEquals(SEND_OPEN_OFF or SHOW_CLOSED, ev(Event.SWITCH_OFF))
        // Paused: `open` off has gone already.
        listening()
        hold()
        assertEquals(SHOW_CLOSED, ev(Event.SWITCH_OFF)); assertEquals(State.CLOSED, o.state)
        // And switched back to OPEN after a pause: open, not paused.
        assertEquals(SHOW_OPEN or SEND_OPEN_ON, ev(Event.SWITCH_ON))
    }

    @Test fun theClockWraps() {
        now = 0xFFFFFFFFL - 100
        talking()
        assertTrue(now < 1000) // went past zero on the way
        assertEquals(0, tick(TURN_END_MS - 1))
        assertEquals(STOP_CAPTURE or SEND_END, tick(1))
        now = 0xFFFFFFFFL - 1000
        listening()
        assertEquals(0, tick(QUIET_MS - AFTER_PLAY_MS - 1))
        assertEquals(SEND_OPEN_OFF or SHOW_PAUSED, tick(1))
    }

    @Test fun theClockIsAnyLongTheCallerHas() {
        // SystemClock.elapsedRealtime() past 2^32 ms (about 50 days up) keeps working.
        now = (1L shl 33) + 12345
        talking()
        assertEquals(0, o.event(Event.TICK, now + TURN_END_MS - 1))
        assertEquals(STOP_CAPTURE or SEND_END, o.event(Event.TICK, now + TURN_END_MS))
    }
}
