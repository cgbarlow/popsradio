import XCTest
@testable import PopsRadioKit

/// The Turn's countdown (#697; docs/client-behaviour.md, "The countdown"), with core/test_turns.c's
/// cases, so the iPhone counts as the puck and the radio do. Times are in seconds, as
/// `ProcessInfo.systemUptime`.
final class CountdownTests: XCTestCase {
    private func heard(_ c: inout Countdown, _ json: String, at now: TimeInterval) {
        c.heard(ServiceMessage.decode(json), at: now)
    }

    func testCountsFrom10To1ByTheRadiosOwnClock() {
        var c = Countdown()
        XCTAssertNil(c.seconds(at: 0))
        heard(&c, #"{"t":"granted","limit":60000}"#, at: 1)
        XCTAssertTrue(c.turn && c.mine)
        XCTAssertNil(c.seconds(at: 1))
        XCTAssertNil(c.seconds(at: 50.999), "10.001 s left: above 10")
        XCTAssertEqual(c.seconds(at: 51), 10, "10 s left")
        XCTAssertEqual(c.seconds(at: 51.001), 10, "rounded up")
        XCTAssertEqual(c.seconds(at: 52), 9)
        XCTAssertEqual(c.seconds(at: 52.5), 9)
        XCTAssertEqual(c.seconds(at: 58.999), 3)
        XCTAssertEqual(c.seconds(at: 60), 1)
        XCTAssertEqual(c.seconds(at: 60.999), 1)
        XCTAssertNil(c.seconds(at: 61), "its time is up: the service's `end` follows")
        XCTAssertNil(c.seconds(at: 70))
        // Each whole second from 10 down to 1.
        for want in stride(from: 10, through: 1, by: -1) {
            XCTAssertEqual(c.seconds(at: 61 - TimeInterval(want)), want)
        }
        XCTAssertTrue(c.counting(at: 60.999))
        XCTAssertFalse(c.counting(at: 61))
    }

    func testAnotherMembersOpenTurn() {
        var c = Countdown()
        heard(&c, #"{"t":"joined","v":1,"you":3,"members":[],"talking":null,"private":false}"#, at: 0)
        heard(&c, #"{"t":"talking","who":4,"limit":30000}"#, at: 0)
        XCTAssertTrue(c.turn)
        XCTAssertFalse(c.mine)
        XCTAssertEqual(c.talker, 4)
        XCTAssertNil(c.seconds(at: 19.999))
        XCTAssertEqual(c.seconds(at: 22), 8)
    }

    func testFromJoined() {
        var c = Countdown()
        heard(&c, #"{"t":"joined","v":1,"you":3,"members":[],"talking":1,"limit":21400,"private":false}"#, at: 1)
        XCTAssertEqual(c.talker, 1)
        XCTAssertFalse(c.mine)
        XCTAssertNil(c.seconds(at: 12.399))
        XCTAssertEqual(c.seconds(at: 12.4), 10)
        XCTAssertEqual(c.seconds(at: 22.399), 1)
        // No `limit` when the Floor is free; one given anyway is not a Turn.
        heard(&c, #"{"t":"joined","v":1,"you":3,"members":[],"talking":null,"limit":5000,"private":false}"#, at: 0)
        XCTAssertFalse(c.turn)
        XCTAssertNil(c.seconds(at: 0))
        // This Radio's own Turn, after a drop.
        heard(&c, #"{"t":"joined","v":1,"you":3,"members":[],"talking":3,"limit":5000,"private":false}"#, at: 0)
        XCTAssertTrue(c.mine)
        XCTAssertEqual(c.seconds(at: 0), 5)
    }

    func testNothingWithoutALimit() {
        var c = Countdown()
        heard(&c, #"{"t":"talking","who":1}"#, at: 0)
        XCTAssertTrue(c.turn)
        for half in 0..<240 { XCTAssertNil(c.seconds(at: TimeInterval(half) / 2)) }
        XCTAssertFalse(c.counting(at: 0))
        for bad in [#"null"#, #""5000""#, "-1", "5000.5", "86400001", "99999999999999999999"] {
            heard(&c, #"{"t":"talking","who":1,"limit":5000}"#, at: 0)
            XCTAssertEqual(c.seconds(at: 0), 5)
            heard(&c, #"{"t":"talking","who":1,"limit":\#(bad)}"#, at: 0)
            XCTAssertTrue(c.turn, bad)
            XCTAssertNil(c.seconds(at: 0), bad)
        }
        // A `talking` that can't be read changes nothing.
        heard(&c, #"{"t":"talking","who":1,"limit":5000}"#, at: 0)
        heard(&c, #"{"t":"talking","who":70000,"limit":1000}"#, at: 0)
        XCTAssertEqual(c.seconds(at: 0), 5)
    }

    func testClearedOnEnd() {
        var c = Countdown()
        heard(&c, #"{"t":"talking","who":1,"limit":8000}"#, at: 0)
        XCTAssertEqual(c.seconds(at: 0), 8)
        heard(&c, #"{"t":"end","who":1,"reason":"end"}"#, at: 0.01)
        XCTAssertFalse(c.turn)
        XCTAssertNil(c.seconds(at: 0.01))
        // The next Turn's own limit.
        heard(&c, #"{"t":"granted","limit":60000}"#, at: 0.02)
        XCTAssertNil(c.seconds(at: 0.02))
        XCTAssertEqual(c.seconds(at: 51.02), 9)
        heard(&c, #"{"t":"end","who":2,"reason":"limit"}"#, at: 51.03)
        XCTAssertNil(c.seconds(at: 51.03))
        // A dropped link too.
        heard(&c, #"{"t":"talking","who":1,"limit":8000}"#, at: 0)
        c.linkDown()
        XCTAssertNil(c.seconds(at: 0))
    }

    func testOtherMessagesChangeNothing() {
        var c = Countdown()
        heard(&c, #"{"t":"talking","who":1,"limit":5000}"#, at: 0)
        for json in [#"{"t":"denied","who":1}"#, #"{"t":"pong"}"#, #"{"t":"member","id":4,"name":"Cat","present":true}"#,
                     #"{"t":"open","who":1,"on":true}"#, "not json"] {
            heard(&c, json, at: 0)
            XCTAssertEqual(c.seconds(at: 0), 5, json)
        }
    }

    // MARK: - What the screen shows

    func testTheTalkerSeesTheFiguresOnTalking() {
        var c = Countdown()
        heard(&c, #"{"t":"joined","v":1,"you":3,"members":[],"talking":null,"private":false}"#, at: 0)
        heard(&c, #"{"t":"granted","limit":60000}"#, at: 0)
        XCTAssertNil(c.shown(in: .talking, members: [], at: 49.999))
        XCTAssertEqual(c.shown(in: .talking, members: [], at: 52), .figures(8))
        XCTAssertNil(c.shown(in: .ready, members: [], at: 52))
        XCTAssertNil(c.shown(in: .listening(talker: "Pop"), members: [], at: 52), "no listener's line for its own Turn")
    }

    func testAListenerSeesTheLine() {
        var c = Countdown()
        let members = [Member(id: 1, name: "Pop"), Member(id: 2, name: "Nana", open: true), Member(id: 3, name: "Bob")]
        heard(&c, #"{"t":"joined","v":1,"you":3,"members":[],"talking":null,"private":false}"#, at: 0)
        heard(&c, #"{"t":"talking","who":1,"limit":60000}"#, at: 0)
        XCTAssertEqual(c.shown(in: .listening(talker: "Pop"), members: members, at: 52), .line("Pop \u{00B7} 8 s left"))
        XCTAssertNil(c.shown(in: .talking, members: members, at: 52), "no figures for another's Turn")
        XCTAssertNil(c.shown(in: .listening(talker: "Pop"), members: members, at: 49))
        // An open Member's Turn: " · OPEN" after the name.
        heard(&c, #"{"t":"talking","who":2,"limit":30000}"#, at: 0)
        XCTAssertEqual(c.shown(in: .listening(talker: "Nana"), members: members, at: 29.5),
                       .line("Nana \u{00B7} OPEN \u{00B7} 1 s left"))
        // A Talker not on the list: LISTENING's own name for them.
        heard(&c, #"{"t":"talking","who":9,"limit":9000}"#, at: 0)
        XCTAssertEqual(c.shown(in: .listening(talker: "Someone"), members: members, at: 0), .line("Someone \u{00B7} 9 s left"))
    }

    func testTheLine() {
        XCTAssertEqual(Countdown.line("Pop", seconds: 8), "Pop \u{00B7} 8 s left")
    }
}
