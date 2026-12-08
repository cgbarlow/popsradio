import XCTest
@testable import PopsRadioKit

/// The open state machine, ported from core/test_open.c, one test for each of its rules.
final class OpenModeTests: XCTestCase {
    typealias O = OpenMode
    private var now: UInt32 = 0

    private func ev(_ o: inout O, _ e: O.Event) -> O.Actions { o.handle(e, at: now) }
    private func tick(_ o: inout O, _ ms: UInt32) -> O.Actions {
        now &+= ms
        return o.handle(.tick, at: now)
    }

    /// Switched on, on the Channel, receipt in, announcement played: listening.
    private func listening(line: UInt = #line) -> O {
        var o = O()
        _ = ev(&o, .linkUp)
        XCTAssertEqual(ev(&o, .switchOn), [.showOpen, .sendOpenOn], line: line)
        XCTAssertEqual(ev(&o, .receipt), .chimeOpen, line: line)
        _ = ev(&o, .played)
        XCTAssertEqual(tick(&o, O.afterPlayMs), .resetVoiceActivity, line: line)
        XCTAssertEqual(o.state, .listening, line: line)
        return o
    }

    /// The talk button held 3 s: nothing as it goes down or fills, the pause or carrying on at
    /// 3 s by the clock, and nothing as it comes up.
    private func hold(_ o: inout O, line: UInt = #line) -> O.Actions {
        XCTAssertEqual(ev(&o, .buttonDown), [], line: line)
        XCTAssertEqual(tick(&o, O.holdMs - 1), [], line: line)
        let acts = tick(&o, 1)
        XCTAssertEqual(ev(&o, .buttonUp), [], line: line)
        return acts
    }

    /// Listening, then speech and the grant: talking.
    private func talking(line: UInt = #line) -> O {
        var o = listening(line: line)
        XCTAssertEqual(ev(&o, .speechStarted), [.sendFloor, .startCapture], line: line)
        XCTAssertEqual(ev(&o, .granted), .flushPreRoll, line: line)
        XCTAssertEqual(o.state, .talking, line: line)
        return o
    }

    func testNothingOpensItButTheSwitch() {
        var o = O()
        XCTAssert(o.state == .closed && !o.hearing && !o.showing)
        // Nothing received, and no time passing, sends `open` on while the switch is at PUSH.
        let all: [O.Event] = [.linkUp, .receipt, .speechStarted, .granted, .denied, .otherTalking, .otherEnd,
                              .endMine, .played, .buttonDown, .buttonUp, .speechEnded, .linkDown, .linkUp, .switchOff]
        for e in all { XCTAssertEqual(ev(&o, e), [], "\(e)") }
        XCTAssertEqual(tick(&o, O.quietMs), [])
        XCTAssertEqual(o.state, .closed)
        // Switched on off the Channel: nothing yet; joining sends it.
        _ = ev(&o, .linkDown)
        XCTAssertEqual(ev(&o, .switchOn), [])
        XCTAssertEqual(o.state, .closed)
        XCTAssertEqual(ev(&o, .linkUp), [.showOpen, .sendOpenOn])
        XCTAssertEqual(o.state, .waiting)
    }

    func testListeningOnlyAfterTheReceipt() {
        var o = O()
        _ = ev(&o, .linkUp)
        // Red band first, then `open` on, in that order of bits.
        XCTAssertEqual(O.Actions([.showOpen, .sendOpenOn]).inOrder, [.showOpen, .sendOpenOn])
        XCTAssertEqual(ev(&o, .switchOn), [.showOpen, .sendOpenOn])
        XCTAssert(o.state == .waiting && o.showing && !o.hearing)
        XCTAssertEqual(ev(&o, .speechStarted), [])
        XCTAssertEqual(ev(&o, .switchOn), []) // already on
        // The receipt: announce it, and hear nothing until the announcement has played and 300 ms.
        XCTAssertEqual(ev(&o, .receipt), .chimeOpen)
        XCTAssert(o.state == .muted && !o.hearing)
        XCTAssertEqual(ev(&o, .receipt), []) // a repeat changes nothing
        XCTAssertEqual(tick(&o, 1000), [])
        XCTAssertEqual(o.state, .muted)
        XCTAssertEqual(ev(&o, .played), [])
        XCTAssertEqual(tick(&o, O.afterPlayMs - 1), [])
        XCTAssertEqual(o.state, .muted)
        XCTAssertEqual(tick(&o, 1), .resetVoiceActivity)
        XCTAssert(o.state == .listening && o.hearing && o.showing)
    }

