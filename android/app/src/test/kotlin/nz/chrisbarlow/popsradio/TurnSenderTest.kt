package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import nz.chrisbarlow.popsradio.TurnSender.Grant.LIVE
import nz.chrisbarlow.popsradio.TurnSender.Grant.SPENT

/** The Talker's side of a Turn, as protocol v0.1 sets out (Turn-taking, Pre-roll). */
class TurnSenderTest {
    /** A source that hands over whatever the test queues, and records what it was told. */
    private class FakeSource : FrameSource {
        val queued = ArrayDeque<ByteArray>()
        val calls = mutableListOf<String>()
        override fun start() { calls += "start" }
        override fun stop() { calls += "stop" }
        override fun discard() { calls += "discard"; queued.clear() }
        override fun drain(): List<SourceFrame> = buildList { while (queued.isNotEmpty()) add(SourceFrame.pcm(queued.removeFirst())) }
    }

    private val wire = mutableListOf<String>()
    private lateinit var source: FakeSource
    private lateinit var turn: TurnSender

    @Before fun setUp() {
        source = FakeSource()
        turn = TurnSender(source, object : TurnSender.Out {
            override fun floor(line: Boolean) { wire += if (line) "floor line" else "floor" }
            override fun end() { wire += "end" }
            override fun frame(bytes: ByteArray, pcm: ByteArray) {
                val h = FrameHeader.read(bytes)!!
                wire += "frame s${h.sender} t${h.spurt} q${h.seq} a${bytes[8]}"
            }
        })
        turn.you = 4
    }

    private fun audio(vararg tags: Int) = tags.forEach { source.queued += byteArrayOf(it.toByte()) }

    @Test fun buttonDownStartsTheSourceAndAsksForTheFloor() {
        turn.down()
        assertEquals(listOf("start"), source.calls)
        assertEquals(listOf("floor"), wire)
    }

    @Test fun preRollGoesOutFromSeq0OnGrantedThenLive() {
        turn.down()
        audio(1, 2, 3) // captured before granted
        assertEquals(listOf("floor"), wire)
        turn.granted()
        audio(4)
        turn.tick()
        turn.up()
        assertEquals(listOf("floor", "frame s4 t0 q0 a1", "frame s4 t0 q1 a2", "frame s4 t0 q2 a3", "frame s4 t0 q3 a4", "end"), wire)
    }

    @Test fun nothingIsSentBeforeGranted() {
        turn.down()
        audio(1)
        turn.tick()
        assertEquals(listOf("floor"), wire)
    }

    @Test fun deniedThrowsThePreRollAway() {
        turn.down()
        audio(1, 2)
        turn.denied()
        turn.tick()
        assertEquals(listOf("floor"), wire)
        assertTrue("discard" in source.calls)
        assertEquals(TurnSender.State.IDLE, turn.state)
    }

