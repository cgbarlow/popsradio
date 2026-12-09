import XCTest
@testable import PopsRadioKit

/// The Line through the talk controller (#698; RFC 0013 and 0014; docs/client-behaviour.md,
/// "Taking turns"): what goes on the wire, what plays, and what the screen says, PUSH and OPEN.
final class LineTalkTests: XCTestCase {
    var capture: FakeCapture!
    var sink: FakeSink!
    var now: TimeInterval = 0
    var sounds: [RadioSound] = []
    var told: [OpenMode.Actions] = []
    let names: [UInt16: String] = [1: "Alice", 5: "Cat", 7: "Pop"]

    override func setUp() {
        capture = FakeCapture()
        sink = FakeSink()
        now = 1000
        sounds = []
        told = []
    }

    func name(_ id: UInt16) -> String? { names[id] }

    /// On a Channel as sender 7, with Alice (1) talking, sending codec 0.
    func onChannel(turns: TakingTurns = .lineUp) -> TalkController {
        let t = TalkController(capture: capture, sink: sink, now: { [unowned self] in now }, sendCodec: .pcm16)
        t.onSound = { [unowned self] in sounds.append($0) }
        t.onOpen = { [unowned self] in told.append($0) }
        t.linkChanged(up: true)
        t.heard(.joined(Joined(v: 1, you: 7, members: [], talking: 1, limit: 30000, isPrivate: false, turns: turns)))
        return t
    }

    func after(_ seconds: TimeInterval, _ t: TalkController) {
        now += seconds
        t.tick()
    }

    /// Alice's Turn ends, and the service grants this Radio from the Line, with `within`.
    func yourTurn(_ t: TalkController) {
        t.heard(.end(who: 1, reason: .end))
        t.heard(.granted(limit: 60000, within: 5000))
        t.heard(.line([]))
    }

    // MARK: PUSH

    func testTappingInAndLettingGo() {
        let t = onChannel()
        t.press()
        XCTAssertEqual(sink.messages, [.floorLine])
        XCTAssertFalse(capture.running, "nothing is captured in the Line")
        XCTAssertEqual(sounds, [], "no busy tone")
        t.release()
        t.heard(.line([7]))
        XCTAssertEqual(sounds, [.inLine], "one soft tick")
        XCTAssertTrue(t.inLine, "the button reads IN LINE")
        XCTAssertNil(t.screen, "LISTENING stays")
        XCTAssertEqual(t.lineShown(name: name), "You're next")
        XCTAssertEqual(sink.messages, [.floorLine], "letting go sends nothing")
    }

    func testThePlaceAndTheOthersInTheLine() {
        let t = onChannel()
        t.press()
        t.release()
        t.heard(.line([5, 7]))
        XCTAssertEqual(t.lineShown(name: name), "You're 2nd in line")
        t.heard(.line([7]))
        XCTAssertEqual(t.lineShown(name: name), "You're next")
        XCTAssertEqual(sounds, [.inLine], "the tick only once")
    }

    func testASecondTapLeaves() {
        let t = onChannel()
        t.press()
        t.release()
        t.heard(.line([7]))
        t.press()
        XCTAssertEqual(sink.messages, [.floorLine, .end])
        t.release()
        XCTAssertFalse(t.inLine)
        XCTAssertEqual(sounds, [.inLine], "quietly")
        t.heard(.line([]))
        XCTAssertNil(t.lineShown(name: name))
    }

    func testHeldThroughout() {
        let t = onChannel()
        t.press()
        t.heard(.line([7]))
        XCTAssertTrue(t.skipsRoger, "first in the Line: the roger of the Turn that ends is skipped")
        yourTurn(t)
        XCTAssertEqual(sounds, [.inLine, .chirpTwice])
        XCTAssertEqual(t.screen, .talking)
        XCTAssertTrue(capture.running, "held already, it talks at once")
        capture.feedFrames(30)
        XCTAssertEqual(sink.frames.count, 30, "a Frame every 20 ms from the grant")
        XCTAssertEqual(sink.frames.first?.header.seq, 0)
        // The chirps aren't sent in the Turn: what the microphone hears under them goes as silence.
        let muted = TalkController.chirpTwiceMuteSamples / TalkController.samplesPerFrame
        XCTAssertTrue(sink.frames.prefix(muted).allSatisfy { $0.payload.allSatisfy { $0 == 0 } })
        XCTAssertFalse(sink.frames.last!.payload.allSatisfy { $0 == 0 })
        t.release()
        XCTAssertEqual(sink.messages, [.floorLine, .end])
    }

    func testAPressInTheWindow() {
        let t = onChannel()
        t.press()
        t.release()
        t.heard(.line([7]))
        yourTurn(t)
        XCTAssertEqual(sounds, [.inLine, .chirpTwice])
        XCTAssertEqual(t.screen, .talking)
        XCTAssertEqual(t.lineShown(name: name), "Your turn: hold to talk")
        XCTAssertEqual(t.yourTurnSeconds, 5)
        XCTAssertFalse(capture.running, "nothing until a press")
        after(1.5, t)
        XCTAssertEqual(t.yourTurnSeconds, 4)
        t.press()
        XCTAssertTrue(capture.running)
        capture.feedFrames(3)
        XCTAssertEqual(sink.frames.count, 3, "sent live from the press")
        XCTAssertNil(t.yourTurnSeconds, "the hint goes")
        t.release()
        XCTAssertEqual(sink.messages, [.floorLine, .end])
    }

