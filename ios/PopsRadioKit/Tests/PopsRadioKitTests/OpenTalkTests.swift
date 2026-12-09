import XCTest
@testable import PopsRadioKit

/// Open mode through the talk controller (#661; docs/client-behaviour.md, "Open mode"): the
/// switch, the receipt, open Turns from voice activity, the 3 s hold to pause and the tap's hints
/// (#730), and leaving the screen.
final class OpenTalkTests: XCTestCase {
    var capture: FakeCapture!
    var sink: FakeSink!
    var now: TimeInterval = 0
    var told: [OpenMode.Actions] = []
    var sounds: [RadioSound] = []

    override func setUp() {
        capture = FakeCapture()
        sink = FakeSink()
        now = 1000
        told = []
        sounds = []
    }

    /// On the Channel as sender 7, sending codec 0.
    func linked() -> TalkController {
        let t = TalkController(capture: capture, sink: sink, now: { [unowned self] in now }, sendCodec: .pcm16)
        t.onOpen = { [unowned self] in told.append($0) }
        t.onSound = { [unowned self] in sounds.append($0) }
        t.linkChanged(up: true)
        return t
    }

    func after(_ seconds: TimeInterval, _ t: TalkController) {
        now += seconds
        t.tick()
    }

    /// Switched to OPEN, the receipt in, the announcement said: hearing.
    func listening(line: UInt = #line) -> TalkController {
        let t = linked()
        t.switchTo(open: true)
        t.heard(.open(who: 7, on: true))
        t.played()
        after(0.5, t)
        XCTAssertEqual(t.open.state, .listening, line: line)
        return t
    }

    func quiet(_ n: Int) { capture.feedFrames(n, from: 0, step: 0) }
    func loud(_ n: Int) { capture.feedFrames(n, from: 8000, step: 0) }

    func testTheSwitchSendsOpenAndHearsOnlyAfterTheReceipt() {
        let t = linked()
        XCTAssertFalse(t.switchedOpen)
        t.switchTo(open: true)
        XCTAssertTrue(t.switchedOpen)
        XCTAssertEqual(sink.messages, [.open(on: true)])
        XCTAssertTrue(t.open.showing, "the band shows as it asks")
        XCTAssertFalse(capture.running, "nothing heard before the receipt")
        t.heard(.open(who: 3, on: true)) // another Member's, not the receipt
        XCTAssertFalse(capture.running)
        t.heard(.open(who: 7, on: true))
        XCTAssertEqual(told, [.chimeOpen], "Channel open to family. Everyone on this channel can hear you")
        XCTAssertTrue(capture.running)
        XCTAssertFalse(t.open.hearing, "not while it says so")
        t.played()
        after(0.5, t)
        XCTAssertTrue(t.open.hearing)
    }

    func testSpeechTakesAnOpenTurnWithItsPreRollAndEndsIt() {
        let t = listening()
        var started = 0
        var turns: [OwnTurn] = []
        t.onTurnStarted = { started += 1 }
        t.onTurn = { turns.append($0) }
        quiet(5)
        loud(9)
        XCTAssertEqual(sink.messages, [.open(on: true)], "not yet 200 ms of speech")
        loud(1)
        XCTAssertEqual(sink.messages, [.open(on: true), .floor])
        XCTAssertEqual(started, 1)
        loud(5)
        XCTAssertEqual(sink.frames.count, 0, "nothing goes before the grant")
        t.heard(.granted())
        XCTAssertEqual(t.screen, .talking, "TALKING in red, as a press")
        // The ring's 15 (5 quiet, 10 loud), and the 5 since, from seq 0.
        XCTAssertEqual(sink.frames.count, 20)
        XCTAssertEqual(sink.frames.map(\.header.seq), (0..<20).map(UInt16.init))
        loud(10)
        XCTAssertEqual(sink.frames.count, 30, "live once granted")
        quiet(39)
        XCTAssertEqual(sink.messages.last, .floor)
        quiet(1)
        XCTAssertEqual(sink.frames.count, 70, "every Frame up to the one that ended it")
        XCTAssertEqual(sink.messages, [.open(on: true), .floor, .end])
        XCTAssertEqual(sink.wire.suffix(2), ["frame", "end"])
        XCTAssertEqual(turns.count, 1)
        XCTAssertEqual(t.open.state, .muted, "2 s before it takes the Floor again")
        XCTAssertNil(t.screen)
        XCTAssertEqual(sounds, [], "no chirp: nobody pressed anything")
        XCTAssertTrue(capture.running, "still open")
    }