    @Test fun releasedBeforeGrantedStillSendsItsAudioThenEnd() {
        turn.down()
        audio(1, 2)
        turn.up()
        assertEquals(listOf("floor"), wire) // waits for the answer
        assertEquals(SPENT, turn.granted()) // the Turn is already over: no chirp
        assertEquals(listOf("floor", "frame s4 t0 q0 a1", "frame s4 t0 q1 a2", "end"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
    }

    @Test fun grantedWhileHeldSaysTheTurnIsLive() {
        turn.down()
        assertEquals(LIVE, turn.granted())
        assertEquals(TurnSender.State.SENDING, turn.state)
    }

    @Test fun eachFloorIsTheNextSpurtAndSeqStartsAgain() {
        turn.down(); turn.granted(); audio(1); turn.up()
        turn.down(); turn.granted(); audio(2); turn.up()
        assertEquals(listOf("floor", "frame s4 t0 q0 a1", "end", "floor", "frame s4 t1 q0 a2", "end"), wire)
    }

    @Test fun spurtWrapsAfter65535() {
        turn.spurt = 65534 // the next floor is 65535, then 0
        turn.down(); turn.granted(); audio(1); turn.up()
        turn.down(); turn.granted(); audio(2); turn.up()
        assertTrue("frame s4 t65535 q0 a1" in wire)
        assertTrue("frame s4 t0 q0 a2" in wire)
    }

    @Test fun theServiceEndingOurTurnStopsSending() {
        turn.down(); turn.granted()
        turn.endedByService()
        audio(1)
        turn.tick()
        turn.up()
        assertEquals(listOf("floor"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
    }

    @Test fun aPressWhileTheLastOneAwaitsGrantedAsksOnceItsEndHasGone() {
        turn.down(); audio(1); turn.up() // released before granted
        turn.down()                      // pressed again before the answer
        assertEquals(listOf("floor"), wire)
        assertEquals(SPENT, turn.granted())      // the first press's Turn: its audio, then end
        assertEquals(listOf("floor", "frame s4 t0 q0 a1", "end", "floor"), wire)
        assertEquals(TurnSender.State.ASKING_HELD, turn.state)
        assertEquals(LIVE, turn.granted())       // the held press's own Turn
        audio(2); turn.tick()
        assertTrue("frame s4 t1 q0 a2" in wire)
    }

    @Test fun aPressWhileTheLastOneAwaitsDeniedAsksAfterTheDenial() {
        turn.down(); turn.up(); turn.down()
        turn.denied()
        assertEquals(listOf("floor", "floor"), wire)
        assertEquals(TurnSender.State.ASKING_HELD, turn.state)
    }

    @Test fun aQueuedPressReleasedBeforeTheAnswerIsForgotten() {
        turn.down(); turn.up(); turn.down(); turn.up()
        turn.granted()
        assertEquals(listOf("floor", "end"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
    }

    @Test fun aSecondDownWhileBusyIsIgnored() {
        turn.down(); turn.down()
        assertEquals(listOf("floor"), wire)
    }

    @Test fun disconnectingThrowsEverythingAway() {
        turn.down(); audio(1)
        turn.reset()
        assertEquals(SPENT, turn.granted())
        assertEquals(listOf("floor"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
    }

    @Test fun silentSourceGivesOne640ByteFrameEachTick() {
        val s = SilentSource()
        assertEquals(0, s.drain().size)
        s.start()
        val got = s.drain()
        assertEquals(1, got.size)
        assertEquals(640, got[0].payload.size)
        assertTrue(got[0].payload.all { it == 0.toByte() })
        s.stop()
        assertEquals(0, s.drain().size)
    }

    // abandon (#656): an open Turn given up before `granted`, such as by a pause.

    @Test fun abandonBeforeGrantedSendsOnlyEndWhenGranted() {
        turn.down()
        audio(1, 2)
        turn.abandon()
        assertEquals(listOf("start", "stop", "discard"), source.calls)
        assertEquals(SPENT, turn.granted()) // the Floor came anyway: given straight back, with no audio
        assertEquals(listOf("floor", "end"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
    }

    @Test fun abandonAfterTheButtonCameUpStillThrowsThePreRollAway() {
        turn.down()
        audio(1)
        turn.up()
        turn.abandon()
        turn.granted()
        assertEquals(listOf("floor", "end"), wire)
    }

    @Test fun abandonThenDeniedSendsNothing() {
        turn.down()
        turn.abandon()
        turn.denied()
        assertEquals(listOf("floor"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
    }

    @Test fun abandonDoesNothingOnceSendingOrIdle() {
        turn.abandon()
        turn.down()
        turn.granted()
        turn.abandon()
        assertEquals(TurnSender.State.SENDING, turn.state)
    }

    // Waiting in the Line (#694, RFC 0013): core/ptt.c's IN_LINE, the same table.

    @Test fun joiningTheLineSendsFloorWithLineAndCapturesNothing() {
        turn.waitInLine()
        assertEquals(listOf("floor line"), wire)
        assertEquals(emptyList<String>(), source.calls) // no capture while it waits
        assertEquals(TurnSender.State.IN_LINE, turn.state)
        assertEquals(TurnSender.Lined.JOINED, turn.line(2)) // its own id in `line`: the tone, once
        assertFalse(turn.next)
        assertEquals(null, turn.line(1)) // moving up: no second tone
        assertTrue(turn.next)
        assertEquals(listOf("floor line"), wire)
    }

    @Test fun aLineWithoutItBeforeItsOwnIdCameMeansNothing() {
        turn.waitInLine()
        assertEquals(null, turn.line(0)) // sent before its `floor` arrived
        assertEquals(TurnSender.State.IN_LINE, turn.state)
        turn.line(1)
        assertEquals(TurnSender.Lined.LEFT, turn.line(0)) // once in, out with no answer: WAIT
        assertEquals(TurnSender.State.IDLE, turn.state)
        assertFalse(turn.next)
        turn.up()
        assertEquals(listOf("floor line"), wire) // nothing to leave
    }

    // Tap to line up (#727, RFC 0014): letting go stays, a second tap leaves.

    @Test fun aTapAndLetGoStaysInTheLine() {
        turn.waitInLine()
        assertEquals(TurnSender.Lined.JOINED, turn.line(1))
        turn.up()
        assertEquals(listOf("floor line"), wire) // nothing sent
        assertEquals(TurnSender.State.IN_LINE, turn.state)
        assertTrue(turn.next)
        assertEquals(emptyList<String>(), source.calls)
        assertEquals(null, turn.line(1)) // still in: no second tone
    }

    @Test fun aSecondTapLeavesTheLineQuietly() {
        turn.waitInLine()
        turn.line(2)
        turn.up()
        turn.down(line = true) // another tap
        assertEquals(listOf("floor line", "end"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
        assertFalse(turn.next)
        turn.up()
        assertEquals(listOf("floor line", "end"), wire) // its release sends nothing more
        assertEquals(emptyList<String>(), source.calls)
    }

    @Test fun aSecondTapAsTheFloorFreesLeavesToo() {
        turn.waitInLine()
        turn.line(1)
        turn.up()
        turn.waitInLine() // the caller still sees another on the Floor
        assertEquals(listOf("floor line", "end"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
    }

    @Test fun heldThroughoutTalksAtOnceWithTwoChirps() {
        turn.waitInLine()
        turn.line(1)
        assertEquals(TurnSender.Grant.LIVE_FROM_LINE, turn.granted(within = true))
        assertEquals(TurnSender.State.SENDING, turn.state)
        assertEquals(listOf("start"), source.calls) // the Pre-roll afresh, from the grant
        audio(5)
        turn.tick()
        turn.up()
        assertEquals(listOf("floor line", "frame s4 t0 q0 a5", "end"), wire)
    }

    @Test fun yourTurnLetGoWaitsForAPress() {
        turn.waitInLine()
        turn.line(1)
        turn.up()
        assertEquals(TurnSender.Grant.YOUR_TURN, turn.granted(within = true))
        assertEquals(TurnSender.State.YOUR_TURN, turn.state)
        assertFalse(turn.next)
        assertEquals(emptyList<String>(), source.calls) // nothing captured until a press
        audio(9)
        turn.tick()
        assertEquals(listOf("floor line"), wire)
    }

    @Test fun aPressInTheWindowTalksFromThePress() {
        turn.waitInLine()
        turn.line(1)
        turn.up()
        turn.granted(within = true)
        turn.down()
        assertEquals(TurnSender.State.SENDING, turn.state)
        assertEquals(listOf("start"), source.calls)
        audio(3, 4)
        turn.tick()
        turn.up()
        // The same spurt as its `floor`, from seq 0, and no second `floor`.
        assertEquals(listOf("floor line", "frame s4 t0 q0 a3", "frame s4 t0 q1 a4", "end"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
    }

    @Test fun aMissedTurnSendsNothing() {
        turn.waitInLine()
        turn.line(1)
        turn.up()
        turn.granted(within = true)
        assertTrue(turn.endedByService()) // `end` `silence`: no Frame in the window
        assertEquals(TurnSender.State.IDLE, turn.state)
        assertEquals(listOf("floor line"), wire)
        assertEquals(emptyList<String>(), source.calls)
        turn.waitInLine() // a tap joins again, at the back
        assertEquals(listOf("floor line", "floor line"), wire)
    }

    @Test fun theWindowPassingByOurClockMissesTheTurnQuietly() {
        turn.waitInLine()
        turn.line(1)
        turn.up()
        turn.granted(within = true)
        assertTrue(turn.windowPassed())
        assertEquals(TurnSender.State.IDLE, turn.state)
        assertFalse(turn.endedByService()) // the service's `end` that follows: already out
        assertFalse(turn.windowPassed())
        assertEquals(listOf("floor line"), wire)
    }

    @Test fun anEndedTurnOfOurOwnIsNotAMissedOne() {
        turn.down(); turn.granted()
        assertFalse(turn.endedByService())
        assertFalse(turn.windowPassed())
    }

    @Test fun aGrantWithNoWithinWhileLetGoGivesTheTurnUp() {
        turn.waitInLine()
        turn.line(1)
        turn.up()
        assertEquals(TurnSender.Grant.MISSED, turn.granted()) // a service before RFC 0014
        assertEquals(listOf("floor line", "end"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
        assertEquals(emptyList<String>(), source.calls)
    }

    @Test fun aDropInYourTurnForgetsIt() {
        turn.waitInLine(); turn.line(1); turn.up()
        turn.granted(within = true)
        turn.reset()
        assertEquals(TurnSender.State.IDLE, turn.state)
        assertEquals(emptyList<String>(), source.calls)
    }

    @Test fun grantedFromTheLineStartsThePreRollAfresh() {
        turn.waitInLine()
        turn.line(1)
        assertTrue(turn.next)
        assertEquals(LIVE, turn.granted())
        assertEquals(listOf("start"), source.calls) // capture starts at `granted`, from nothing
        assertFalse(turn.next)
        audio(7)
        turn.tick()
        turn.up()
        assertEquals(listOf("floor line", "frame s4 t0 q0 a7", "end"), wire)
    }

    @Test fun deniedInTheLine() {
        turn.waitInLine()
        turn.line(1)
        turn.denied() // the Line was full, or the Channel became Break in
        assertEquals(TurnSender.State.IDLE, turn.state)
        assertFalse(turn.next)
        assertEquals(emptyList<String>(), source.calls)
        turn.up()
        assertEquals(listOf("floor line"), wire)
    }

    @Test fun aPlainAskPutInTheLineStopsCapturing() {
        turn.down(line = true) // the Floor looked free: captured, as any press
        assertEquals(listOf("floor line"), wire)
        audio(1, 2)
        assertEquals(TurnSender.Lined.JOINED, turn.line(1)) // someone else got there first
        assertEquals(TurnSender.State.IN_LINE, turn.state)
        assertEquals(listOf("start", "stop", "discard"), source.calls)
        turn.granted()
        audio(3)
        turn.tick()
        assertEquals(listOf("floor line", "frame s4 t0 q0 a3"), wire) // the old Pre-roll is gone
    }

    @Test fun aPlainAskLetGoThenPutInTheLineStaysThere() {
        turn.down(line = true)
        audio(1)
        turn.up()
        assertEquals(TurnSender.Lined.JOINED, turn.line(1)) // as a tap: the in-line tone
        assertEquals(listOf("floor line"), wire)
        assertEquals(TurnSender.State.IN_LINE, turn.state)
        assertEquals(TurnSender.Grant.YOUR_TURN, turn.granted(within = true)) // let go: hold to talk
        assertEquals(listOf("floor line"), wire) // the old Pre-roll is gone
    }

    @Test fun theLineMeansNothingOutsideAPress() {
        assertEquals(null, turn.line(1))
        turn.down()
        turn.granted()
        assertEquals(null, turn.line(1))
        assertEquals(TurnSender.State.SENDING, turn.state)
    }

    @Test fun eachWaitIsANewSpurt() {
        turn.waitInLine()
        turn.up()
        turn.down(line = true) // leaves
        turn.up()
        turn.waitInLine()
        turn.granted()
        audio(1)
        turn.tick()
        assertEquals(listOf("floor line", "end", "floor line", "frame s4 t1 q0 a1"), wire)
    }

    @Test fun aDropForgetsTheLine() {
        turn.waitInLine()
        turn.line(1)
        turn.reset()
        assertEquals(TurnSender.State.IDLE, turn.state)
        assertFalse(turn.next)
        assertEquals(emptyList<String>(), source.calls)
    }

    @Test fun aBreakInPressIsUnchanged() {
        turn.down()
        assertEquals(listOf("floor"), wire) // no `line`
        turn.denied()
        assertEquals(listOf("start", "stop", "discard"), source.calls)
    }

    // An open Radio's tap (#728): into the Line let go, out with `end`, and its turn from the
    // Line started by speech (a down) or given up.

    @Test fun anOpenTapWaitsInTheLineLetGo() {
        assertTrue(turn.tapInLine())
        assertEquals(listOf("floor line"), wire)
        assertEquals(TurnSender.State.IN_LINE, turn.state)
        assertEquals(emptyList<String>(), source.calls) // nothing captured
        // Let go already: a grant with `within` is your turn, not a live Turn.
        assertEquals(TurnSender.Grant.YOUR_TURN, turn.granted(within = true))
        // Speech starts it: the source from now, and live.
        turn.down()
        audio(1)
        turn.tick()
        assertEquals(listOf("floor line", "frame s4 t0 q0 a1"), wire)
        assertEquals(TurnSender.State.SENDING, turn.state)
    }

    @Test fun anOpenTapOnlyFromIdle() {
        turn.down()
        assertFalse(turn.tapInLine())
        assertEquals(listOf("floor"), wire)
    }

    @Test fun leavingTheLineOrYourTurnSendsEnd() {
        assertFalse(turn.leave()) // not in it: nothing
        turn.tapInLine()
        assertTrue(turn.leave())
        assertEquals(listOf("floor line", "end"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
        // Its turn from the Line, given up before speaking.
        turn.tapInLine()
        turn.granted(within = true)
        assertTrue(turn.leave())
        assertEquals(listOf("floor line", "end", "floor line", "end"), wire)
        assertEquals(TurnSender.State.IDLE, turn.state)
        // A grant with no `within` sent `end` already: nothing more.
        turn.tapInLine()
        assertEquals(TurnSender.Grant.MISSED, turn.granted(within = false))
        assertFalse(turn.leave())
        assertEquals(listOf("floor line", "end", "floor line", "end", "floor line", "end"), wire)
    }
}