    func testTheReceiptTimeout() {
        var o = O()
        _ = ev(&o, .linkUp)
        _ = ev(&o, .switchOn)
        XCTAssertEqual(tick(&o, O.receiptMs - 1), [])
        XCTAssertEqual(o.state, .waiting)
        XCTAssertEqual(tick(&o, 1), [.sendOpenOff, .showClosed, .noReceipt])
        XCTAssert(o.state == .closed && !o.showing)
        // A receipt that comes late doesn't open it.
        XCTAssertEqual(ev(&o, .receipt), [])
        XCTAssertEqual(o.state, .closed)
        // The person can try again with the button, the switch still at OPEN.
        XCTAssertEqual(hold(&o), [.showOpen, .sendOpenOn])
        XCTAssertEqual(o.state, .waiting)
    }

    func testAnOpenTurn() {
        var o = listening()
        // Speech asks for the Floor; the voice activity's Pre-roll goes into the Pre-roll. No chirp.
        XCTAssertEqual(ev(&o, .speechStarted), [.sendFloor, .startCapture])
        XCTAssert(o.state == .asking && o.hearing)
        XCTAssertEqual(ev(&o, .speechStarted), [])
        XCTAssertEqual(ev(&o, .granted), .flushPreRoll)
        XCTAssert(o.state == .talking && o.hearing)
        XCTAssertEqual(ev(&o, .granted), [])
        // The speech ends: `end`, then 2 s before it can ask again.
        XCTAssertEqual(tick(&o, 5000), [])
        XCTAssertEqual(ev(&o, .speechEnded), [.stopCapture, .sendEnd])
        XCTAssert(o.state == .muted && !o.hearing)
        XCTAssertEqual(ev(&o, .speechStarted), [])
        XCTAssertEqual(ev(&o, .endMine), []) // the service's `end` back for it
        XCTAssertEqual(tick(&o, O.retakeMs - 1), [])
        XCTAssertEqual(o.state, .muted)
        XCTAssertEqual(tick(&o, 1), .resetVoiceActivity)
        XCTAssertEqual(o.state, .listening)
        XCTAssertEqual(ev(&o, .speechStarted), [.sendFloor, .startCapture])
    }

    func testEndBefore30Seconds() {
        var o = talking()
        XCTAssertEqual(tick(&o, O.turnEndMs - 1), [])
        XCTAssertEqual(o.state, .talking)
        XCTAssertLessThan(O.turnEndMs, 30000)
        XCTAssertEqual(tick(&o, 1), [.stopCapture, .sendEnd])
        XCTAssertEqual(o.state, .muted)
        // The speech carrying on is not heard for 2 s, then is heard afresh.
        XCTAssertEqual(ev(&o, .speechEnded), [])
        XCTAssertEqual(tick(&o, O.retakeMs), .resetVoiceActivity)
        XCTAssertEqual(o.state, .listening)
    }

    func testTheServiceEndsItAndYield() {
        // The service's `limit` or `silence`: stop, quietly, and wait 2 s.
        var o = talking()
        XCTAssertEqual(ev(&o, .endMine), .stopCapture)
        XCTAssertEqual(o.state, .muted)
        XCTAssertEqual(tick(&o, O.turnEndMs), .resetVoiceActivity) // no `end` of its own later
        XCTAssertEqual(o.state, .listening)

        // `yield`: a pressed button beat it. Nothing plays; the presser's Turn mutes it.
        o = talking()
        XCTAssertEqual(ev(&o, .endMine), .stopCapture)
        XCTAssertEqual(ev(&o, .otherTalking), [])
        XCTAssertEqual(o.state, .muted)
        XCTAssertEqual(tick(&o, O.retakeMs * 5), []) // still playing it
        XCTAssertEqual(o.state, .muted)
        XCTAssertEqual(ev(&o, .otherEnd), [])
        XCTAssertEqual(ev(&o, .played), [])
        XCTAssertEqual(tick(&o, O.afterPlayMs), .resetVoiceActivity)
        XCTAssertEqual(o.state, .listening)
    }

    func testDeniedQuietly() {
        var o = listening()
        _ = ev(&o, .speechStarted)
        // No busy tone: discard the Pre-roll and listen again.
        XCTAssertEqual(ev(&o, .denied), [.stopCapture, .discardPreRoll])
        XCTAssertEqual(o.state, .listening)
        XCTAssertEqual(ev(&o, .denied), [])
        // Denied because another's Turn started first: muted for it.
        _ = ev(&o, .speechStarted)
        XCTAssertEqual(ev(&o, .otherTalking), [])
        XCTAssertEqual(o.state, .asking)
        XCTAssertEqual(ev(&o, .denied), [.stopCapture, .discardPreRoll])
        XCTAssertEqual(o.state, .muted)
    }

