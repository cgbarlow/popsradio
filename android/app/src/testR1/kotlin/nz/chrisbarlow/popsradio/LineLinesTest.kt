package nz.chrisbarlow.popsradio

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The R1's lines for the Line (#696, RFC 0014, docs/client-behaviour.md "Taking turns"). */
class LineLinesTest {
    private val you = 1
    private val pop = 2
    private val bob = 3
    private val cat = 4
    private val names = mapOf(you to "Nana", pop to "Pop", bob to "Bob", cat to "Cat")
    private val name = { id: Int -> names[id] }
    private var now = 10_000L

    private fun turns(talking: Int?, vararg line: Int): TakingTurns {
        val joined = JSONObject().put("t", "joined").put("you", you).put("turns", "line-up")
            .put("line", org.json.JSONArray(line.toList()))
        if (talking != null) joined.put("talking", talking)
        return TakingTurns().apply { read(joined, now) }
    }

    private fun granted(t: TakingTurns, within: Int?) =
        t.read(JSONObject().put("t", "granted").apply { if (within != null) put("within", within) }, now)

    @Test fun inTheLineListeningSaysItsPlace() {
        assertEquals("You're next", LineLines.line(RadioState.LISTENING, turns(pop, you, bob), inLine = true, yourTurn = false, open = false, now, name))
        assertEquals("You're 2nd in line", LineLines.line(RadioState.LISTENING, turns(pop, bob, you), inLine = true, yourTurn = false, open = false, now, name))
    }

    @Test fun everyoneElseListeningSeesWhoIsNext() {
        assertEquals("Next: Bob, Cat", LineLines.line(RadioState.LISTENING, turns(pop, bob, cat), inLine = false, yourTurn = false, open = false, now, name))
        assertNull(LineLines.line(RadioState.LISTENING, turns(pop), inLine = false, yourTurn = false, open = false, now, name))
    }

    @Test fun theTalkerSeesWhoIsWaiting() {
        assertEquals("Bob is waiting", LineLines.line(RadioState.TALKING, turns(you, bob), inLine = false, yourTurn = false, open = false, now, name))
    }

    @Test fun yourTurnAtPushSaysHoldToTalk() {
        val t = turns(null)
        granted(t, 5_000)
        assertEquals("Your turn: hold to talk", LineLines.line(RadioState.TALKING, t, inLine = false, yourTurn = true, open = false, now, name))
        assertNull("the window passed", LineLines.line(RadioState.TALKING, t, inLine = false, yourTurn = true, open = false, now + 5_000, name))
    }

    @Test fun yourTurnAtOpenSaysGoAhead() {
        val t = turns(null)
        granted(t, 5_000)
        assertEquals("Your turn: go ahead", LineLines.line(RadioState.TALKING, t, inLine = false, yourTurn = true, open = true, now, name))
    }

    @Test fun missedYourTurnShowsFor5s() {
        val t = turns(null)
        t.missed(now)
        assertEquals("Missed your turn", LineLines.line(RadioState.READY, t, inLine = false, yourTurn = false, open = false, now + 4_999, name))
        assertNull(LineLines.line(RadioState.READY, t, inLine = false, yourTurn = false, open = false, now + 5_000, name))
        assertEquals("Missed your turn", LineLines.line(RadioState.LISTENING, t, inLine = false, yourTurn = false, open = false, now, name))
    }

    @Test fun otherStatesShowNoLine() {
        assertNull(LineLines.line(RadioState.CONNECTING, turns(pop, you), inLine = true, yourTurn = false, open = false, now, name))
        assertNull(LineLines.line(null, turns(pop, you), inLine = true, yourTurn = false, open = false, now, name))
    }

    @Test fun yourTurnShowsItsSecondsBesideTalking() {
        val t = turns(null)
        granted(t, 5_000)
        assertEquals("TALKING 5", OpenLines.word(RadioState.TALKING, null, now, window = t.window(now)))
        assertEquals("TALKING 1", OpenLines.word(RadioState.TALKING, null, now + 4_001, window = t.window(now + 4_001)))
        assertEquals("TALKING", OpenLines.word(RadioState.TALKING, null, now + 5_000, window = t.window(now + 5_000)))
    }

    @Test fun theButtonInTheLine() {
        assertEquals("IN LINE\nTap to leave", LineLines.BUTTON)
    }

    @Test fun theTurnsNoticeComesAfterPrivatesBannerAndBeforeOpens() {
        assertEquals("Nana turned Private on", OpenLines.banner("Nana turned Private on", "Pop opened the Channel", "Taking turns is now Line up"))
        assertEquals("Taking turns is now Line up", OpenLines.banner(null, "Pop opened the Channel", "Taking turns is now Line up"))
        assertEquals("Pop opened the Channel", OpenLines.banner(null, "Pop opened the Channel", null))
    }
}
