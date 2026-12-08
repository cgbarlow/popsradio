package nz.chrisbarlow.popsradio

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The R1's lines for an open Member (#657, docs/client-behaviour.md "Open mode"). */
class OpenLinesTest {
    private val you = 1
    private val pop = 2
    private val bob = 3
    private val known = mapOf(you to "Nana", pop to "Pop", bob to "Bob")

    private fun whosOn(vararg open: Int) = WhosOn().apply { joined(you, known, null, open.toSet()) }

    @Test fun readySaysWhoIsOpen() {
        assertEquals("Pop is open", OpenLines.stateLine(RadioState.READY, whosOn(pop), null, known))
    }

    @Test fun readySaysNothingWithNobodyOpen() {
        assertNull(OpenLines.stateLine(RadioState.READY, whosOn(), null, known))
    }

    @Test fun readyLeavesOutThisRadio() {
        assertNull(OpenLines.stateLine(RadioState.READY, whosOn(you), null, known))
    }

    @Test fun listeningMarksAnOpenTalker() {
        assertEquals("Pop · OPEN", OpenLines.stateLine(RadioState.LISTENING, whosOn(pop), pop, known))
    }

    @Test fun listeningNamesATalkerWhoIsNotOpen() {
        assertEquals("Bob", OpenLines.stateLine(RadioState.LISTENING, whosOn(pop), bob, known))
    }

    @Test fun waitMarksAnOpenTalkerToo() {
        assertEquals("Pop · OPEN", OpenLines.stateLine(RadioState.WAIT, whosOn(pop), pop, known))
    }

    @Test fun aTalkerNotOnTheListIsKnownOrSomeone() {
        val w = WhosOn().apply { joined(you, mapOf(you to "Nana"), null) }
        assertEquals("Pop", OpenLines.stateLine(RadioState.LISTENING, w, pop, known))
        assertEquals("Someone", OpenLines.stateLine(RadioState.LISTENING, w, 9, known))
    }

    @Test fun talkingShowsNoLine() {
        assertNull(OpenLines.stateLine(RadioState.TALKING, whosOn(pop), you, known))
    }

    @Test fun yieldReadsAsTalkHtml() {
        assertEquals("Pop's open Turn gave way", OpenLines.endNote(pop, "yield", you, known))
        assertEquals("The open Turn gave way", OpenLines.endNote(9, "yield", you, known))
    }

    @Test fun otherEndsReadAsBefore() {
        assertEquals("Pop ended (silence)", OpenLines.endNote(pop, "silence", you, known))
        assertEquals("Turn ended (end)", OpenLines.endNote(9, "end", you, known))
        assertEquals("Your turn ended (limit)", OpenLines.endNote(you, "limit", you, known))
    }

    @Test fun openChimesRisingAndClosedFalling() {
        assertEquals(CuePlayer.Cue.TRANSCRIBE, OpenLines.chime(noticed = true, on = true, state = RadioState.READY))
        assertEquals(CuePlayer.Cue.PRIVATE, OpenLines.chime(noticed = true, on = false, state = RadioState.READY))
    }

    @Test fun chimesOnlyWhenReady() {
        for (s in RadioState.values().filter { it != RadioState.READY }) {
            assertNull(s.name, OpenLines.chime(noticed = true, on = true, state = s))
        }
        assertNull("a short drop", OpenLines.chime(noticed = true, on = true, state = null))
    }

    @Test fun noChimeWithoutANotice() {
        assertNull(OpenLines.chime(noticed = false, on = true, state = RadioState.READY))
    }

    @Test fun privatesBannerWinsOverTheOpenNotice() {
        assertEquals("Private on", OpenLines.banner("Private on", "Pop opened the Channel"))
        assertEquals("Pop opened the Channel", OpenLines.banner(null, "Pop opened the Channel"))
        assertNull(OpenLines.banner(null, null))
    }

    // The Turn's countdown (#695, docs/client-behaviour.md "The countdown").

    /** A countdown that has read [msgs] at 0 ms, this Radio being `you` from `joined`. */
    private fun countdown(vararg msgs: String) = TurnCountdown().apply {
        read(JSONObject("""{"t":"joined","you":$you,"members":[]}"""), 0)
        msgs.forEach { read(JSONObject(it), 0) }
    }

    @Test fun talkingShowsTheSecondsBesideTheWord() {
        val c = countdown("""{"t":"granted","limit":60000}""")
        assertEquals("TALKING", OpenLines.word(RadioState.TALKING, c, 49_999))
        assertEquals("TALKING 10", OpenLines.word(RadioState.TALKING, c, 50_000))
        assertEquals("TALKING 8", OpenLines.word(RadioState.TALKING, c, 52_500))
        assertEquals("TALKING 1", OpenLines.word(RadioState.TALKING, c, 59_999))
        assertEquals("TALKING", OpenLines.word(RadioState.TALKING, c, 60_000))
    }

    @Test fun otherWordsNeverShowTheSeconds() {
        val c = countdown("""{"t":"granted","limit":60000}""")
        for (s in RadioState.values().filter { it != RadioState.TALKING }) {
            assertEquals(s.word, OpenLines.word(s, c, 52_500))
        }
    }

    @Test fun aListenerNeverShowsTheFigures() {
        val c = countdown("""{"t":"talking","who":$pop,"limit":60000}""")
        assertEquals("TALKING", OpenLines.word(RadioState.TALKING, c, 52_500))
    }

    @Test fun noCountdownWithoutALimit() {
        val c = countdown("""{"t":"granted"}""")
        assertEquals("TALKING", OpenLines.word(RadioState.TALKING, c, 52_500))
        assertEquals("TALKING", OpenLines.word(RadioState.TALKING, null, 52_500))
    }

    @Test fun listeningShowsTheSecondsLeft() {
        val c = countdown("""{"t":"talking","who":$pop,"limit":60000}""")
        assertEquals("Pop", OpenLines.stateLine(RadioState.LISTENING, whosOn(), pop, known, c, 49_999))
        assertEquals("Pop · 8 s left", OpenLines.stateLine(RadioState.LISTENING, whosOn(), pop, known, c, 52_500))
        assertEquals("Pop", OpenLines.stateLine(RadioState.LISTENING, whosOn(), pop, known, c, 60_000))
    }

    @Test fun anOpenTalkersLineKeepsOpen() {
        val c = countdown("""{"t":"talking","who":$pop,"limit":30000}""")
        assertEquals("Pop · OPEN · 8 s left", OpenLines.stateLine(RadioState.LISTENING, whosOn(pop), pop, known, c, 22_500))
    }

    @Test fun waitShowsTheSecondsLeftToo() {
        val c = countdown("""{"t":"talking","who":$pop,"limit":60000}""")
        assertEquals("Pop · 1 s left", OpenLines.stateLine(RadioState.WAIT, whosOn(), pop, known, c, 59_500))
    }

    @Test fun theCountIsForTheTalkerOnScreen() {
        val c = countdown("""{"t":"talking","who":$bob,"limit":60000}""")
        assertEquals("Pop", OpenLines.stateLine(RadioState.LISTENING, whosOn(), pop, known, c, 52_500))
    }

    @Test fun endClearsIt() {
        val c = countdown("""{"t":"talking","who":$pop,"limit":60000}""", """{"t":"end","who":$pop,"reason":"limit"}""")
        assertEquals("Pop", OpenLines.stateLine(RadioState.LISTENING, whosOn(), pop, known, c, 52_500))
    }
}
