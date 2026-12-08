package nz.chrisbarlow.popsradio

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Reading the service's `transcript` message (#99, docs/protocol.md "Transcripts"). */
class TranscriptTest {
    private fun read(s: String) = Transcript.from(JSONObject(s))

    @Test fun aTranscriptIsRead() =
        assertEquals(Transcript(1, 12, "Dinner's at six"), read("""{"t":"transcript","who":1,"spurt":12,"text":"Dinner's at six"}"""))

    @Test fun theWordsAreTrimmedAndUnescaped() =
        assertEquals("Say \"hi\"", read("""{"t":"transcript","who":1,"spurt":0,"text":"  Say \"hi\" "}""")!!.text)

    @Test fun unknownFieldsAreIgnored() =
        assertEquals(Transcript(2, 3, "Yes"), read("""{"t":"transcript","who":2,"spurt":3,"text":"Yes","lang":"en"}"""))

    @Test fun anotherMessageIsNotATranscript() = assertNull(read("""{"t":"end","who":1,"reason":"end"}"""))

    @Test fun oneWithoutWhoSpurtOrTextIsIgnored() {
        assertNull(read("""{"t":"transcript","spurt":1,"text":"x"}"""))
        assertNull(read("""{"t":"transcript","who":1,"text":"x"}"""))
        assertNull(read("""{"t":"transcript","who":1,"spurt":1}"""))
    }

    @Test fun whatTheScreenShows() {
        assertEquals("Pop: Dinner's at six", Transcript(1, 0, "Dinner's at six").line(mapOf(1 to "Pop")))
        assertEquals("Someone: Hi", Transcript(9, 0, "Hi").line(mapOf(1 to "Pop")))
        assertEquals("Pop: (nothing heard)", Transcript(1, 0, "").line(mapOf(1 to "Pop")))
    }

    @Test fun theNameIsTheBoldPartOfTheLine() {
        assertEquals("Pop", Transcript(1, 0, "Hi").name(mapOf(1 to "Pop")))
        assertEquals("Someone", Transcript(9, 0, "Hi").name(mapOf(1 to "Pop")))
    }

    // #120: each Transcript carries its Talker's name at the time, and when the Turn ended.

    @Test fun theNameAndTimeAreRead() =
        assertEquals(Transcript(1, 12, "Dinner's at six", "Pop", 1764792000000),
            read("""{"t":"transcript","who":1,"name":"Pop","spurt":12,"text":"Dinner's at six","at":1764792000000}"""))

    @Test fun itsOwnNameWinsOverTheIdsName() =
        assertEquals("Pop", Transcript(1, 0, "Hi", name = "Pop").name(mapOf(1 to "Nana")))

    @Test fun anEmptyNameFallsBackToTheIdsName() =
        assertEquals("Nana", read("""{"t":"transcript","who":1,"name":"","spurt":0,"text":"Hi","at":5}""")!!.name(mapOf(1 to "Nana")))

    @Test fun aNullNameOrTimeIsNone() =
        assertEquals(Transcript(1, 0, "Hi"), read("""{"t":"transcript","who":1,"name":null,"spurt":0,"text":"Hi","at":null}"""))

    private fun readList(s: String) = Transcript.list(JSONObject(s))

    @Test fun theJoinListIsReadOldestFirst() = assertEquals(
        listOf(Transcript(1, 3, "Hello", "Pop", 100), Transcript(2, 0, "Yes", "Nana", 200)),
        readList("""{"t":"transcripts","list":[
            {"who":1,"name":"Pop","spurt":3,"text":"Hello","at":100},
            {"who":2,"name":"Nana","spurt":0,"text":" Yes ","at":200}]}"""))

    @Test fun anEmptyJoinListIsEmpty() = assertEquals(emptyList<Transcript>(), readList("""{"t":"transcripts","list":[]}"""))

    @Test fun aBrokenEntryInTheJoinListIsSkipped() = assertEquals(
        listOf(Transcript(2, 0, "Yes", "Nana", 200)),
        readList("""{"t":"transcripts","list":[{"who":1,"spurt":3},null,7,{"who":2,"name":"Nana","spurt":0,"text":"Yes","at":200}]}"""))

