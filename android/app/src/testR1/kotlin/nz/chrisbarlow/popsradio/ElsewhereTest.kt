package nz.chrisbarlow.popsradio

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The R1's line for a Turn on another Channel (#507, RFC 0009): reading `elsewhere`, and the
 * words, from docs/client-behaviour.md's Notifications table, so a word changed there and not
 * here fails. The same cases as core/test_elsewhere.c, which the puck runs.
 */
class ElsewhereTest {
    private val ref = "a01b6c2d8e9f40718293a4b5c6d7e8f9"
    private val turnId = "9b2e4c1d7a3f5e60"
    private val own = "c0ffee00c0ffee00c0ffee00c0ffee00"
    private val other = "b7c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9"

    private fun json(vararg extra: Pair<String, Any?>): JSONObject {
        val m = JSONObject().put("t", "elsewhere").put("ref", ref).put("event", "turn").put("turn", turnId).put("name", "Pat")
        for ((k, v) in extra) if (v == null) m.remove(k) else m.put(k, v)
        return m
    }

    private fun turn(id: String = turnId, quiet: Boolean = false) = Elsewhere.from(json("turn" to id, "quiet" to quiet))!!
    private fun transcript(id: String = turnId, at: Long = 1_764_792_000_000, text: String? = "Dinner's ready", quiet: Boolean = false) =
        Elsewhere.from(json("event" to "transcript", "turn" to id, "at" to at, "text" to text, "quiet" to quiet))!!
    /** A Note (RFC 0011): a `transcript` with `note`, its id in `turn`. */
    private fun note(id: String = turnId, at: Long = 1_764_792_000_000, text: String? = "On my way", quiet: Boolean = false) =
        Elsewhere.from(json("event" to "transcript", "turn" to id, "at" to at, "text" to text, "quiet" to quiet, "note" to true))!!

    // ---- reading the message, as docs/protocol.md "elsewhere" has it

    @Test fun readsTheProtocolsTurnExample() {
        val m = Elsewhere.from(JSONObject("""{"t":"elsewhere","ref":"$ref","event":"turn","turn":"$turnId","name":"Pat"}"""))
        assertEquals(Elsewhere(ref, false, turnId, "Pat"), m)
    }

    @Test fun readsTheProtocolsTranscriptExample() {
        val m = Elsewhere.from(JSONObject("""{"t":"elsewhere","ref":"$ref","event":"transcript","turn":"$turnId","name":"Pat",
            "at":1764792000000,"text":"Dinner's ready","quiet":true}"""))
        assertEquals(Elsewhere(ref, true, turnId, "Pat", 1_764_792_000_000, "Dinner's ready", quiet = true), m)
    }

    @Test fun aTranscriptWithoutWordsHasNone() = assertNull(transcript(text = null).text)

    @Test fun readsANote() {
        val m = Elsewhere.from(JSONObject("""{"t":"elsewhere","ref":"$ref","event":"transcript","turn":"$turnId","name":"Bob",
            "at":1764792000000,"text":"On my way","note":true}"""))
        assertEquals(Elsewhere(ref, true, turnId, "Bob", 1_764_792_000_000, "On my way", note = true), m)
        assertEquals(false, transcript().note)
        assertEquals(false, Elsewhere.from(json("event" to "transcript", "at" to 1, "note" to false))!!.note)
    }

    @Test fun aNoteIsNeverATurn() = assertEquals(false, Elsewhere.from(json("note" to true))!!.note) // as core/elsewhere.c

    @Test fun refusesAMessageMissingOrBreakingAField() {
        val bad = listOf(
            json("t" to "talking"),
            json("ref" to null), json("ref" to "a01b"), json("ref" to ref.replace('a', 'g')), json("ref" to 7),
            json("turn" to null), json("turn" to "9b2e"), json("turn" to "9b2e4c1d7a3f5e6z"),
            json("name" to null), json("name" to ""), json("name" to 7),
            json("event" to null), json("event" to "words"), json("event" to true),
            json("event" to "transcript"), // no at
            json("event" to "transcript", "at" to "1764792000000"),
            json("event" to "transcript", "at" to 0), json("event" to "transcript", "at" to -1),
            json("event" to "transcript", "at" to 1.5),
            json("event" to "transcript", "at" to 1, "text" to 7),
            json("event" to "transcript", "at" to 1, "text" to JSONObject.NULL),
            json("quiet" to "true"),
            json("event" to "transcript", "at" to 1, "note" to "true"),
            json("event" to "transcript", "at" to 1, "note" to 1),
        )
        bad.forEach { assertNull(it.toString(), Elsewhere.from(it)) }
    }

