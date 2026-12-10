package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The "who's on" panel (#126): the Members on the Channel now, this R1 marked, the Talker marked. */
class WhosOnTest {
    private val w = WhosOn().apply { joined(you = 3, members = mapOf(1 to "Pop", 3 to "R1 A", 2 to "Chris"), talking = null) }

    @Test fun listsEveryMemberBySenderIdWithYouMarked() =
        assertEquals(listOf("Pop", "Chris", "R1 A (you)"), w.lines())

    @Test fun countsTheMembers() = assertEquals(3, w.count)

    @Test fun marksTheTalker() {
        w.talker = 1
        assertEquals(listOf("Pop · talking", "Chris", "R1 A (you)"), w.lines())
    }

    @Test fun marksYouTalking() {
        w.talker = 3
        assertEquals(listOf("Pop", "Chris", "R1 A (you) · talking"), w.lines())
    }

    @Test fun aTalkerFromJoinedIsMarked() {
        w.joined(you = 3, members = mapOf(1 to "Pop", 3 to "R1 A"), talking = 1)
        assertEquals(listOf("Pop · talking", "R1 A (you)"), w.lines())
    }

    @Test fun updatesLiveAsMembersComeAndGo() {
        w.member(id = 4, name = "Tone", present = true)
        assertEquals(listOf("Pop", "Chris", "R1 A (you)", "Tone"), w.lines())
        w.member(id = 2, name = "Chris", present = false)
        assertEquals(listOf("Pop", "R1 A (you)", "Tone"), w.lines())
        assertEquals(3, w.count)
    }

    @Test fun clearedWhenOffTheChannel() {
        w.talker = 1
        w.clear()
        assertEquals(emptyList<String>(), w.lines())
        assertEquals(0, w.count)
        assertEquals(null, w.talker)
    }

    @Test fun opensAndClosesAfterFiveSeconds() {
        assertFalse(w.isOpen(now = 0))
        w.open(now = 1_000)
        assertTrue(w.isOpen(now = 5_999))
        assertFalse(w.isOpen(now = 6_000))
    }

    @Test fun closesOnATap() {
        w.open(now = 0)
        w.close()
        assertFalse(w.isOpen(now = 1))
    }

    // Open Members (RFC 0012, docs/client-behaviour.md "Open mode", #654).

    @Test fun anOpenMemberIsMarkedWhereverTheListIs() {
        w.joined(you = 3, members = mapOf(1 to "Pop", 3 to "R1 A", 2 to "Chris"), talking = 1, open = setOf(1))
        assertEquals(listOf("Pop · OPEN · talking", "Chris", "R1 A (you)"), w.lines())
        assertEquals("Pop · OPEN", w.nameLine(1))
        assertEquals("Chris", w.nameLine(2))
        assertEquals(null, w.nameLine(9))
        assertTrue(w.isOpenMember(1))
        assertFalse(w.isOpenMember(2))
    }

    @Test fun readyLineSaysWhoElseIsOpen() {
        assertEquals(null, w.openLine())
        w.opened(1, on = true, now = 0)
        assertEquals("Pop is open", w.openLine())
        w.opened(2, on = true, now = 0)
        assertEquals("Pop and Chris are open", w.openLine())
        w.member(4, "Tone", present = true)
        w.opened(4, on = true, now = 0)
        assertEquals("Pop and 2 more are open", w.openLine())
    }

    @Test fun thisRadioOpenIsNotInTheReadyLineNorANotice() {
        assertFalse(w.opened(3, on = true, now = 0))
        assertEquals(listOf("Pop", "Chris", "R1 A (you) · OPEN"), w.lines())
        assertEquals(null, w.openLine())
        assertEquals(null, w.openNotice(now = 0))
    }

    @Test fun anotherMemberOpeningShowsANoticeForFiveSeconds() {
        assertTrue(w.opened(1, on = true, now = 1_000))
        assertEquals("Pop opened the Channel", w.openNotice(now = 1_000))
        assertEquals("Pop opened the Channel", w.openNotice(now = 5_999))
        assertEquals(null, w.openNotice(now = 6_000))
        assertTrue(w.opened(1, on = false, now = 7_000))
        assertEquals("Pop closed the Channel", w.openNotice(now = 7_000))
        assertEquals(listOf("Pop", "Chris", "R1 A (you)"), w.lines())
    }

    @Test fun anOpenThatChangesNothingShowsNothing() {
        assertFalse(w.opened(1, on = false, now = 0)) // not open already
        assertFalse(w.opened(9, on = true, now = 0)) // not on the Channel
        assertEquals(null, w.openNotice(now = 0))
        assertEquals(null, w.openLine())
    }

    @Test fun comingOnOrGoingOffIsNotOpen() {
        w.opened(1, on = true, now = 0)
        w.member(1, "Pop", present = false)
        assertEquals(null, w.openLine())
        w.member(1, "Pop", present = true) // a Member that comes on is never open yet
        assertFalse(w.isOpenMember(1))
    }

    @Test fun offTheChannelNobodyIsOpen() {
        w.opened(1, on = true, now = 0)
        w.clear()
        assertEquals(null, w.openNotice(now = 0))
        w.joined(you = 3, members = mapOf(1 to "Pop", 3 to "R1 A"), talking = null)
        assertEquals(null, w.openLine())
    }
}