    @Test fun aJoinListWithoutItsListIsIgnored() = assertNull(readList("""{"t":"transcripts"}"""))

    @Test fun aTimeThatIsntOneIsNone() =
        assertNull(read("""{"t":"transcript","who":1,"spurt":0,"text":"Hi","at":"soon"}""")!!.at)

    @Test fun anotherMessageIsNotAJoinList() = assertNull(readList("""{"t":"transcript","who":1,"spurt":1,"text":"x"}"""))

    // #606: Notes (docs/protocol.md "Notes", "note"), typed words shown among the Transcripts.

    private val bob = Transcript(3, null, "On my way", "Bob", 1764792060000, note = true)

    private fun readNote(s: String) = Transcript.note(JSONObject(s))

    @Test fun theProtocolsNoteExampleIsRead() =
        assertEquals(bob, readNote("""{"t":"note","who":3,"name":"Bob","text":"On my way",
            "at":1764792060000}"""))

    @Test fun aNoteIsNotATranscriptNorATranscriptANote() {
        assertNull(read("""{"t":"note","who":3,"name":"Bob","text":"On my way","at":1}"""))
        assertNull(readNote("""{"t":"transcript","who":1,"spurt":12,"text":"Hi"}"""))
    }

    @Test fun aNoteWithoutWhoOrWordsIsIgnored() {
        assertNull(readNote("""{"t":"note","name":"Bob","text":"On my way","at":1}"""))
        assertNull(readNote("""{"t":"note","who":3,"name":"Bob","at":1}"""))
        assertNull(readNote("""{"t":"note","who":3,"name":"Bob","text":null,"at":1}"""))
        assertNull(readNote("""{"t":"note","who":3,"name":"Bob","text":"   ","at":1}"""))
    }

    @Test fun aNoteWithoutANameOrTimeHasNone() =
        assertEquals(Transcript(3, null, "Hi", note = true), readNote("""{"t":"note","who":3,"text":" Hi "}"""))

    @Test fun theProtocolsJoinListWithANoteIsRead() = assertEquals(
        listOf(Transcript(1, 12, "Lunch is at noon", "Alice", 1764792000000), bob),
        readList("""{"t":"transcripts","list":[
             {"who":1,"name":"Alice","spurt":12,
              "text":"Lunch is at noon","at":1764792000000},
             {"who":3,"name":"Bob","text":"On my way",
              "at":1764792060000,"note":true}]}"""))

    @Test fun aJoinListEntryIsANoteOnlyWithNoteTrueAndNoSpurt() = assertEquals(
        listOf(Transcript(1, 4, "Yes", "Pop", 100)),
        readList("""{"t":"transcripts","list":[
             {"who":1,"name":"Pop","spurt":4,"text":"Yes","at":100,"note":false},
             {"who":3,"name":"Bob","text":"No spurt, not a Note","at":200},
             {"who":3,"name":"Bob","spurt":5,"text":"Both","at":300,"note":true},
             {"who":3,"name":"Bob","text":"","at":400,"note":true}]}"""))

    @Test fun aNoteShowsWithThePencilMark() {
        assertEquals("✎ Bob: On my way", bob.line(mapOf(3 to "Nana")))
        assertEquals("✎ Bob", bob.byline(emptyMap()))
        assertEquals("✎ Someone: Hi", Transcript(9, null, "Hi", note = true).line(emptyMap()))
        assertEquals("Pop", Transcript(1, 0, "Hi").byline(mapOf(1 to "Pop")))
    }

    @Test fun anotherMembersNoteChimesOnlyWhileReady() {
        assertTrue(bob.chimes(you = 1, RadioState.READY))
        assertFalse("its own Note", bob.chimes(you = 3, RadioState.READY))
        for (s in RadioState.entries - RadioState.READY) assertFalse("$s", bob.chimes(you = 1, s))
        assertFalse("no state yet", bob.chimes(you = 1, null))
        assertFalse("a Transcript", Transcript(3, 0, "Hi").chimes(you = 1, RadioState.READY))
    }
}
