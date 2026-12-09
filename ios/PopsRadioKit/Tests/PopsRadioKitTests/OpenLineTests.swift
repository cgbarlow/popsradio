import XCTest
@testable import PopsRadioKit

/// An open Radio's Line (#698; RFC 0014; docs/client-behaviour.md, "Open mode" and "Taking
/// turns"), ported from core/test_open.c: a tap (released before 3 s) on a Line up Channel while
/// another talks joins the Line, another leaves it, its voice never asks while it waits, and your
/// turn is two chirps, then speech starts the Turn.
final class OpenLineTests: XCTestCase {
    typealias O = OpenMode
    private var now: UInt32 = 0

    private func ev(_ o: inout O, _ e: O.Event) -> O.Actions { o.handle(e, at: now) }
    private func tick(_ o: inout O, _ ms: UInt32) -> O.Actions {
        now &+= ms
        return o.handle(.tick, at: now)
    }
    private func tap(_ o: inout O) -> O.Actions {
        XCTAssertEqual(ev(&o, .buttonDown), [])
        return ev(&o, .buttonUp)
    }

    /// Open and hearing on a Line up Channel, another Member talking.
    private func lineUpWhileAnotherTalks(line: UInt = #line) -> O {
        var o = O()
        _ = ev(&o, .linkUp)
        _ = ev(&o, .switchOn)
        _ = ev(&o, .receipt)
        _ = ev(&o, .played)
        _ = tick(&o, O.afterPlayMs)
        XCTAssertEqual(o.state, .listening, line: line)
        o.setLineUp(true)
        _ = ev(&o, .otherTalking)
        XCTAssertEqual(o.state, .muted, line: line)
        return o
    }

    /// … and tapped into the Line, its place come back.
    private func inTheLine(_ place: O.Event = .nextInLine, line: UInt = #line) -> O {
        var o = lineUpWhileAnotherTalks(line: line)
        XCTAssertEqual(tap(&o), [.sendFloor, .floorLine], line: line)
        XCTAssertEqual(ev(&o, place), .inLineTone, line: line)
        return o
    }

    func testATapJoinsOnTheReleaseAndAnotherLeaves() {
        var o = lineUpWhileAnotherTalks()
        // On the release, not the press. No capture.
        XCTAssertEqual(ev(&o, .buttonDown), [])
        XCTAssertFalse(o.inLine)
        XCTAssertEqual(ev(&o, .buttonUp), [.sendFloor, .floorLine])
        XCTAssertTrue(o.inLine)
        XCTAssertTrue(o.showing, "still open")
        XCTAssertEqual(ev(&o, .notInLine), [], "a `line` before its `floor` arrived means nothing")
        XCTAssertTrue(o.inLine)
        XCTAssertEqual(ev(&o, .inLine), .inLineTone)
        XCTAssertEqual(ev(&o, .nextInLine), [])
        XCTAssertTrue(o.next)
        // Another tap leaves, quietly.
        XCTAssertEqual(tap(&o), .sendEnd)
        XCTAssertFalse(o.inLine)
        XCTAssertFalse(o.next)
    }

    func testItsVoiceAsksNothingWhileItWaits() {
        var o = inTheLine(.inLine)
        _ = ev(&o, .otherEnd)
        _ = ev(&o, .played)
        _ = tick(&o, O.afterPlayMs)
        XCTAssertEqual(o.state, .listening)
        XCTAssertEqual(ev(&o, .speechStarted), [], "in the Line, its voice sends no `floor`")
        XCTAssertTrue(o.inLine)
    }

    func testYourTurnChirpsThenSpeechStartsTheTurnWithNoFloor() {
        var o = inTheLine()
        _ = ev(&o, .otherEnd)
        XCTAssertEqual(ev(&o, .yourTurn), .chirpTwice)
        XCTAssertTrue(o.yourTurn)
        XCTAssertFalse(o.hearing, "deaf while its chirps play")
        _ = ev(&o, .played)
        XCTAssertEqual(tick(&o, O.afterPlayMs), .resetVoiceActivity)
        XCTAssertEqual(o.state, .yourTurn)
        XCTAssertTrue(o.hearing)
        XCTAssertEqual(ev(&o, .speechStarted), [.startCapture, .flushPreRoll])
        XCTAssertEqual(o.state, .talking)
        XCTAssertFalse(o.yourTurn)
        XCTAssertEqual(ev(&o, .speechEnded), [.stopCapture, .sendEnd])
    }

    func testAMissedTurnSendsNothing() {
        var o = inTheLine()
        _ = ev(&o, .otherEnd)
        _ = ev(&o, .yourTurn)
        _ = ev(&o, .played)
        _ = tick(&o, O.afterPlayMs)
        XCTAssertEqual(ev(&o, .windowPassed), .missedTurn)
        XCTAssertEqual(o.state, .listening)
        XCTAssertEqual(ev(&o, .endMine), [], "the service's `end` after it")
        // The service's `end` first, with `silence`, does the same.
        o = inTheLine()
        _ = ev(&o, .otherEnd)
        _ = ev(&o, .yourTurn)
        XCTAssertEqual(ev(&o, .endMine), .missedTurn)
    }

    func testATapInYourTurnGivesItUp() {
        var o = inTheLine()
        _ = ev(&o, .otherEnd)
        _ = ev(&o, .yourTurn)
        XCTAssertEqual(tap(&o), .sendEnd)
        XCTAssertFalse(o.yourTurn)
    }

    func testPausingInTheLineSendsEndThenOpenOff() {
        var o = inTheLine()
        XCTAssertEqual(ev(&o, .buttonDown), [])
        let acts = tick(&o, O.holdMs)
        XCTAssertEqual(acts.inOrder, [.sendEnd, .sendOpenOff, .showPaused])
        XCTAssertFalse(o.inLine)
    }

    func testDeniedInTheLineIsTheBusyTone() {
        var o = lineUpWhileAnotherTalks()
        _ = tap(&o)
        XCTAssertEqual(ev(&o, .denied), .busy)
        XCTAssertFalse(o.inLine)
    }

    func testAGrantWithNoWithinIsGivenUp() {
        var o = inTheLine()
        XCTAssertEqual(ev(&o, .granted), [.sendEnd, .missedTurn])
        XCTAssertFalse(o.inLine)
    }

    func testATapThatDoesNothingElseShowsTheHint() {
        // Line up, nobody talking.
        var o = lineUpWhileAnotherTalks()
        _ = ev(&o, .otherEnd)
        XCTAssertEqual(tap(&o), .hintOpen)
        // Break in, another talking.
        o = lineUpWhileAnotherTalks()
        o.setLineUp(false)
        XCTAssertEqual(tap(&o), .hintOpen)
        XCTAssertFalse(o.inLine)
    }
}
