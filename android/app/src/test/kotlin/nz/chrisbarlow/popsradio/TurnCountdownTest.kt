package nz.chrisbarlow.popsradio

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The Turn's countdown (#693, RFC 0013, docs/client-behaviour.md "The countdown"), with
 * core/test_turns.c's rounding: the seconds left rounded up, shown from 10 down to 1.
 */
class TurnCountdownTest {
    private fun read(c: TurnCountdown, s: String, now: Long) = c.read(JSONObject(s), now)

    private fun granted(limit: Int, now: Long = 0) =
        TurnCountdown().also { read(it, """{"t":"granted","limit":$limit}""", now) }

    @Test fun tenDownToOne() {
        val c = granted(60_000)
        assertEquals(0, c.seconds(0))
        assertEquals(0, c.seconds(49_999)) // 10,001 ms left: nothing yet
        assertEquals(10, c.seconds(50_000)) // 10,000 left
        assertEquals(10, c.seconds(50_999)) // 9,001 left
        assertEquals(9, c.seconds(51_000)) // 9,000 left
        assertEquals(8, c.seconds(52_500))
        assertEquals(1, c.seconds(59_999)) // 1 left
        assertEquals(0, c.seconds(60_000)) // 0 left: the service ends it
        assertEquals(0, c.seconds(65_000))
    }

    @Test fun everyFigureFromTenToOneShows() {
        val c = granted(10_000)
        assertEquals((10 downTo 1).toList(), (0 until 10).map { c.seconds(it * 1_000L) })
    }

    @Test fun countedFromWhenTheMessageCame() {
        val c = granted(30_000, now = 100_000)
        assertEquals(0, c.seconds(119_999))
        assertEquals(10, c.seconds(120_000))
        assertEquals(1, c.seconds(129_999))
    }

    @Test fun grantedIsThisRadiosOwnTalkingAnothers() {
        val c = granted(5_000)
        assertTrue(c.mine)
        read(c, """{"t":"talking","who":2,"limit":5000}""", 0)
        assertFalse(c.mine)
        assertEquals(2, c.talker)
        assertEquals(5, c.seconds(0))
    }

    @Test fun noneWithoutLimit() {
        val c = TurnCountdown()
        read(c, """{"t":"granted"}""", 0)
        assertEquals(0, c.seconds(55_000))
        read(c, """{"t":"talking","who":2}""", 0)
        assertEquals(0, c.seconds(55_000))
        read(c, """{"t":"joined","v":1,"you":3,"members":[],"talking":2}""", 0)
        assertEquals(0, c.seconds(55_000))
        assertNull(c.nextChange(0))
    }

    @Test fun aLimitThatIsntOneIsNoCountdown() {
        for (bad in listOf("-1", "1.5", "\"5000\"", "null", "86400001", "true", "9999999999")) {
            val c = TurnCountdown()
            read(c, """{"t":"granted","limit":$bad}""", 0)
            assertEquals("limit $bad", 0, c.seconds(0))
            assertNull("limit $bad", c.nextChange(0))
        }
        assertEquals(5, granted(5_000).seconds(0))
        assertEquals(0, granted(86_400_000).seconds(0)) // the most there is: counted, but far off
        assertEquals(0, granted(0).seconds(0))
    }

    @Test fun anotherLimitReplacesTheLast() {
        val c = granted(60_000)
        read(c, """{"t":"talking","who":4,"limit":8000}""", 1_000)
        assertEquals(8, c.seconds(1_000))
        read(c, """{"t":"talking","who":4}""", 2_000) // a later one without: no countdown
        assertEquals(0, c.seconds(2_000))
    }

    @Test fun clearedOnEnd() {
        val c = granted(5_000)
        read(c, """{"t":"end","who":3,"reason":"limit"}""", 1_000)
        assertEquals(0, c.seconds(1_000))
        assertNull(c.talker)
        assertFalse(c.mine)
        assertNull(c.nextChange(1_000))
    }

    @Test fun clearedOffTheChannel() {
        val c = granted(5_000)
        c.clear()
        assertEquals(0, c.seconds(0))
    }

    @Test fun joinedWithATalkerAndALimit() {
        val c = TurnCountdown()
        read(c, """{"t":"joined","v":1,"you":3,"members":[],"talking":1,"limit":21400}""", 0)
        assertFalse(c.mine)
        assertEquals(1, c.talker)
        assertEquals(10, c.seconds(11_400))
        read(c, """{"t":"joined","v":1,"you":3,"members":[],"talking":3,"limit":4000}""", 0)
        assertTrue(c.mine)
        assertEquals(4, c.seconds(0))
    }

    @Test fun talkingNamingThisRadioIsItsOwn() {
        val c = TurnCountdown()
        read(c, """{"t":"joined","v":1,"you":3,"members":[],"talking":null}""", 0)
        read(c, """{"t":"talking","who":3,"limit":9000}""", 0)
        assertTrue(c.mine)
        read(c, """{"t":"granted","limit":9000}""", 0)
        assertEquals(3, c.talker)
    }

    @Test fun joinedWithNobodyTalkingClearsIt() {
        val c = granted(5_000)
        read(c, """{"t":"joined","v":1,"you":3,"members":[],"talking":null,"limit":5000}""", 0)
        assertEquals(0, c.seconds(0))
        assertNull(c.talker)
    }

    @Test fun otherMessagesAreLeftAlone() {
        val c = granted(5_000)
        assertFalse(read(c, """{"t":"member","id":2,"name":"Bob","present":true}""", 0))
        assertFalse(read(c, """{"t":"talking","limit":3000}""", 0)) // no who: ignored, as ChannelClient does
        assertEquals(5, c.seconds(0))
        assertTrue(c.mine)
    }

    @Test fun nextChangeIsWhenTheFigureNextChanges() {
        val c = granted(60_000)
        assertEquals(50_000L, c.nextChange(0)) // to 10
        assertEquals(1_000L, c.nextChange(50_000)) // 10 to 9
        assertEquals(1L, c.nextChange(50_999))
        assertEquals(500L, c.nextChange(58_500)) // 2 to 1
        assertEquals(1_000L, c.nextChange(59_000)) // 1 to nothing
        assertNull(c.nextChange(60_000))
    }

    @Test fun theListenersLine() {
        assertEquals("Pop · 8 s left", TurnCountdown.leftLine("Pop", 8))
        assertEquals("Pop · OPEN · 1 s left", TurnCountdown.leftLine("Pop · OPEN", 1))
    }
}
