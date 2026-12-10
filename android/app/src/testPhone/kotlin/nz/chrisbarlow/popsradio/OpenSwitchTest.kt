package nz.chrisbarlow.popsradio

import nz.chrisbarlow.popsradio.OpenMode.Event
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The phone's PUSH / OPEN switch (#656): the shared machine's actions, as the phone carries them out. */
class OpenSwitchTest {
    private val did = mutableListOf<String>()
    private val sw = OpenSwitch(object : OpenSwitch.Out {
        override fun sendOpen(on: Boolean) { did += "open $on" }
        override fun talkDown() { did += "talkDown" }
        override fun talkUp() { did += "talkUp" }
        override fun abandon() { did += "abandon" }
        override fun say(words: String) { did += "say $words" }
        override fun buzz() { did += "buzz" }
        override fun resetVad() { did += "resetVad" }
        override fun lineUp() { did += "lineUp" }
        override fun leaveLine() { did += "leaveLine" }
        override fun hint(words: String) { did += "hint $words" }
        override fun inLineTone() { did += "inLineTone" }
        override fun chirpTwice() { did += "chirpTwice" }
        override fun busy() { did += "busy" }
    }).apply { channel = "family" }

    /** On the Channel, switched to OPEN, the receipt in, the announcement said: LISTENING. */
    private fun listening(): Long {
        sw.event(Event.LINK_UP, 0)
        sw.switch(true, 0)
        sw.event(Event.RECEIPT, 100)
        sw.event(Event.PLAYED, 3000)
        sw.event(Event.TICK, 3300)
        assertEquals(OpenMode.State.LISTENING, sw.state)
        did.clear()
        return 3300
    }

    @Test fun startsAtPushWithTheTalkButtonAsItWas() {
        assertFalse(sw.open)
        assertNull(sw.button)
        assertNull(sw.band())
    }

    @Test fun switchingToOpenShowsTheBandSendsOpenThenSaysItOnTheReceipt() {
        sw.event(Event.LINK_UP, 0)
        sw.switch(true, 0)
        assertEquals(listOf("open true"), did)
        assertEquals("OPEN · #family", sw.band())
        assertEquals(OpenSwitch.HOLD_TO_PAUSE, sw.button)
        assertEquals(OpenSwitch.PAUSE, sw.press)
        assertFalse(sw.hearing) // not before the receipt
        sw.event(Event.RECEIPT, 200)
        assertEquals(listOf("open true", "say Channel open to family. Everyone on this channel can hear you"), did)
        assertFalse(sw.hearing) // not while it is said
        sw.event(Event.PLAYED, 3000)
        sw.event(Event.TICK, 3300)
        assertTrue(sw.hearing)
        assertEquals("resetVad", did.last())
    }

    @Test fun noReceiptIn5sGoesBackToPushSayingSo() {
        sw.event(Event.LINK_UP, 0)
        sw.switch(true, 0)
        sw.event(Event.TICK, 5000)
        assertFalse(sw.open)
        assertNull(sw.band())
        assertNull(sw.button)
        assertEquals(listOf("open true", "open false", "say ${OpenSwitch.NO_RECEIPT_WORDS}"), did)
        // And it stays at PUSH: the link coming back doesn't open it.
        sw.event(Event.LINK_DOWN, 6000)
        sw.event(Event.LINK_UP, 7000)
        assertEquals(OpenMode.State.CLOSED, sw.state)
    }

    @Test fun anOpenTurnAsksTakesTheFloorAndEnds() {
        var now = listening()
        sw.event(Event.SPEECH_STARTED, now)
        assertEquals(listOf("talkDown"), did)
        sw.event(Event.GRANTED, now + 100)
        assertEquals(listOf("talkDown"), did) // the client sends the Pre-roll itself: no chirp
        sw.event(Event.SPEECH_ENDED, now + 2000)
        assertEquals(listOf("talkDown", "talkUp"), did)
        assertEquals(OpenMode.State.MUTED, sw.state)
    }

    @Test fun speechThatEndsBeforeGrantedIsSentOnTheLateGranted() {
        val now = listening()
        sw.event(Event.SPEECH_STARTED, now)
        sw.event(Event.SPEECH_ENDED, now + 300)
        assertEquals(listOf("talkDown", "talkUp"), did)
        sw.event(Event.GRANTED, now + 400) // onGrantedSpent: the client sent the Pre-roll and `end`
        assertEquals(OpenMode.State.MUTED, sw.state)
        assertEquals(listOf("talkDown", "talkUp"), did)
    }

    @Test fun deniedThrowsThePreRollAwayQuietly() {
        val now = listening()
        sw.event(Event.SPEECH_STARTED, now)
        sw.event(Event.DENIED, now + 100)
        assertEquals(listOf("talkDown", "talkUp", "abandon"), did)
        assertTrue(did.none { it == "buzz" }) // no busy tone either: nobody pressed anything
    }