    func testSpeechEndsBeforeTheGrant() {
        var o = listening()
        _ = ev(&o, .speechStarted)
        // Keep the Pre-roll; send it and `end` if granted.
        XCTAssertEqual(ev(&o, .speechEnded), .stopCapture)
        XCTAssertEqual(o.state, .asking)
        XCTAssertEqual(ev(&o, .granted), [.flushPreRoll, .sendEnd])
        XCTAssertEqual(o.state, .muted)
        XCTAssertEqual(tick(&o, O.retakeMs), .resetVoiceActivity)
        // Or denied: capture has already stopped.
        _ = ev(&o, .speechStarted)
        _ = ev(&o, .speechEnded)
        XCTAssertEqual(ev(&o, .denied), .discardPreRoll)
        XCTAssertEqual(o.state, .listening)
    }

    func testNothingHeardWhilePlaying() {
        var o = listening()
        XCTAssertEqual(ev(&o, .otherTalking), [])
        XCTAssert(o.state == .muted && !o.hearing && o.showing)
        XCTAssertEqual(ev(&o, .speechStarted), [])
        // A gap in the playout mid-Turn is not the end of it.
        XCTAssertEqual(ev(&o, .played), [])
        XCTAssertEqual(tick(&o, 1000), [])
        XCTAssertEqual(o.state, .muted)
        // The Turn ends; the roger tail plays; 300 ms after the speaker goes quiet it hears again.
        XCTAssertEqual(ev(&o, .otherEnd), [])
        XCTAssertEqual(tick(&o, 400), [])
        XCTAssertEqual(o.state, .muted)
        XCTAssertEqual(ev(&o, .played), [])
        XCTAssertEqual(tick(&o, O.afterPlayMs - 1), [])
        XCTAssertEqual(o.state, .muted)
        XCTAssertEqual(tick(&o, 1), .resetVoiceActivity)
        XCTAssertEqual(o.state, .listening)
        // A Radio that never says played still hears again, playedMaxMs after the end.
        _ = ev(&o, .otherTalking)
        _ = ev(&o, .otherEnd)
        XCTAssertEqual(tick(&o, O.playedMaxMs - 1), [])
        XCTAssertEqual(o.state, .muted)
        XCTAssertEqual(tick(&o, 1), [])
        XCTAssertEqual(tick(&o, O.afterPlayMs), .resetVoiceActivity)
        XCTAssertEqual(o.state, .listening)
    }

    func testA3sHoldPausesAndResumes() {
        var o = listening()
        XCTAssertEqual(hold(&o), [.sendOpenOff, .showPaused])
        XCTAssert(o.state == .paused && !o.showing && !o.hearing)
        XCTAssertEqual(ev(&o, .speechStarted), [])
        XCTAssertEqual(tick(&o, O.quietMs * 2), [])
        // Resuming goes open again: the receipt and the announcement before it listens.
        XCTAssertEqual(hold(&o), [.showOpen, .sendOpenOn])
        XCTAssertEqual(o.state, .waiting)
        XCTAssertEqual(ev(&o, .receipt), .chimeOpen)

        // While talking: `end`, then `open` off.
        o = talking()
        XCTAssertEqual(hold(&o), [.stopCapture, .sendEnd, .sendOpenOff, .showPaused])
        XCTAssertEqual(ev(&o, .endMine), [])
        XCTAssertEqual(o.state, .paused)

        // While asking: the service ends a grant that crosses `open` off; this Radio ignores it.
        o = listening()
        _ = ev(&o, .speechStarted)
        XCTAssertEqual(hold(&o), [.stopCapture, .discardPreRoll, .sendOpenOff, .showPaused])
        XCTAssertEqual(ev(&o, .granted), [])
        XCTAssertEqual(ev(&o, .endMine), [])
        XCTAssertEqual(o.state, .paused)

        // While waiting for the receipt, or muted.
        o = O()
        _ = ev(&o, .linkUp)
        _ = ev(&o, .switchOn)
        XCTAssertEqual(hold(&o), [.sendOpenOff, .showPaused])
        XCTAssertEqual(ev(&o, .receipt), [])
        XCTAssertEqual(o.state, .paused)
        XCTAssertEqual(tick(&o, O.receiptMs), [])
        o = listening()
        _ = ev(&o, .otherTalking)
        XCTAssertEqual(hold(&o), [.sendOpenOff, .showPaused])
        // Resumed while another's Turn plays: muted once the receipt comes.
        _ = hold(&o)
        _ = ev(&o, .receipt)
        _ = ev(&o, .played) // the playout's gap, not the end
        XCTAssertEqual(tick(&o, O.playedMaxMs * 2), [])
        XCTAssertEqual(o.state, .muted)
        _ = ev(&o, .otherEnd)
        _ = ev(&o, .played)
        XCTAssertEqual(tick(&o, O.afterPlayMs), .resetVoiceActivity)
    }

