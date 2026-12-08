package nz.chrisbarlow.popsradio

import nz.chrisbarlow.popsradio.NoteOutbox.State.NOT_SENT
import nz.chrisbarlow.popsradio.NoteOutbox.State.SENDING
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Sending a Note (#607, docs/protocol.md "Notes", docs/client-behaviour.md "Notes"). */
class NoteOutboxTest {
    private val outbox = NoteOutbox()
    private val you = 3

    private fun own(text: String, who: Int = you) = Transcript(who, null, text, "Bob", 1764792060000, note = true)

    // Folding: one line, as the service makes it.

    @Test fun runsOfWhiteSpaceBecomeOneSpaceAndTheEndsAreTrimmed() {
        assertEquals("On my way", NoteOutbox.fold("  On \n\n my\t\tway \r\n"))
        // JavaScript's \s, as the service's: a no-break space, an em space, an ideographic space.
        assertEquals("a b", NoteOutbox.fold("a${Char(0xA0)}${Char(0x2003)}${Char(0x3000)}b"))
        assertEquals("", NoteOutbox.fold(" \n\t "))
    }

    @Test fun charactersAreCountedAsCodePointsOnceFolded() {
        assertEquals(500, NoteOutbox.left(""))
        assertEquals(497, NoteOutbox.left("  a \n b  ")) // "a b"
        assertEquals(499, NoteOutbox.left(String(Character.toChars(0x1F600)))) // one emoji, two UTF-16 units
        assertEquals(-1, NoteOutbox.left("x".repeat(501)))
    }

    @Test fun theCountdownShowsOnlyWhen50OrFewerAreLeft() {
        assertNull(NoteOutbox.countdown("x".repeat(449)))
        assertEquals("50", NoteOutbox.countdown("x".repeat(450)))
        assertEquals("0", NoteOutbox.countdown("x".repeat(500)))
        assertEquals("-2", NoteOutbox.countdown("x".repeat(502)))
    }

    @Test fun onlyWordsOfOneTo500CharactersMaySend() {
        assertFalse(NoteOutbox.maySend(" \n "))
        assertTrue(NoteOutbox.maySend("x".repeat(500)))
        assertTrue(NoteOutbox.maySend(" " + "x".repeat(500) + " ")) // trimmed first
        assertFalse(NoteOutbox.maySend("x".repeat(501)))
    }

    // Writing one.

    @Test fun aNoteWrittenIsSendingAndFolded() {
        val p = outbox.write("On\nmy way ", now = 1_000)!!
        assertEquals("On my way", p.text)
        assertEquals(SENDING, p.state)
        assertEquals(listOf(p), outbox.pending)
    }

    @Test fun nothingOrTooMuchIsNotWritten() {
        assertNull(outbox.write("   ", now = 0))
        assertNull(outbox.write("x".repeat(501), now = 0))
        assertTrue(outbox.pending.isEmpty())
    }

    @Test fun theNewestIsFirst() {
        outbox.write("one", now = 0); outbox.write("two", now = 1)
        assertEquals(listOf("two", "one"), outbox.pending.map { it.text })
    }

    // The receipt: our own `note`, its words made one line.

    @Test fun ourOwnNoteWithTheSameWordsIsTheReceipt() {
        outbox.write("On  my\nway", now = 0)
        assertTrue(outbox.receipt(own("On my way"), you))
        assertTrue(outbox.pending.isEmpty())
    }

    @Test fun anotherMembersNoteOrOtherWordsAreNoReceipt() {
        outbox.write("On my way", now = 0)
        assertFalse(outbox.receipt(own("On my way", who = 9), you))
        assertFalse(outbox.receipt(own("On my way now"), you))
        assertFalse("a Transcript", outbox.receipt(Transcript(you, 1, "On my way"), you))
        assertEquals(1, outbox.pending.size)
    }

    @Test fun twoNotesWithTheSameWordsTakeOneReceiptEachOldestFirst() {
        val first = outbox.write("Yes", now = 0)!!
        outbox.write("Yes", now = 1)
        assertTrue(outbox.receipt(own("Yes"), you))
        assertEquals(1, outbox.pending.size)
        assertTrue(first !in outbox.pending)
        assertTrue(outbox.receipt(own("Yes"), you))
        assertFalse(outbox.receipt(own("Yes"), you))
    }

    @Test fun aLateReceiptStillClearsOneShownAsNotSent() {
        outbox.write("Yes", now = 0)
        outbox.due(now = 5_000)
        assertTrue(outbox.receipt(own("Yes"), you))
        assertTrue(outbox.pending.isEmpty())
    }

    // "Not sent": no receipt within 5 s.

    @Test fun withNoReceiptIn5SecondsItIsNotSent() {
        outbox.write("Yes", now = 1_000)
        assertFalse(outbox.due(now = 5_999))
        assertEquals(SENDING, outbox.pending.single().state)
        assertTrue(outbox.due(now = 6_000))
        assertEquals(NOT_SENT, outbox.pending.single().state)
        assertFalse("already said", outbox.due(now = 7_000))
    }

    @Test fun theNextCheckIsWhenTheOldestSendingIsDue() {
        assertNull(outbox.nextDue(now = 0))
        outbox.write("one", now = 1_000); outbox.write("two", now = 3_000)
        assertEquals(4_500L, outbox.nextDue(now = 1_500))
        outbox.due(now = 6_000)
        assertEquals(2_000L, outbox.nextDue(now = 6_000))
    }

    @Test fun aTapSendsANotSentNoteAgain() {
        val p = outbox.write("Yes", now = 0)!!
        outbox.due(now = 5_000)
        val again = outbox.resend(p.id, now = 9_000)!!
        assertEquals(SENDING, again.state)
        assertEquals("Yes", again.text)
        assertEquals(listOf(again), outbox.pending)
        assertFalse(outbox.due(now = 13_999))
        assertTrue(outbox.due(now = 14_000))
    }

    @Test fun onlyANotSentNoteIsSentAgain() {
        val p = outbox.write("Yes", now = 0)!!
        assertNull("still sending", outbox.resend(p.id, now = 1_000))
        assertNull("no such Note", outbox.resend(p.id + 100, now = 1_000))
    }

    // 20 a minute: past that the service drops them, so they're not sent.

    @Test fun past20InAMinuteANoteIsNotSentAtOnce() {
        repeat(20) { outbox.write("n$it", now = it * 1_000L)!!.also { p -> assertEquals(SENDING, p.state) } }
        val p21 = outbox.write("n20", now = 30_000)!!
        assertEquals(NOT_SENT, p21.state)
        assertNull("nor sent again within the minute", outbox.resend(p21.id, now = 59_999))
        // A minute after the first, there's room for one more.
        assertEquals(SENDING, outbox.resend(p21.id, now = 60_000)!!.state)
    }

    @Test fun clearForgetsThemAll() {
        outbox.write("Yes", now = 0)
        outbox.clear()
        assertTrue(outbox.pending.isEmpty())
        assertNull(outbox.nextDue(now = 0))
    }
}