    func testAMissedTurn() {
        let t = onChannel()
        t.press()
        t.release()
        t.heard(.line([7]))
        yourTurn(t)
        XCTAssertTrue(t.needsTick)
        after(4.9, t)
        XCTAssertEqual(t.lineShown(name: name), "Your turn: hold to talk")
        after(0.2, t)
        XCTAssertEqual(t.lineShown(name: name), "Missed your turn")
        XCTAssertNil(t.screen)
        XCTAssertEqual(sink.messages, [.floorLine], "it sends nothing: the service's deadline is the rule")
        XCTAssertEqual(sounds, [.inLine, .chirpTwice], "no sound")
        t.heard(.end(who: 7, reason: .silence))
        XCTAssertEqual(t.lineShown(name: name), "Missed your turn")
        now += 5
        XCTAssertNil(t.lineShown(name: name))
        // A tap joins again, at the back.
        t.heard(.talking(who: 5, limit: 60000))
        t.press()
        XCTAssertEqual(sink.messages.last, .floorLine)
    }

    func testEveryoneSeesTheLine() {
        let t = onChannel()
        t.heard(.line([5]))
        XCTAssertEqual(t.lineShown(name: name), "Next: Cat")
        // The Talker sees who waits.
        t.heard(.end(who: 1, reason: .end))
        t.press()
        t.heard(.granted(limit: 60000))
        XCTAssertEqual(t.screen, .talking)
        XCTAssertEqual(t.lineShown(name: name), "Cat is waiting")
    }

    func testAChangeOfSettingShowsFor5Seconds() {
        let t = onChannel(turns: .breakIn)
        XCTAssertNil(t.turnsNotice)
        t.heard(.turns(.lineUp))
        XCTAssertEqual(t.turnsNotice, "Taking turns is now Line up")
        XCTAssertEqual(sounds, [], "with no sound")
        t.press()
        XCTAssertEqual(sink.messages, [.floorLine], "and a press now lines up")
        now += 5
        XCTAssertNil(t.turnsNotice)
    }

    func testABreakInChannelIsUnchanged() {
        let t = onChannel(turns: .breakIn)
        t.press()
        XCTAssertEqual(sink.messages, [.floor], "no `line:true`")
        XCTAssertTrue(capture.running)
        t.heard(.denied(who: 1))
        XCTAssertEqual(sounds, [.busy])
        XCTAssertEqual(t.screen, .wait)
        XCTAssertFalse(t.inLine)
        t.release()
        XCTAssertNil(t.lineShown(name: name))
    }

    func testAFullLineIsDenied() {
        let t = onChannel()
        t.press()
        t.heard(.denied(who: 1))
        XCTAssertEqual(sounds, [.busy])
        XCTAssertEqual(t.screen, .wait)
    }

    // MARK: OPEN

    /// At OPEN and hearing, on the Line up Channel, while Alice talks.
    func openWhileAliceTalks() -> TalkController {
        let t = onChannel()
        t.switchTo(open: true)
        t.heard(.open(who: 7, on: true))
        t.played()
        after(0.5, t)
        XCTAssertEqual(t.open.state, .muted, "Alice is talking")
        return t
    }

    func testOpenTappingIn() {
        let t = openWhileAliceTalks()
        t.press()
        XCTAssertEqual(sink.messages, [.open(on: true)], "an open Radio acts on the release")
        after(0.3, t)
        t.release()
        XCTAssertEqual(sink.messages, [.open(on: true), .floorLine])
        XCTAssertEqual(told, [.chimeOpen], "no hint: it lined up")
        t.heard(.line([7]))
        XCTAssertEqual(sounds, [.inLine])
        XCTAssertTrue(t.inLine)
        XCTAssertEqual(t.lineShown(name: name), "You're next")
        // Your turn: two chirps, "Your turn: go ahead", and speech starts the open Turn.
        yourTurn(t)
        XCTAssertEqual(sounds, [.inLine, .chirpTwice])
        XCTAssertEqual(t.screen, .talking)
        XCTAssertEqual(t.lineShown(name: name), "Your turn: go ahead")
        XCTAssertEqual(t.yourTurnSeconds, 5)
        t.played() // the chirps have played
        after(0.4, t)
        XCTAssertEqual(t.open.state, .yourTurn)
        capture.feedFrames(5, from: 0, step: 0)
        capture.feedFrames(12, from: 8000, step: 0)
        XCTAssertEqual(t.open.state, .talking)
        XCTAssertFalse(sink.messages.dropFirst(2).contains(.floor), "no `floor` for its voice: the Floor is its own")
        XCTAssertGreaterThan(sink.frames.count, 0)
        XCTAssertEqual(sink.frames.first?.header.seq, 0)
    }

    func testOpenTapToLeaveAndAMissedTurn() {
        let t = openWhileAliceTalks()
        t.press()
        t.release()
        t.heard(.line([7]))
        t.press()
        t.release()
        XCTAssertEqual(sink.messages, [.open(on: true), .floorLine, .end], "another tap leaves")
        XCTAssertFalse(t.inLine)
        // In again, and your turn passes with no speech.
        t.press()
        t.release()
        t.heard(.line([7]))
        yourTurn(t)
        after(5.1, t)
        XCTAssertEqual(t.lineShown(name: name), "Missed your turn")
        XCTAssertEqual(sink.messages.last, .floorLine, "nothing sent when it passes")
    }

    func testOpenOnABreakInChannelATapIsTheHint() {
        let t = onChannel(turns: .breakIn)
        t.switchTo(open: true)
        t.heard(.open(who: 7, on: true))
        t.played()
        after(0.5, t)
        t.press()
        t.release()
        XCTAssertEqual(told, [.chimeOpen, .hintOpen])
        XCTAssertEqual(sink.messages, [.open(on: true)])
    }
}