    @Test fun controlCharactersBecomeSpaces() {
        val m = Elsewhere.from(json("name" to "Pa\nt", "event" to "transcript", "at" to 1, "text" to "Din\u0085ner\u007F"))!!
        assertEquals("Pa t", m.name)
        assertEquals("Din ner ", m.text)
    }

    // ---- the words: each row of the Notifications table

    private val section = File("../../docs/client-behaviour.md").readText().substringAfter("## Notifications").substringBefore("\n## ")

    /** The table's rows: what the lookup or `elsewhere` gives, the title, and the body without its quotes. */
    private val rows = section.lineSequence()
        .filter { it.startsWith("|") && !it.startsWith("|---") }.drop(1)
        .map { l -> l.split("|").drop(1).dropLast(1).map { it.trim() } }
        .map { (gives, title, body) -> Triple(gives, title, body.removeSurrounding("\"")) }
        .toList()

    @Test fun theTableHasItsSevenRows() = assertEquals(7, rows.size)

    @Test fun eachElsewhereRowIsTheDocsWordForWord() {
        for ((gives, title, body) in rows) {
            assertEquals(gives, "The Channel name", title)
            val ours = when (gives) {
                "`ended`, no `text`, with `note`" -> note(text = null).copy(name = "Pat").body()
                "`talking`" -> turn().body()
                "`ended`, with `text`" -> transcript().body()
                "`ended`, no `text`" -> transcript(text = null).body()
                else -> {
                    // The lookup's null or failure, on a push: `elsewhere` always carries the name, so never "Someone".
                    assertTrue(gives, gives.contains("push"))
                    continue
                }
            }
            assertEquals(gives, body, ours)
        }
    }

    @Test fun theTableHasANoteRow() = assertTrue(rows.any { it.first == "`ended`, no `text`, with `note`" })

    @Test fun aNotesWordsReadAsATranscripts() {
        assertTrue(section.contains("its `ended`, with `text`, row is \"Pat: Dinner's ready\" as for a Transcript"))
        assertEquals("Bob: On my way", note().copy(name = "Bob").body())
        assertEquals("Pat: Dinner's ready", note(text = "Dinner's ready").copy(name = "Pat").body())
    }

    @Test fun aNoteOnAPrivateChannelWrote() = assertEquals("Pat wrote", note().copy(name = "Pat").body(private = true))

    @Test fun theBodyTakesTheTalkersNameAndWords() {
        val m = transcript(text = "Tea's on").copy(name = "Nana")
        assertEquals("Nana: Tea's on", m.body())
        assertEquals("Nana is talking", turn().copy(name = "Nana").body())
    }

    @Test fun aPrivateTurnNeverShowsWords() {
        assertTrue(section.contains("**A Private Turn never shows words,**"))
        assertEquals("Pat spoke", transcript().body(private = true))
    }

    @Test fun wordsAreCutAt200CharactersWithAnEllipsis() {
        assertTrue(section.contains("**Words are cut** at ${Elsewhere.WORDS_CHARS} characters, with \"${Elsewhere.ELLIPSIS}\""))
        val m = transcript(text = "a".repeat(250))
        assertEquals("a".repeat(200) + "…", m.text)
        assertEquals("x".repeat(200), transcript(text = "x".repeat(200)).text) // exactly 200 is not cut
        val emoji = "😀".repeat(201) // a character is a code point, not half of one
        assertEquals("😀".repeat(200) + "…", transcript(text = emoji).text)
    }

    // ---- the line

    private val line = ElsewhereLine()

