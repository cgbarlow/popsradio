package nz.chrisbarlow.popsradio

import nz.chrisbarlow.popsradio.OpenMode.Companion.AFTER_PLAY_MS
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

/** core/test_open.c's tests, one for one. */
class OpenModeTest {
    /** The clock, as an unsigned 32-bit count of milliseconds, as core's is: it wraps. */
    private var now = 0L

    private var o = OpenMode()

    private fun ev(e: Event) = o.event(e, now)
    private fun tick(ms: Int): Int {
        now = (now + ms) and 0xFFFFFFFFL
        return o.event(Event.TICK, now)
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
        // The person can try again with the button, the switch still at OPEN.
        assertEquals(SHOW_OPEN or SEND_OPEN_ON, ev(Event.BUTTON))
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

    @Test fun theButtonPausesAndResumes() {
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
        assertEquals(NO_LINK, ev(Event.BUTTON))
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
        ev(Event.BUTTON)
        assertEquals(0, ev(Event.LINK_DOWN))
        assertEquals(0, ev(Event.LINK_UP)); assertEquals(State.PAUSED, o.state)
        ev(Event.LINK_DOWN)
        assertEquals(NO_LINK, ev(Event.BUTTON)); assertEquals(State.PAUSED, o.state)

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
        assertEquals(0, ev(Event.BUTTON)) // the button is push-to-talk's again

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
        ev(Event.BUTTON)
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