    func testADeniedOpenTurnPlaysNoBusyToneAndSendsNothing() {
        let t = listening()
        quiet(5)
        loud(12)
        t.heard(.denied(who: 3))
        XCTAssertEqual(sounds, [])
        XCTAssertEqual(sink.frames.count, 0)
        XCTAssertEqual(sink.messages, [.open(on: true), .floor])
    }

    func testNothingIsHeardWhileAnotherMembersTurnPlays() {
        let t = listening()
        t.heard(.talking(who: 3, limit: nil))
        quiet(5)
        loud(20)
        XCTAssertEqual(sink.messages, [.open(on: true)])
        t.heard(.end(who: 3, reason: .end))
        t.played()
        after(0.5, t)
        XCTAssertTrue(t.open.hearing)
    }

    /// The clock ticking every 100 ms for `tenths` tenths of a second, counted from the start so
    /// that adding up 0.1 s doesn't fall short of a whole 3 s.
    func ticks(_ tenths: Int, _ t: TalkController) {
        let start = now
        for i in 1...tenths {
            now = start + Double(i) / 10
            t.tick()
        }
    }

    /// Holds the talk button `tenths` tenths of a second, the clock ticking, then lets go.
    func hold(_ t: TalkController, tenths: Int) {
        t.press()
        ticks(tenths, t)
        t.release()
    }

    func testA3sHoldPausesAndCarriesOn() {
        let t = listening()
        t.press()
        XCTAssertEqual(t.holdFill, 0)
        ticks(15, t)
        XCTAssertEqual(t.holdFill ?? 0, 0.5, accuracy: 0.01, "the button fills over the 3 s")
        XCTAssertEqual(sink.messages, [.open(on: true)], "nothing yet")
        XCTAssertEqual(told, [.chimeOpen], "no sound as it fills")
        ticks(15, t)
        XCTAssertEqual(sink.messages, [.open(on: true), .open(on: false)], "paused at 3 s, still held")
        XCTAssertEqual(t.open.state, .paused)
        XCTAssertNil(t.holdFill)
        XCTAssertFalse(t.open.showing, "no band while paused")
        XCTAssertEqual(told, [.chimeOpen, .showPaused], "Paused. Hold for 3 seconds to carry on")
        XCTAssertFalse(capture.running)
        t.release()
        XCTAssertEqual(told, [.chimeOpen, .showPaused], "letting go after does nothing more")
        XCTAssertEqual(t.floor.state, .ready, "the hold never went to the Floor")
        XCTAssertEqual(sounds, [])
        hold(t, tenths: 30)
        XCTAssertEqual(sink.messages, [.open(on: true), .open(on: false), .open(on: true)], "carried on")
        XCTAssertTrue(t.open.showing)
    }

    func testLettingGoAt2_9sDoesNotPauseAndShowsTheHint() {
        let t = listening()
        hold(t, tenths: 29)
        XCTAssertEqual(t.open.state, .listening)
        XCTAssertEqual(sink.messages, [.open(on: true)])
        XCTAssertEqual(told, [.chimeOpen, .hintOpen], "Just talk. Hold for 3 seconds to pause")
        XCTAssertEqual(sounds, [], "no sound")
        XCTAssertNil(t.holdFill)
        after(1, t)
        XCTAssertEqual(t.open.state, .listening, "the 3 s passing later does nothing")
        XCTAssertTrue(capture.running)
    }

    func testATapWhilePausedShowsHowToCarryOnAndStartsNoTurn() {
        let t = listening()
        hold(t, tenths: 30)
        t.press()
        t.release()
        XCTAssertEqual(told, [.chimeOpen, .showPaused, .hintPaused], "Paused. Hold for 3 seconds to carry on")
        XCTAssertEqual(sink.messages, [.open(on: true), .open(on: false)])
        XCTAssertEqual(t.open.state, .paused)
        XCTAssertEqual(t.floor.state, .ready)
    }

