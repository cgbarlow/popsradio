package nz.chrisbarlow.popsradio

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
}
