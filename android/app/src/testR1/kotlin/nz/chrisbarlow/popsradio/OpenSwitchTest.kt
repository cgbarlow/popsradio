package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The R1's OPEN switch (#658, #729, #696): a touch-hold, the side button, open Turns through the
 * client, and a tap into the Line.
 */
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
        override fun hint(words: String) { did += "hint $words" }
        override fun hearing(on: Boolean) { hearing = on }
        override fun lineUp() { did += "lineUp" }
        override fun leaveLine() { did += "leaveLine" }
        override fun inLineTone() { did += "tick" }
        override fun chirpTwice() { did += "chirpTwice" }
        override fun busy() { did += "busy" }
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
        assertTrue(open.down(now + 10))
        open.tick(quiet = true, now + 10 + OpenMode.HOLD_MS)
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

    /** The side button held [ms] from [at], with the 100 ms clock running, then let go; [lineUp]: the Channel is Line up. */
    private fun press(at: Long, ms: Long, lineUp: Boolean = false) {
        assertTrue(open.down(at))
        var t = at
        while (t + OpenSwitch.TICK_MS <= at + ms) { t += OpenSwitch.TICK_MS; open.tick(quiet = true, t) }
        assertTrue(open.up(at + ms, lineUp))
    }

    @Test fun atPushTheSideButtonTalks() {
        assertFalse(open.down(now))
        assertFalse(open.up(now + 100))
        assertNull(open.buttonLabel())
    }

    @Test fun theSideButtonHeld3sPausesAndAgainCarriesOn() {
        listening()
        assertEquals(OpenSwitch.HOLD_TO_PAUSE, open.buttonLabel())
        assertTrue(open.down(now))
        open.tick(quiet = true, now + 2_900)
        assertEquals("nothing yet, at 2.9 s", emptyList<String>(), took())
        assertEquals(2_900f / 3_000f, open.fill(now + 2_900), 0.001f)
        open.tick(quiet = true, now + 3_000)
        assertEquals(listOf("open false", "showPaused"), took())
        assertEquals(0f, open.fill(now + 3_000), 0f) // done: no more filling
        assertTrue(open.up(now + 3_500))
        assertEquals("letting go after the pause is not a tap", emptyList<String>(), took())
        assertEquals("PAUSED", open.band("family"))
        assertEquals(OpenSwitch.HOLD_TO_CARRY_ON, open.buttonLabel())
        assertFalse(hearing)

        press(now + 5_000, 3_000)
        assertEquals(listOf("showOpen", "open true"), took())
        assertEquals(OpenSwitch.HOLD_TO_PAUSE, open.buttonLabel())
    }

    @Test fun lettingGoSoonerPausesNothing() {
        listening()
        press(now, 2_900)
        assertEquals(listOf("hint Just talk. Hold for 3 seconds to pause"), took())
        assertEquals("OPEN · #family", open.band("family"))
        assertFalse(open.held)
        open.tick(quiet = true, now + 3_500)
        assertEquals("the hold let go does nothing later", emptyList<String>(), took())
    }

    @Test fun aTapOnABreakInChannelShowsTheHintAndNeverLinesUp() {
        listening()
        open.otherTalking(now)
        took()
        press(now + 100, 200, lineUp = false)
        assertEquals(listOf("hint Just talk. Hold for 3 seconds to pause"), took())
        assertFalse(open.inLine)
    }

    @Test fun aTapOnALineUpChannelWithNobodyTalkingShowsTheHint() {
        listening()
        press(now, 200, lineUp = true)
        assertEquals(listOf("hint Just talk. Hold for 3 seconds to pause"), took())
        assertFalse(open.inLine)
    }

    // The Line at OPEN (#696, RFC 0014): a tap while another talks on a Line up Channel.

    /** Listening, another Member talking, and a tap into the Line. */
    private fun tappedIn() {
        listening()
        open.otherTalking(now)
        press(now + 100, 200, lineUp = true)
        assertEquals(listOf("lineUp"), took())
        assertTrue(open.inLine)
        now += 300
    }

    @Test fun aTapWhileAnotherTalksLinesUpWithTheTickOnce() {
        tappedIn()
        open.lined(next = false, now)
        assertEquals(listOf("tick"), took())
        open.lined(next = true, now + 1_000) // moved up: no second tick
        assertEquals(emptyList<String>(), took())
        assertTrue(open.machine.next)
    }

    @Test fun inTheLineSpeechAsksNothing() {
        tappedIn()
        open.speechStarted(10, now)
        assertEquals(emptyList<String>(), took())
        assertFalse(open.asking)
    }

    @Test fun anotherTapLeavesTheLineQuietly() {
        tappedIn()
        open.lined(next = true, now)
        took()
        press(now + 1_000, 200, lineUp = true)
        assertEquals(listOf("leaveLine"), took())
        assertFalse(open.inLine)
    }

    @Test fun theHoldStillPausesInTheLineAndLeavesIt() {
        tappedIn()
        press(now, 3_000, lineUp = true)
        assertEquals(listOf("leaveLine", "open false", "showPaused"), took())
        assertFalse(open.inLine)
    }

    @Test fun yourTurnChirpsTwiceThenSpeechTalksWithoutAsking() {
        tappedIn()
        open.lined(next = true, now)
        took()
        open.otherEnd(now + 1_000)
        open.turnFromLine(now + 1_100)
        assertEquals(listOf("chirpTwice"), took())
        assertTrue(open.yourTurn)
        assertFalse("deaf while the chirps play", hearing)
        open.tick(quiet = true, now + 1_600)
        open.tick(quiet = true, now + 1_600 + OpenMode.AFTER_PLAY_MS)
        assertTrue(hearing)
        took()
        open.speechStarted(77, now + 2_500)
        assertEquals(listOf("talkDown from 77"), took())
        assertFalse("granted already: no answer to wait for", open.asking)
        assertEquals(OpenMode.State.TALKING, open.machine.state)
        open.speechEnded(now + 5_000)
        assertEquals(listOf("stopCapture", "talkUp"), took())
    }

    @Test fun aMissedTurnFromTheLineIsSilent() {
        tappedIn()
        open.turnFromLine(now)
        took()
        open.missed(now + 5_000)
        assertEquals(emptyList<String>(), took())
        assertFalse(open.yourTurn)
        assertFalse(open.inLine)
    }

    @Test fun aGrantWithNoWithinIsGivenUp() {
        tappedIn()
        open.missed(now) // the client's Grant.MISSED: its `end` went already, and a second does nothing
        assertEquals(listOf("leaveLine"), took())
        assertFalse(open.inLine)
    }

    @Test fun aFullLineIsTheBusyTone() {
        tappedIn()
        assertTrue("the tap's `denied`", open.denied(now))
        assertEquals(listOf("busy"), took())
        assertFalse(open.inLine)
    }

    @Test fun outOfTheLineWithNoAnswerOnceInIt() {
        tappedIn()
        open.notInLine(now) // before its `floor` reached the service: nothing
        assertTrue(open.inLine)
        open.lined(next = false, now)
        open.notInLine(now + 1_000)
        assertFalse(open.inLine)
    }

    @Test fun closingInTheLineLeavesIt() {
        tappedIn()
        open.close(now)
        assertEquals(listOf("leaveLine", "open false", "showClosed", "chime closed"), took())
    }

    @Test fun aTapWhilePausedShowsThePausedWords() {
        listening()
        press(now, 3_000)
        took()
        press(now + 4_000, 300)
        assertEquals(listOf("hint Paused. Hold for 3 seconds to carry on"), took())
        assertEquals("PAUSED", open.band("family"))
    }

    @Test fun aTouchOnTheStateWordNeverPauses() {
        listening()
        open.hold(now) // the 2 s touch-hold: it closes, it doesn't pause
        assertFalse(open.atOpen)
        assertEquals(listOf("open false", "showClosed", "chime closed"), took())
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
        assertTrue(open.down(now))
        assertEquals(listOf("buzz"), took())
        assertFalse("a hold off the Channel counts for nothing", open.held)
    }

    @Test fun closeAtPushDoesNothing() {
        open.close(now)
        assertEquals(emptyList<String>(), took())
    }

    @Test fun theWords() {
        assertEquals("Channel open to family. Everyone on this channel can hear you", OpenSwitch.openLine("family"))
        assertEquals(2_000L, OpenSwitch.HOLD_MS)
        assertEquals("Paused. Hold for 3 seconds to carry on", OpenSwitch.PAUSED_LINE)
    }
}