    @Test fun theNotificationsPressPausesAndCarriesOn() {
        val now = listening()
        sw.event(Event.BUTTON, now)
        assertTrue(sw.paused)
        assertEquals("PAUSED", sw.band())
        assertEquals(OpenSwitch.CARRY_ON, sw.press)
        assertEquals(OpenSwitch.HOLD_TO_CARRY_ON, sw.button)
        assertEquals(listOf("open false", "say ${OpenSwitch.PAUSED_WORDS}"), did)
        did.clear()
        sw.event(Event.BUTTON, now + 1000)
        assertFalse(sw.paused)
        assertEquals("OPEN · #family", sw.band())
        assertEquals(listOf("open true"), did)
    }

    @Test fun pausingMidTurnEndsIt() {
        val now = listening()
        sw.event(Event.SPEECH_STARTED, now)
        sw.event(Event.GRANTED, now + 100)
        sw.event(Event.BUTTON, now + 1000)
        assertEquals(listOf("talkDown", "talkUp", "open false", "say ${OpenSwitch.PAUSED_WORDS}"), did)
    }

    @Test fun tenQuietMinutesPause() {
        val now = listening()
        sw.event(Event.TICK, now + OpenMode.QUIET_MS)
        assertTrue(sw.paused)
        assertEquals(listOf("open false", "say ${OpenSwitch.PAUSED_WORDS}"), did)
    }

    @Test fun backToPushClosesSayingChannelClosed() {
        val now = listening()
        sw.switch(false, now)
        assertFalse(sw.open)
        assertNull(sw.band())
        assertEquals(listOf("open false", "say ${OpenSwitch.CLOSED_WORDS}"), did)
    }

    @Test fun leavingTheScreenClosesAndDoesNotReopen() {
        val now = listening()
        sw.event(Event.SPEECH_STARTED, now)
        sw.event(Event.GRANTED, now + 100)
        sw.leftScreen(now + 500)
        assertEquals(listOf("talkDown", "talkUp", "open false", "say ${OpenSwitch.CLOSED_WORDS}"), did)
        assertFalse(sw.open)
        assertFalse(sw.hearing)
        assertNull(sw.band())
        // Back on the screen, or back on the Channel: still closed, at PUSH.
        did.clear()
        sw.event(Event.LINK_DOWN, now + 1000)
        sw.event(Event.LINK_UP, now + 2000)
        sw.event(Event.TICK, now + 3000)
        assertEquals(OpenMode.State.CLOSED, sw.state)
        assertEquals(emptyList<String>(), did)
    }

    @Test fun leavingTheScreenWhileAskingThrowsThePreRollAway() {
        val now = listening()
        sw.event(Event.SPEECH_STARTED, now)
        sw.leftScreen(now + 50)
        assertEquals(listOf("talkDown", "talkUp", "abandon", "open false", "say ${OpenSwitch.CLOSED_WORDS}"), did)
    }

    @Test fun leavingTheScreenAtPushDoesNothing() {
        sw.event(Event.LINK_UP, 0)
        sw.leftScreen(100)
        assertEquals(emptyList<String>(), did)
    }

    @Test fun aPressOffTheChannelBuzzes() {
        sw.switch(true, 0) // not on the Channel yet: nothing sent
        assertEquals(emptyList<String>(), did)
        assertEquals(OpenSwitch.HOLD_TO_CARRY_ON, sw.button)
        sw.event(Event.BUTTON, 100)
        assertEquals(listOf("buzz"), did)
        sw.event(Event.BUTTON_DOWN, 200)
        assertEquals(listOf("buzz", "buzz"), did)
    }

    @Test fun yieldReadsAsTalkHtmlSaysIt() {
        assertEquals("Pop's open Turn gave way", OpenSwitch.endNote("Pop", yours = false, reason = "yield"))
        assertEquals("The open Turn gave way", OpenSwitch.endNote(null, yours = false, reason = "yield"))
        assertEquals("Your open Turn gave way", OpenSwitch.endNote("Pop", yours = true, reason = "yield"))
        assertEquals("Nana ended (silence)", OpenSwitch.endNote("Nana", yours = false, reason = "silence"))
        assertEquals("Your turn ended (limit)", OpenSwitch.endNote(null, yours = true, reason = "limit"))
    }

    @Test fun theLinkComingBackReopensWhileTheSwitchIsAtOpen() {
        listening()
        sw.event(Event.LINK_DOWN, 4000)
        assertNull(sw.band())
        sw.event(Event.LINK_UP, 5000)
        assertEquals(listOf("open true"), did)
        assertEquals("OPEN · #family", sw.band())
    }

    // The talk button at OPEN (#728, RFC 0014): a 3 s hold, and a tap.