    func testATapDuringAnOpenTurnEndsNothing() {
        let t = listening()
        quiet(5)
        loud(10)
        t.heard(.granted())
        t.press()
        t.release()
        XCTAssertEqual(t.open.state, .talking)
        XCTAssertEqual(sink.messages, [.open(on: true), .floor])
        XCTAssertEqual(told.last, .hintOpen)
    }

    func testLeavingTheScreenMidHoldShowsNoHint() {
        let t = listening()
        t.press()
        after(1, t)
        t.leftScreen()
        XCTAssertEqual(told, [.chimeOpen, .chimeClosed])
        XCTAssertEqual(sink.messages, [.open(on: true), .open(on: false)])
    }

    func testSwitchingBackToPushClosesIt() {
        let t = listening()
        t.switchTo(open: false)
        XCTAssertEqual(sink.messages, [.open(on: true), .open(on: false)])
        XCTAssertEqual(told, [.chimeOpen, .chimeClosed], "Channel closed")
        XCTAssertFalse(capture.running)
        // The talk button is the Floor's again.
        t.press()
        XCTAssertEqual(sink.messages.last, .floor)
    }

    func testLeavingTheForegroundClosesItAndItDoesNotReopenByItself() {
        let t = listening()
        t.leftScreen()
        XCTAssertEqual(sink.messages, [.open(on: true), .open(on: false)])
        XCTAssertEqual(told, [.chimeOpen, .chimeClosed])
        XCTAssertFalse(t.switchedOpen, "back at PUSH")
        XCTAssertFalse(t.open.showing)
        XCTAssertFalse(capture.running, "no capture once off the screen")
        // Off the Channel and on again, as the app does coming back: still closed.
        t.linkChanged(up: false)
        t.linkChanged(up: true)
        t.heard(.joined(Joined(v: 1, you: 7, members: [], talking: nil, isPrivate: false)))
        after(1, t)
        XCTAssertEqual(sink.messages, [.open(on: true), .open(on: false)])
        XCTAssertEqual(t.open.state, .closed)
    }

    func testLeavingTheForegroundMidTurnEndsTheTurnThenCloses() {
        let t = listening()
        quiet(5)
        loud(10)
        t.heard(.granted())
        t.leftScreen()
        XCTAssertEqual(sink.messages, [.open(on: true), .floor, .end, .open(on: false)])
        XCTAssertFalse(capture.running)
    }

    func testNoReceiptIn5sGoesBackToPushAndSaysSo() {
        let t = linked()
        t.switchTo(open: true)
        after(4.5, t)
        XCTAssertTrue(t.open.showing)
        after(0.5, t)
        XCTAssertEqual(sink.messages, [.open(on: true), .open(on: false)])
        XCTAssertEqual(told, [.noReceipt])
        XCTAssertFalse(t.switchedOpen, "back at PUSH")
        XCTAssertFalse(t.open.showing)
        // It doesn't open by itself on joining again.
        t.linkChanged(up: false)
        t.linkChanged(up: true)
        XCTAssertEqual(sink.messages.count, 2)
    }

    func testOffTheChannelItIsNotOpenAndRejoiningReopensIt() {
        let t = listening()
        t.linkChanged(up: false)
        XCTAssertFalse(t.open.showing)
        XCTAssertFalse(capture.running)
        t.linkChanged(up: true)
        XCTAssertEqual(sink.messages, [.open(on: true), .open(on: true)], "the switch is still at OPEN")
    }

    func testTenQuietMinutesPause() {
        let t = listening()
        for _ in 0..<6000 { after(0.1, t) }
        XCTAssertEqual(t.open.state, .paused)
        XCTAssertEqual(sink.messages.last, .open(on: false))
        XCTAssertEqual(told.last, .showPaused)
    }

    func testAPressWithTheSwitchAtOpenOffTheChannelBuzzes() {
        let t = linked()
        t.switchTo(open: true)
        t.linkChanged(up: false)
        t.press()
        XCTAssertEqual(told.last, .noLink)
        XCTAssertNil(t.holdFill, "no hold off the Channel")
    }
}