    func testTheQuietPause() {
        let pause: O.Actions = [.sendOpenOff, .showPaused]
        // 10 minutes from going open with no Turn.
        var o = listening()
        XCTAssertEqual(tick(&o, O.quietMs - O.afterPlayMs - 1), [])
        XCTAssertEqual(tick(&o, 1), pause)
        XCTAssertEqual(o.state, .paused)

        // Another Member's Turn counts, from its end.
        o = listening()
        _ = tick(&o, O.quietMs - 5000)
        _ = ev(&o, .otherTalking)
        XCTAssertEqual(tick(&o, 30000), []) // never during a Turn
        _ = ev(&o, .otherEnd)
        _ = ev(&o, .played)
        XCTAssertEqual(tick(&o, O.quietMs - 1), .resetVoiceActivity)
        XCTAssertEqual(tick(&o, 1), pause)

        // Its own Turn counts, from its end.
        o = talking()
        _ = tick(&o, 20000)
        _ = ev(&o, .speechEnded)
        XCTAssertEqual(tick(&o, O.quietMs - 1), .resetVoiceActivity)
        XCTAssertEqual(tick(&o, 1), pause)
    }

    func testADroppedLinkCloses() {
        // Talking: stop, show closed; nothing to send without a link.
        var o = talking()
        XCTAssertEqual(ev(&o, .linkDown), [.stopCapture, .showClosed])
        XCTAssert(o.state == .closed && !o.showing)
        XCTAssertEqual(ev(&o, .buttonDown), .noLink)
        XCTAssertEqual(tick(&o, O.quietMs), [])
        // Rejoined with the switch at OPEN: open again, through the receipt.
        XCTAssertEqual(ev(&o, .linkUp), [.showOpen, .sendOpenOn])
        XCTAssertEqual(ev(&o, .receipt), .chimeOpen)

        // Asking, waiting or muted.
        o = listening()
        _ = ev(&o, .speechStarted)
        XCTAssertEqual(ev(&o, .linkDown), [.stopCapture, .discardPreRoll, .showClosed])
        _ = ev(&o, .linkUp)
        XCTAssertEqual(ev(&o, .linkDown), .showClosed)
        XCTAssertEqual(tick(&o, O.receiptMs), [])
        _ = ev(&o, .linkUp)
        _ = ev(&o, .receipt)
        _ = ev(&o, .otherTalking)
        XCTAssertEqual(ev(&o, .linkDown), .showClosed)
        // Another's Turn doesn't outlive the link.
        _ = ev(&o, .linkUp)
        _ = ev(&o, .receipt)
        _ = ev(&o, .played)
        XCTAssertEqual(tick(&o, O.afterPlayMs), .resetVoiceActivity)

        // Paused: it stays paused through the drop and the rejoin.
        o = listening()
        _ = hold(&o)
        XCTAssertEqual(ev(&o, .linkDown), [])
        XCTAssertEqual(ev(&o, .linkUp), [])
        XCTAssertEqual(o.state, .paused)
        _ = ev(&o, .linkDown)
        XCTAssertEqual(ev(&o, .buttonDown), .noLink)
        XCTAssertEqual(o.state, .paused)

        // Switched to PUSH while off the Channel: the rejoin doesn't open it.
        o = talking()
        _ = ev(&o, .linkDown)
        XCTAssertEqual(ev(&o, .switchOff), [])
        XCTAssertEqual(ev(&o, .linkUp), [])
        XCTAssertEqual(o.state, .closed)
    }