    @Test fun aThreeSecondHoldPausesFillingAsItGoesAndAgainCarriesOn() {
        val now = listening()
        sw.event(Event.BUTTON_DOWN, now)
        assertTrue(sw.held)
        sw.event(Event.TICK, now + 1500)
        assertEquals(0.5f, sw.fill(now + 1500), 0.001f)
        assertEquals(emptyList<String>(), did) // no sound while it fills
        sw.event(Event.TICK, now + 3000)
        assertTrue(sw.paused)
        assertEquals(0f, sw.fill(now + 3000), 0f) // done
        assertEquals(listOf("open false", "say Paused. Hold for 3 seconds to carry on"), did)
        sw.event(Event.BUTTON_UP, now + 3200)
        assertTrue(sw.paused)
        // Again, to carry on.
        did.clear()
        sw.event(Event.BUTTON_DOWN, now + 5000)
        sw.event(Event.TICK, now + 8000)
        assertFalse(sw.paused)
        assertEquals(listOf("open true"), did)
    }

    @Test fun aTapShowsTheHintAndLettingGoAt2Point9sCancels() {
        val now = listening()
        sw.event(Event.BUTTON_DOWN, now)
        sw.event(Event.TICK, now + 2900)
        sw.event(Event.BUTTON_UP, now + 2900)
        assertEquals(listOf("hint Just talk. Hold for 3 seconds to pause"), did)
        sw.event(Event.TICK, now + 6000)
        assertEquals(OpenMode.State.LISTENING, sw.state)
        // Paused, a tap says how to carry on.
        sw.event(Event.BUTTON_DOWN, now + 7000)
        sw.event(Event.TICK, now + 10000)
        sw.event(Event.BUTTON_UP, now + 10100)
        did.clear()
        sw.event(Event.BUTTON_DOWN, now + 11000)
        sw.event(Event.BUTTON_UP, now + 11100)
        assertEquals(listOf("hint Paused. Hold for 3 seconds to carry on"), did)
    }

    /** On a Line up Channel, another Member talking, tapped into the Line, its place come back. */
    private fun inTheLine(): Long {
        val now = listening()
        sw.lineUp = true
        sw.event(Event.OTHER_TALKING, now)
        sw.event(Event.BUTTON_DOWN, now + 100)
        assertEquals(emptyList<String>(), did) // on the release, not the press
        sw.event(Event.BUTTON_UP, now + 200)
        sw.event(Event.NEXT_IN_LINE, now + 300)
        assertTrue(sw.inLine)
        assertEquals(listOf("lineUp", "inLineTone"), did)
        did.clear()
        return now + 300
    }

    @Test fun aTapLinesUpAndAnotherLeaves() {
        val now = inTheLine()
        // Its voice asks for nothing in the Line.
        sw.event(Event.OTHER_END, now)
        sw.event(Event.PLAYED, now + 100)
        sw.event(Event.TICK, now + 400)
        sw.event(Event.SPEECH_STARTED, now + 500)
        assertEquals(listOf("resetVad"), did)
        did.clear()
        sw.event(Event.BUTTON_DOWN, now + 600)
        sw.event(Event.BUTTON_UP, now + 700)
        assertEquals(listOf("leaveLine"), did)
        assertFalse(sw.inLine)
    }

    @Test fun pausingInTheLineLeavesItFirst() {
        val now = inTheLine()
        sw.event(Event.BUTTON_DOWN, now)
        sw.event(Event.TICK, now + 3000)
        assertEquals(listOf("leaveLine", "open false", "say Paused. Hold for 3 seconds to carry on"), did)
    }

    @Test fun aFullLineIsTheBusyTone() {
        val now = inTheLine()
        sw.event(Event.DENIED, now)
        assertEquals(listOf("busy"), did)
        assertFalse(sw.inLine)
    }

    @Test fun yourTurnFromTheLineIsTwoChirpsThenSpeechTalks() {
        val now = inTheLine()
        sw.event(Event.OTHER_END, now)
        sw.event(Event.YOUR_TURN, now + 100)
        assertEquals(listOf("chirpTwice"), did)
        assertTrue(sw.yourTurn)
        assertFalse(sw.hearing) // deaf while the chirps play
        sw.event(Event.PLAYED, now + 400)
        sw.event(Event.TICK, now + 700)
        assertTrue(sw.hearing)
        did.clear()
        // Speech starts the Turn: no `floor`; the client's talkDown sends from the ring.
        sw.event(Event.SPEECH_STARTED, now + 1000)
        assertEquals(listOf("talkDown"), did)
        assertEquals(OpenMode.State.TALKING, sw.state)
        sw.event(Event.SPEECH_ENDED, now + 3000)
        assertEquals(listOf("talkDown", "talkUp"), did)
    }

    @Test fun yourTurnMissedSendsNothing() {
        val now = inTheLine()
        sw.event(Event.OTHER_END, now)
        sw.event(Event.YOUR_TURN, now + 100)
        did.clear()
        sw.missed(now + 5100)
        assertFalse(sw.yourTurn)
        assertEquals(emptyList<String>(), did)
    }

    @Test fun aGrantWithNoWithinIsMissedAtOnce() {
        // A service with no `within`: the client gave the Turn up with `end` already, so its
        // openLeaveLine does nothing more.
        val later = inTheLine()
        sw.missed(later)
        assertFalse(sw.inLine)
        assertEquals(listOf("leaveLine"), did)
    }
}
