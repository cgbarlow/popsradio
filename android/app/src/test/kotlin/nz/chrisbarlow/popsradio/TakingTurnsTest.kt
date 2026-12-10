package nz.chrisbarlow.popsradio

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Taking turns and the Line (#694, RFC 0013, docs/client-behaviour.md "Taking turns"), with
 * core/test_turns.c's rules: reading `turns` and `line`, this Radio's place, and its lines.
 */
class TakingTurnsTest {
    private fun read(t: TakingTurns, s: String, now: Long = 0) = t.read(JSONObject(s), now)

    private val names = mapOf(1 to "Ann", 2 to "Pop", 3 to "Bob", 4 to "Cat", 5 to "Dan")

    /** Joined as 2 on a Line up Channel, Ann (1) talking, with [line] waiting. */
    private fun lineUp(line: String = "[]") = TakingTurns().also {
        read(it, """{"t":"joined","v":1,"you":2,"members":[],"talking":1,"private":false,"turns":"line-up","line":$line}""")
    }

    @Test fun turnsInJoined() {
        val t = lineUp()
        assertTrue(t.lineUp)
        assertEquals(2, t.you)
        assertEquals(1, t.talker)
        assertTrue(t.othersFloor)
        for (other in listOf(""""break-in"""", """"queue"""", "null", "5")) {
            read(t, """{"t":"joined","you":2,"members":[],"talking":null,"turns":$other}""")
            assertFalse("turns $other", t.lineUp) // anything else is Break in
        }
        read(t, """{"t":"joined","you":2,"members":[],"talking":null}""")
        assertFalse(t.lineUp) // none: a service that predates it
        assertEquals("Taking turns: Break in", t.settingsLine)
    }

    @Test fun joinedShowsNoNotice() {
        val t = lineUp()
        assertNull(t.notice(0))
        assertEquals("Taking turns: Line up", t.settingsLine)
    }

    @Test fun theLineInJoinedOnlyWhenLineUp() {
        assertEquals(listOf(3, 2), lineUp("[3,2]").line)
        val t = TakingTurns()
        read(t, """{"t":"joined","you":2,"members":[],"talking":1,"turns":"break-in","line":[3,2]}""")
        assertEquals(emptyList<Int>(), t.line)
        assertEquals(0, t.place())
    }

    @Test fun anEntryThatIsntASenderIdIsSkipped() {
        val t = lineUp("""[3,"4",-1,1.5,65536,null,2]""")
        assertEquals(listOf(3, 2), t.line)
        assertEquals(2, t.place())
    }

    @Test fun joiningAndThePlace() {
        val t = lineUp()
        assertEquals(0, t.place())
        assertNull(t.placeLine())
        assertEquals(TakingTurns.Change.LINE, read(t, """{"t":"line","order":[2]}"""))
        assertEquals(1, t.place())
        assertEquals("You're next", t.placeLine())
        read(t, """{"t":"line","order":[3,2]}""")
        assertEquals("You're 2nd in line", t.placeLine())
        read(t, """{"t":"line","order":[3,4,2]}""")
        assertEquals("You're 3rd in line", t.placeLine())
        read(t, """{"t":"line","order":[3,4,5,1,2]}""")
        assertEquals("You're 5th in line", t.placeLine())
        read(t, """{"t":"line","order":[]}""")
        assertEquals(0, t.place())
    }

    @Test fun ordinals() {
        assertEquals(listOf("1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "111th"),
            listOf(1, 2, 3, 4, 11, 12, 13, 21, 22, 111).map(TakingTurns::ordinal))
    }

    @Test fun aLineWithoutAnOrderArrayIsIgnored() {
        val t = lineUp("[2]")
        assertNull(read(t, """{"t":"line"}"""))
        assertNull(read(t, """{"t":"line","order":"2"}"""))
        assertEquals(listOf(2), t.line)
    }

    @Test fun everyoneSeesTheLine() {
        val t = lineUp("[3,4]")
        assertEquals("Next: Bob, Cat", t.nextLine(names::get))
        read(t, """{"t":"line","order":[3,2,4]}""")
        assertEquals("Next: Bob, Cat", t.nextLine(names::get)) // never this Radio
        read(t, """{"t":"line","order":[3,9,4]}""")
        assertEquals("Next: Bob, Cat", t.nextLine(names::get)) // nor a Member not on the Channel
        read(t, """{"t":"line","order":[2]}""")
        assertNull(t.nextLine(names::get))
    }

    @Test fun theTalkerSeesWhoIsWaiting() {
        val t = lineUp()
        assertNull(t.waitingLine(names::get))
        read(t, """{"t":"line","order":[3]}""")
        assertEquals("Bob is waiting", t.waitingLine(names::get))
        read(t, """{"t":"line","order":[3,4]}""")
        assertEquals("Bob and Cat are waiting", t.waitingLine(names::get))
        read(t, """{"t":"line","order":[3,4,5]}""")
        assertEquals("Bob and 2 more are waiting", t.waitingLine(names::get))
    }

    @Test fun aChangeOfSettingShowsFor5sSilently() {
        val t = TakingTurns()
        read(t, """{"t":"joined","you":2,"members":[],"talking":null,"turns":"break-in"}""")
        assertEquals(TakingTurns.Change.NOTICE, read(t, """{"t":"turns","mode":"line-up"}""", 1_000))
        assertTrue(t.lineUp)
        assertEquals("Taking turns is now Line up", t.notice(1_000))
        assertEquals(1L, t.noticeLeft(5_999))
        assertEquals("Taking turns is now Line up", t.notice(5_999))
        assertNull(t.notice(6_000))
        assertNull(t.noticeLeft(6_000))
        assertNull(read(t, """{"t":"turns","mode":"line-up"}""", 7_000)) // no change: nothing to show
        assertNull(t.notice(7_000))
    }

    @Test fun aChangeToBreakInEmptiesTheLine() {
        val t = lineUp("[3,2]")
        assertEquals(TakingTurns.Change.NOTICE, read(t, """{"t":"turns","mode":"queue"}"""))
        assertFalse(t.lineUp)
        assertEquals(emptyList<Int>(), t.line)
        assertEquals("Taking turns is now Break in", t.notice(0))
    }

    @Test fun whoHoldsTheFloor() {
        val t = lineUp()
        read(t, """{"t":"end","who":1,"reason":"end"}""")
        assertNull(t.talker)
        assertFalse(t.othersFloor)
        read(t, """{"t":"talking","who":3,"limit":60000}""")
        assertTrue(t.othersFloor)
        read(t, """{"t":"granted","limit":60000}""")
        assertEquals(2, t.talker)
        assertFalse(t.othersFloor) // our own
    }

    @Test fun offTheChannel() {
        val t = lineUp("[2]")
        t.clear()
        assertEquals(0, t.place())
        assertNull(t.talker)
        assertTrue(t.lineUp) // until the next joined says
    }

    // Your turn from the Line (#727, RFC 0014), as core/test_turns.c's.

    @Test fun withinInGrantedOpensTheWindow() {
        val t = lineUp("[2]")
        read(t, """{"t":"end","who":1,"reason":"end"}""", 1_000)
        read(t, """{"t":"granted","limit":60000,"within":5000}""", 1_000)
        assertTrue(t.yourTurn)
        assertEquals(5, t.window(1_000))
        assertEquals("Your turn: hold to talk", t.yourTurnLine(1_000))
        assertEquals("Your turn: go ahead", t.yourTurnLine(1_000, open = true)) // an open Radio's (#728)
        assertEquals(5, t.window(1_999))
        assertEquals(4, t.window(2_000))
        assertEquals(1, t.window(5_999))
        assertEquals(1L, t.windowLeft(5_999))
        assertEquals(0, t.window(6_000))
        assertNull(t.windowLeft(6_000))
        assertNull(t.yourTurnLine(6_000))
    }

    @Test fun theWindowsFigureChangesEachSecond() {
        val t = lineUp()
        read(t, """{"t":"granted","within":5000}""", 0)
        assertEquals(1_000L, t.nextChange(0))
        assertEquals(1L, t.nextChange(999))
        assertEquals(1_000L, t.nextChange(1_000))
        assertEquals(1L, t.nextChange(4_999))
        assertNull(t.nextChange(5_000))
    }

    @Test fun aGrantWithoutAGoodWithinIsAPlainOne() {
        val t = lineUp()
        for (w in listOf("", ""","within":"5000"""", ""","within":-1""", ""","within":1.5""", ""","within":86400001""", ""","within":null""")) {
            read(t, """{"t":"granted","limit":60000$w}""")
            assertFalse("within $w", t.yourTurn)
            assertEquals(0, t.window(0))
        }
        read(t, """{"t":"granted","within":86400000}""")
        assertTrue(t.yourTurn)
    }

    @Test fun endClosesTheWindow() {
        val t = lineUp()
        read(t, """{"t":"granted","within":5000}""")
        read(t, """{"t":"end","who":2,"reason":"silence"}""")
        assertFalse(t.yourTurn)
        assertNull(t.yourTurnLine(0))
    }

    @Test fun missedYourTurnShowsFor5sSilently() {
        val t = lineUp()
        assertNull(t.missedLine(0))
        t.missed(1_000)
        assertEquals("Missed your turn", t.missedLine(1_000))
        assertEquals("Missed your turn", t.missedLine(5_999))
        assertEquals(5_000L, t.nextChange(1_000))
        assertNull(t.missedLine(6_000))
        assertNull(t.nextChange(6_000))
        t.missed(7_000)
        read(t, """{"t":"joined","you":2,"members":[],"talking":null,"turns":"line-up"}""", 7_001)
        assertNull(t.missedLine(7_001)) // a join clears it
        t.missed(8_000)
        read(t, """{"t":"granted","limit":60000}""", 8_001)
        assertNull(t.missedLine(8_001)) // and so does a Turn of its own
    }

    @Test fun otherMessagesAreLeftAlone() {
        val t = lineUp("[2]")
        assertNull(read(t, """{"t":"member","id":3,"name":"Bob","present":true}"""))
        assertNull(read(t, """{"t":"talking"}"""))
        assertEquals(1, t.talker)
        assertEquals(1, t.place())
    }
}