    func testSwitchedToPush() {
        let closed: O.Actions = [.sendOpenOff, .showClosed, .chimeClosed]
        var o = listening()
        XCTAssertEqual(ev(&o, .switchOff), closed)
        XCTAssert(o.state == .closed && !o.showing)
        XCTAssertEqual(ev(&o, .switchOff), [])
        XCTAssertEqual(ev(&o, .buttonDown), []) // the button is the Floor's again
        XCTAssertEqual(ev(&o, .buttonUp), [])

        o = talking()
        XCTAssertEqual(ev(&o, .switchOff), closed.union([.stopCapture, .sendEnd]))
        o = listening()
        _ = ev(&o, .speechStarted)
        XCTAssertEqual(ev(&o, .switchOff), closed.union([.stopCapture, .discardPreRoll]))
        o = listening()
        _ = ev(&o, .otherTalking)
        XCTAssertEqual(ev(&o, .switchOff), closed)

        // Waiting: it never said it was open, so no chime.
        o = O()
        _ = ev(&o, .linkUp)
        _ = ev(&o, .switchOn)
        XCTAssertEqual(ev(&o, .switchOff), [.sendOpenOff, .showClosed])
        // Paused: `open` off has gone already.
        o = listening()
        _ = hold(&o)
        XCTAssertEqual(ev(&o, .switchOff), .showClosed)
        XCTAssertEqual(o.state, .closed)
        // And switched back to OPEN after a pause: open, not paused.
        XCTAssertEqual(ev(&o, .switchOn), [.showOpen, .sendOpenOn])
    }

    func testTheClockWraps() {
        now = UInt32.max - 100
        var o = talking()
        XCTAssertLessThan(now, 1000) // went past zero on the way
        XCTAssertEqual(tick(&o, O.turnEndMs - 1), [])
        XCTAssertEqual(tick(&o, 1), [.stopCapture, .sendEnd])
        now = UInt32.max - 1000
        o = listening()
        XCTAssertEqual(tick(&o, O.quietMs - O.afterPlayMs - 1), [])
        XCTAssertEqual(tick(&o, 1), [.sendOpenOff, .showPaused])
    }

    func testTheHoldFillsAndLettingGoSoonerIsATap() {
        var o = listening()
        XCTAssertNil(o.holdFill(at: now))
        XCTAssertEqual(ev(&o, .buttonDown), [], "no sound as it starts")
        XCTAssertEqual(o.holdFill(at: now), 0)
        XCTAssertEqual(tick(&o, 1500), [])
        XCTAssertEqual(o.holdFill(at: now), 0.5)
        XCTAssertEqual(tick(&o, 1400), [])
        // Let go at 2.9 s: no pause, only the hint.
        XCTAssertEqual(ev(&o, .buttonUp), .hintOpen)
        XCTAssertNil(o.holdFill(at: now))
        XCTAssertEqual(o.state, .listening)
        XCTAssertEqual(tick(&o, O.holdMs), [], "the clock reaching 3 s later does nothing")
        // A tap while asking or talking ends no Turn.
        o = talking()
        _ = ev(&o, .buttonDown)
        XCTAssertEqual(ev(&o, .buttonUp), .hintOpen)
        XCTAssertEqual(o.state, .talking)
        // A tap while paused: the paused hint, and no Turn.
        o = listening()
        _ = hold(&o)
        _ = ev(&o, .buttonDown)
        _ = tick(&o, O.holdMs - 100)
        XCTAssertEqual(ev(&o, .buttonUp), .hintPaused)
        XCTAssertEqual(o.state, .paused)
        XCTAssertEqual(tick(&o, O.quietMs), [])
    }

    func testAHoldPastTheClockCountsAsItComesUp() {
        var o = listening()
        _ = ev(&o, .buttonDown)
        now &+= O.holdMs // no tick came
        XCTAssertEqual(ev(&o, .buttonUp), [.sendOpenOff, .showPaused])
        XCTAssertEqual(o.state, .paused)
    }

    func testSwitchingOrDroppingCancelsAHold() {
        var o = listening()
        _ = ev(&o, .buttonDown)
        _ = ev(&o, .switchOff)
        XCTAssertNil(o.holdingSince)
        XCTAssertEqual(tick(&o, O.holdMs), [])
        XCTAssertEqual(ev(&o, .buttonUp), [])
        o = listening()
        _ = ev(&o, .buttonDown)
        _ = ev(&o, .linkDown)
        XCTAssertEqual(tick(&o, O.holdMs), [])
        XCTAssertEqual(ev(&o, .buttonUp), [])
        XCTAssertEqual(o.state, .closed)
    }

    func testTheQuietPauseDuringAHoldDoesNotCarryOnAtOnce() {
        var o = listening()
        _ = tick(&o, O.quietMs - O.afterPlayMs - 1000)
        _ = ev(&o, .buttonDown)
        XCTAssertEqual(tick(&o, 1000), [.sendOpenOff, .showPaused])
        XCTAssertEqual(tick(&o, O.holdMs), [])
        XCTAssertEqual(ev(&o, .buttonUp), [])
        XCTAssertEqual(o.state, .paused)
    }

    func testTheHoldAcrossTheClockWrap() {
        now = UInt32.max - 1000
        var o = listening()
        XCTAssertEqual(hold(&o), [.sendOpenOff, .showPaused])
    }
}