    @Test fun theLineIsTheDocsTitleAndBodyTogether() {
        val doc = Regex("""\*\*The line\*\* is the title and body together: "([^"]+)", then "([^"]+)"""").find(section)!!
        line.apply(turn(), "family", false, own, 1_000)
        assertEquals(doc.groupValues[1], line.show(own, 1_000))
        line.apply(transcript(), "family", false, own, 2_000)
        assertEquals(doc.groupValues[2], line.show(own, 2_000))
    }

    @Test fun aTranscriptWithoutWordsSpoke() {
        line.apply(transcript(text = null), "family", false, own, 1_000)
        assertEquals("family · Pat spoke", line.show(own, 1_000))
        line.apply(transcript(text = ""), "family", false, own, 1_000)
        assertEquals("family · Pat spoke", line.show(own, 1_000))
    }

    @Test fun aPrivateChannelsLineNeverShowsWords() {
        line.apply(transcript(), "family", true, own, 1_000)
        assertEquals("family · Pat spoke", line.show(own, 1_000))
    }

    @Test fun aRefNotOnTheListShowsNothingAndLeavesTheLineAlone() {
        assertEquals(ElsewhereLine.Act.NOTHING, line.apply(turn(), null, false, own, 1_000))
        assertNull(line.show(own, 1_000))
        line.apply(turn(), "family", false, own, 1_000)
        assertEquals(ElsewhereLine.Act.NOTHING, line.apply(turn(), "", false, own, 2_000))
        assertEquals("family · Pat is talking", line.show(own, 2_000))
    }

    @Test fun theNewestLineWinsWhateverTheChannel() {
        line.apply(turn(), "family", false, own, 1_000)
        line.apply(turn("1111222233334444").copy(ref = other, name = "Nana"), "kitchen", false, own, 2_000)
        assertEquals("kitchen · Nana is talking", line.show(own, 2_000))
        assertEquals("a tap goes to the newest line's Channel", other, line.to)
    }

    @Test fun lateWordsNeverCoverANewerTurn() {
        line.apply(turn(), "family", false, own, 1_000)
        line.apply(turn("1111222233334444").copy(name = "Nana"), "kitchen", false, own, 2_000)
        assertEquals(ElsewhereLine.Act.NOTHING, line.apply(transcript(), "family", false, own, 3_000))
        assertEquals("kitchen · Nana is talking", line.show(own, 3_000))
        // Its own words replace it; then newer words replace those, and older ones don't.
        line.apply(transcript("1111222233334444", at = 2_000, text = "Tea's on").copy(name = "Nana"), "kitchen", false, own, 4_000)
        assertEquals(ElsewhereLine.Act.NOTHING, line.apply(transcript(at = 1_000), "family", false, own, 5_000))
        assertEquals("kitchen · Nana: Tea's on", line.show(own, 5_000))
        line.apply(transcript(at = 3_000), "family", false, own, 6_000)
        assertEquals("family · Pat: Dinner's ready", line.show(own, 6_000))
    }

    @Test fun theLineGoesOnAChangeOfChannel() {
        line.apply(turn(), "family", false, own, 1_000)
        assertNull(line.show(other, 2_000))
        assertNull("coming back doesn't bring it back", line.show(own, 3_000))
    }

    @Test fun theLineGoesAfterTenMinutes() {
        assertTrue(section.contains("after 10 minutes"))
        line.apply(turn(), "family", false, own, 1_000)
        assertNotNull(line.show(own, 1_000 + ElsewhereLine.LINE_MS - 1))
        assertNull(line.show(own, 1_000 + ElsewhereLine.LINE_MS))
    }

    @Test fun aNotesLineIsTheIssuesWords() {
        line.apply(note(text = null).copy(name = "Bob"), "family", false, own, 1_000)
        assertEquals("family · Bob wrote", line.show(own, 1_000))
        line.apply(note().copy(name = "Bob"), "family", false, own, 2_000)
        assertEquals("family · Bob: On my way", line.show(own, 2_000))
    }

    @Test fun aNoteAlertsUnlessQuiet() {
        assertEquals(ElsewhereLine.Act.ALERT, line.apply(note(), "family", false, own, 1_000))
        assertEquals(ElsewhereLine.Act.LINE, line.apply(note("1111222233334444", at = 1_764_792_000_001, quiet = true), "family", false, own, 2_000))
    }

    @Test fun aNoteNeverCoversAnotherTurnsTurnLine() {
        line.apply(turn("1111222233334444"), "kitchen", false, own, 1_000)
        assertEquals(ElsewhereLine.Act.NOTHING, line.apply(note(), "family", false, own, 2_000))
        assertEquals("kitchen · Pat is talking", line.show(own, 2_000))
    }

    @Test fun onlyAnUpdateThatIsntQuietAlerts() {
        assertEquals(ElsewhereLine.Act.ALERT, line.apply(turn(), "family", false, own, 1_000))
        assertEquals(ElsewhereLine.Act.LINE, line.apply(transcript(quiet = true), "family", false, own, 2_000))
        assertEquals("family · Pat: Dinner's ready", line.show(own, 2_000))
    }

    /** The R1 plays the shared [Sounds.notice] (#608), so its notes are the puck's. */
    @Test fun theNoticeToneIsThePucks() {
        val h = File("../../core/sounds.h").readText()
        fun def(name: String) = Regex("#define $name (\\d+)").find(h)!!.groupValues[1].toDouble()
        assertEquals(def("PR_NOTICE_HZ_LOW"), Sounds.NOTICE_LOW_HZ, 0.0)
        assertEquals(def("PR_NOTICE_HZ_HIGH"), Sounds.NOTICE_HIGH_HZ, 0.0)
        assertEquals(def("PR_NOTICE_MS"), Sounds.NOTICE_NOTE_MS.toDouble(), 0.0)
        assertEquals(def("PR_NOTICE_GAP_MS"), Sounds.NOTICE_GAP_MS.toDouble(), 0.0)
    }
}
