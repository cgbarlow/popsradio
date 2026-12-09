import XCTest
@testable import PopsRadioKit

/// The Floor's Line on a PUSH Radio (#698; RFC 0013 and 0014; docs/client-behaviour.md, "Taking
/// turns"), as core/test_turns.c checks core/ptt.c: tap to line up, letting go stays in, another
/// tap leaves, and your turn in 5 s.
final class FloorLineTests: XCTestCase {
    /// On a Line up Channel, another Member talking.
    private func listening(lineUp: Bool = true) -> Floor {
        var f = Floor()
        _ = f.handle(.linkUp)
        f.setLineUp(lineUp)
        _ = f.handle(.otherTalking)
        XCTAssertEqual(f.state, .listening)
        return f
    }

    /// Pressed into the Line, its place come back.
    private func inLine(_ place: Floor.Event = .nextInLine, line: UInt = #line) -> Floor {
        var f = listening()
        XCTAssertEqual(f.handle(.down).inOrder, [.sendFloor, .floorLine], "no capture", line: line)
        XCTAssertEqual(f.handle(place).inOrder, [.inLineTone], line: line)
        return f
    }

    func testAPressWhileAnotherTalksJoinsTheLineAndCapturesNothing() {
        var f = listening()
        XCTAssertEqual(f.handle(.down).inOrder, [.sendFloor, .floorLine])
        XCTAssertEqual(f.state, .inLine)
        // A `line` sent before its `floor` arrived means nothing.
        XCTAssertEqual(f.handle(.notInLine).inOrder, [])
        XCTAssertEqual(f.state, .inLine)
        // Its place: the soft tick once, never the busy tone.
        XCTAssertEqual(f.handle(.inLine).inOrder, [.inLineTone])
        XCTAssertFalse(f.next)
        XCTAssertEqual(f.handle(.nextInLine).inOrder, [], "the tick only the first time")
        XCTAssertTrue(f.next)
    }

    func testLettingGoStaysInTheLine() {
        var f = inLine()
        XCTAssertEqual(f.handle(.up).inOrder, [], "nothing is sent")
        XCTAssertEqual(f.state, .inLine)
        XCTAssertTrue(f.lined)
    }

    func testASecondTapLeavesQuietly() {
        var f = inLine()
        _ = f.handle(.up)
        XCTAssertEqual(f.handle(.down).inOrder, [.sendEnd], "quietly: no sound")
        XCTAssertEqual(f.state, .listening)
        XCTAssertFalse(f.lined)
        XCTAssertEqual(f.handle(.up).inOrder, [])
    }

    func testHeldThroughoutTalksAtOnceWithTwoChirps() {
        var f = inLine()
        // The Turn ends: first in the Line, so no roger.
        XCTAssertEqual(f.handle(.endOther).inOrder, [])
        XCTAssertEqual(f.handle(.yourTurn).inOrder, [.startCapture, .flushPreRoll, .chirpTwice])
        XCTAssertEqual(f.state, .talking)
        XCTAssertEqual(f.handle(.up).inOrder, [.stopCapture, .sendEnd])
    }

    func testFurtherBackHearsTheRoger() {
        var f = inLine(.inLine)
        XCTAssertEqual(f.handle(.endOther).inOrder, [.roger])
    }

    func testYourTurnWithTheButtonUpWaitsForAPressInTheWindow() {
        var f = inLine()
        _ = f.handle(.up)
        _ = f.handle(.endOther)
        XCTAssertEqual(f.handle(.yourTurn).inOrder, [.chirpTwice])
        XCTAssertEqual(f.state, .yourTurn, "TALKING, Your turn: hold to talk")
        // A press in the window: capture from now, sent live.
        XCTAssertEqual(f.handle(.down).inOrder, [.startCapture, .flushPreRoll])
        XCTAssertEqual(f.state, .talking)
        XCTAssertEqual(f.handle(.up).inOrder, [.stopCapture, .sendEnd])
        XCTAssertEqual(f.state, .ready)
    }

    func testAMissedTurnSendsNothing() {
        var f = inLine()
        _ = f.handle(.up)
        _ = f.handle(.endOther)
        _ = f.handle(.yourTurn)
        XCTAssertEqual(f.handle(.windowPassed).inOrder, [.missedTurn], "no `end`: the service's deadline is the rule")
        XCTAssertEqual(f.state, .ready)
        XCTAssertEqual(f.handle(.endMine).inOrder, [], "the service's `end` after it")
        // The service's `end` first does the same.
        f = inLine()
        _ = f.handle(.up)
        _ = f.handle(.endOther)
        _ = f.handle(.yourTurn)
        XCTAssertEqual(f.handle(.endMine).inOrder, [.missedTurn])
        XCTAssertEqual(f.handle(.windowPassed).inOrder, [])
    }

    func testAGrantFromTheLineWithNoWithinGivesItUp() {
        var f = inLine()
        _ = f.handle(.up)
        XCTAssertEqual(f.handle(.granted).inOrder, [.sendEnd, .missedTurn])
        // Held, it talks with one chirp.
        f = inLine()
        XCTAssertEqual(f.handle(.granted).inOrder, [.startCapture, .flushPreRoll, .chirp])
        XCTAssertEqual(f.state, .talking)
    }

    func testAFullLineIsDenied() {
        var f = listening()
        _ = f.handle(.down)
        XCTAssertEqual(f.handle(.denied).inOrder, [.busy])
        XCTAssertEqual(f.state, .wait)
        XCTAssertEqual(f.handle(.up).inOrder, [])
        XCTAssertEqual(f.state, .listening)
    }

    func testAPressThatCrossesTheTurnsStartLandsInTheLine() {
        var f = Floor()
        _ = f.handle(.linkUp)
        f.setLineUp(true)
        // The Floor looked free: Pre-roll and capture, with `line:true`.
        XCTAssertEqual(f.handle(.down).inOrder, [.sendFloor, .startCapture, .floorLine])
        XCTAssertEqual(f.handle(.nextInLine).inOrder, [.stopCapture, .discardPreRoll, .inLineTone])
        XCTAssertEqual(f.state, .inLine)
    }

    func testOutOfTheLineWithNoAnswerIsWait() {
        var f = inLine()
        XCTAssertEqual(f.handle(.notInLine).inOrder, [])
        XCTAssertEqual(f.state, .wait, "held")
    }

    func testABreakInChannelIsUnchanged() {
        var f = listening(lineUp: false)
        XCTAssertEqual(f.handle(.down).inOrder, [.sendFloor, .startCapture])
        XCTAssertEqual(f.handle(.denied).inOrder, [.stopCapture, .discardPreRoll, .busy])
        XCTAssertEqual(f.handle(.nextInLine).inOrder, [], "never in the Line")
        XCTAssertEqual(f.handle(.yourTurn).inOrder, [])
    }

    func testADroppedLinkLeavesTheLine() {
        var f = inLine()
        _ = f.handle(.linkDown)
        XCTAssertEqual(f.state, .noLink)
        XCTAssertFalse(f.lined)
        XCTAssertFalse(f.next)
    }
}
