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
        assertEquals(OpenSwitch.PAUSE, sw.button)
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

    @Test fun theTalkButtonPausesAndCarriesOn() {
        val now = listening()
        sw.event(Event.BUTTON, now)
        assertTrue(sw.paused)
        assertEquals("PAUSED", sw.band())
        assertEquals(OpenSwitch.CARRY_ON, sw.button)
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
        assertEquals(OpenSwitch.CARRY_ON, sw.button)
        sw.event(Event.BUTTON, 100)
        assertEquals(listOf("buzz"), did)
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
}
