package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The R1's OPEN switch (#658): a touch-hold, the side button, and open Turns through the client. */
class OpenSwitchTest {
    private val did = mutableListOf<String>()
    private var hearing = false

    private val open = OpenSwitch(object : OpenSwitch.Does {
        override fun showOpen() { did += "showOpen" }
        override fun sendOpen(on: Boolean) { did += "open $on" }
        override fun startTurn(from: Long) { did += "talkDown from $from" }
        override fun stopCapture() { did += "stopCapture" }
        override fun discard() { did += "discard" }
        override fun endTurn() { did += "talkUp" }
        override fun showPaused() { did += "showPaused" }
        override fun showClosed() { did += "showClosed" }
        override fun noReceipt() { did += "noReceipt" }
        override fun announce(open: Boolean) { did += if (open) "chime open" else "chime closed" }
        override fun resetEar() { did += "resetEar" }
        override fun noLink() { did += "buzz" }
        override fun hearing(on: Boolean) { hearing = on }
    })

    private val you = 1
    private var now = 1_000L

    private fun took(): List<String> = did.toList().also { did.clear() }

    /** On the Channel, held open, receipt in, announcement played: listening. */
    private fun listening() {
        open.linkUp(now)
        open.hold(now)
        open.opened(you, true, you, now)
        now += 1_000
        open.tick(quiet = true, now)
        now += OpenMode.AFTER_PLAY_MS
        open.tick(quiet = true, now)
        took()
    }

    @Test fun aHoldShowsOpenBeforeSendingIt() {
        open.linkUp(now)
        open.hold(now)
        assertTrue(open.atOpen)
        assertEquals(listOf("showOpen", "open true"), took())
        assertEquals("OPEN · #family", open.band("family"))
        assertFalse("listening only after the receipt", hearing)
    }

    @Test fun theReceiptChimesThenListensOnceTheSpeakerIsQuiet() {
        open.linkUp(now)
        open.hold(now)
        took()
        open.opened(2, true, you, now)
        assertEquals(emptyList<String>(), took()) // another Member's open is not the receipt
        open.opened(you, true, you, now)
        assertEquals(listOf("chime open"), took())
        open.tick(quiet = false, now + 500) // the chime still playing
        assertFalse(hearing)
        open.tick(quiet = true, now + 900)
        open.tick(quiet = true, now + 900 + OpenMode.AFTER_PLAY_MS)
        assertTrue(hearing)
        assertEquals(listOf("resetEar"), took())
    }

    @Test fun noReceiptIn5sStaysClosedAndSaysSo() {
        open.linkUp(now)
        open.hold(now)
        took()
        open.tick(quiet = true, now + OpenMode.RECEIPT_MS)
        assertEquals(listOf("open false", "showClosed", "noReceipt"), took())
        assertNull(open.band("family"))
    }

    @Test fun speechTakesAnOpenTurnWithItsPreRoll() {
        listening()
        open.speechStarted(4_321, now)
        assertEquals(listOf("talkDown from 4321"), took())
        assertTrue(open.asking)
        assertTrue("an open Turn: no chirp", open.granted(now + 50))
        assertEquals(emptyList<String>(), took()) // the client sent the Pre-roll itself
        open.speechEnded(now + 2_000)
        assertEquals(listOf("stopCapture", "talkUp"), took())
    }

    @Test fun speechEndingBeforeGrantedStillEndsTheTurn() {
        listening()
        open.speechStarted(10, now)
        open.speechEnded(now + 100)
        assertEquals(listOf("talkDown from 10", "stopCapture"), took())
        assertTrue(open.granted(now + 200))
        assertEquals(listOf("talkUp"), took())
    }

    @Test fun pausedWhileAskingEndsTheTurnOnGranted() {
        listening()
        open.speechStarted(10, now)
        took()
        assertTrue(open.button(now + 10))
        assertEquals(listOf("stopCapture", "discard", "open false", "showPaused"), took())
        assertTrue(open.granted(now + 50))
        assertEquals(listOf("talkUp"), took()) // nothing kept: just `end`
    }

    @Test fun deniedIsQuiet() {
        listening()
        open.speechStarted(10, now)
        took()
        assertTrue("an open Turn: no busy tone", open.denied(now + 50))
        assertFalse(open.asking)
    }

    @Test fun aPressedTurnIsNotOpenSwitchs() {
        assertFalse(open.granted(now))
        assertFalse(open.denied(now))
    }

    @Test fun theSideButtonPausesAndResumesAndNeverTalks() {
        assertFalse("at PUSH the button talks", open.button(now))
        listening()
        assertTrue(open.button(now))
        assertEquals(listOf("open false", "showPaused"), took())
        assertEquals("PAUSED", open.band("family"))
        assertEquals("Carry on", open.buttonLabel())
        assertFalse(hearing)
        assertTrue(open.button(now + 1_000))
        assertEquals(listOf("showOpen", "open true"), took())
        assertEquals("Pause", open.buttonLabel())
    }

    @Test fun anotherHoldClosesWithTheFallingChime() {
        listening()
        open.hold(now)
        assertFalse(open.atOpen)
        assertEquals(listOf("open false", "showClosed", "chime closed"), took())
        assertNull(open.band("family"))
        assertNull(open.buttonLabel())
    }

    @Test fun closingInAnOpenTurnSendsEndFirst() {
        listening()
        open.speechStarted(10, now)
        open.granted(now + 50)
        took()
        open.close(now + 1_000)
        assertEquals(listOf("stopCapture", "talkUp", "open false", "showClosed", "chime closed"), took())
    }

    @Test fun tenQuietMinutesPause() {
        listening()
        open.tick(quiet = true, now + OpenMode.QUIET_MS)
        assertEquals(listOf("open false", "showPaused"), took())
    }

    @Test fun anotherMembersTurnDeafensItTillThePlayoutIsDone() {
        listening()
        open.otherTalking(now)
        assertFalse(hearing)
        open.otherEnd(now + 3_000)
        open.tick(quiet = false, now + 3_100) // the roger tail still playing
        open.tick(quiet = true, now + 3_400)
        assertFalse(hearing)
        open.tick(quiet = true, now + 3_400 + OpenMode.AFTER_PLAY_MS)
        assertTrue(hearing)
    }

    @Test fun aReconnectOpensAgain() {
        listening()
        open.linkDown(now)
        assertEquals(listOf("showClosed"), took())
        open.linkUp(now + 2_000)
        assertEquals(listOf("showOpen", "open true"), took())
    }

    @Test fun theButtonOffTheChannelBuzzes() {
        listening()
        open.linkDown(now)
        took()
        assertTrue(open.button(now))
        assertEquals(listOf("buzz"), took())
    }

    @Test fun closeAtPushDoesNothing() {
        open.close(now)
        assertEquals(emptyList<String>(), took())
    }

    @Test fun theWords() {
        assertEquals("Channel open to family. Everyone on this channel can hear you", OpenSwitch.openLine("family"))
        assertEquals(2_000L, OpenSwitch.HOLD_MS)
    }
}
