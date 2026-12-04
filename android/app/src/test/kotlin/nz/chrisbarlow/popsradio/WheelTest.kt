package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The R1's wheel turns smoothly and sends DPAD up and down about 100 ms apart: a short
 * deliberate turn is 5 or 6 events (measured on R1 B with getevent, 3 December 2026),
 * so it counts events, not presses. These tests use the app's defaults.
 */
class WheelTest {
    private val wheel = Wheel()
    private var now = 0L

    /** [n] events in [dir], 100 ms apart, as the R1 sends them; returns the moves they made. */
    private fun turn(dir: Int, n: Int): List<Int> = (1..n).mapNotNull { now += 100; wheel.step(dir, now) }

    @Test fun aShortTurnMovesOnce() = assertEquals(listOf(1), turn(+1, 6))

    @Test fun aShorterTurnStillMovesOnce() = assertEquals(listOf(1), turn(+1, 4))

    @Test fun aLongerTurnStillMovesOnce() = assertEquals(listOf(1), turn(+1, 8))

    @Test fun aNudgeDoesNothing() = assertEquals(emptyList<Int>(), turn(+1, 3))

    @Test fun downMovesTheOtherWay() = assertEquals(listOf(-1), turn(-1, 6))

    @Test fun twoShortTurnsInOneGoMoveTwice() = assertEquals(listOf(1, 1), turn(+1, 12))

    @Test fun shortTurnsWithAPauseBetweenEachMoveOnce() {
        assertEquals(listOf(1), turn(+1, 5)); now += 1000
        assertEquals(listOf(1), turn(+1, 6))
    }

    @Test fun aLeftoverNudgeIsForgottenAfterAPause() {
        assertEquals(emptyList<Int>(), turn(+1, 3)); now += 1000
        assertEquals(emptyList<Int>(), turn(+1, 3))
    }

    @Test fun turningBackStartsCountingAgain() {
        assertEquals(emptyList<Int>(), turn(+1, 3))
        assertEquals(listOf(-1), turn(-1, 5))
    }

    // #110: a turn on a sleeping R1 wakes the screen. Android swallows the event that woke
    // it, and the app ignores the rest of that turn, so the first turn only wakes it.
    @Test fun theTurnThatWokeTheScreenDoesNotMove() {
        wheel.woke(now)
        assertEquals(emptyList<Int>(), turn(+1, 8))
    }

    @Test fun theTurnThatWokeTheScreenIsIgnoredEvenIfItTurnsBack() {
        wheel.woke(now)
        assertEquals(emptyList<Int>(), turn(+1, 3) + turn(-1, 6))
    }

    @Test fun theNextTurnAfterWakingMoves() {
        wheel.woke(now)
        assertEquals(emptyList<Int>(), turn(+1, 6)); now += 1000
        assertEquals(listOf(1), turn(+1, 6))
    }

    @Test fun aWakeWithNoTurnSoonLeavesTheNextTurnAlone() {
        wheel.woke(now); now += 1000
        assertEquals(listOf(1), turn(+1, 6))
    }

    @Test fun eventsAlreadyCountedBeforeTheWakeIsSeenDoNotAddUp() {
        turn(+1, 2) // read before the radio screen heard that the screen woke
        wheel.woke(now)
        assertEquals(emptyList<Int>(), turn(+1, 6))
    }

    @Test fun channelsWrapAround() {
        val list = listOf("family", "test")
        assertEquals("test", Wheel.next(list, "family", +1))
        assertEquals("family", Wheel.next(list, "test", +1))
        assertEquals("test", Wheel.next(list, "family", -1))
    }

    @Test fun aChannelNotInTheListMovesToTheStart() =
        assertEquals("family", Wheel.next(listOf("family", "test"), "other", +1))
}
