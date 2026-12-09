import XCTest
@testable import PopsRadioKit

/// The Channel's Taking turns, the Line and your turn from it (#698), by core/turns.c's rules.
final class TheLineTests: XCTestCase {
    let names: [UInt16: String] = [1: "Alice", 3: "Bob", 5: "Cat", 6: "Dan"]
    func name(_ id: UInt16) -> String? { names[id] }

    func joined(turns: TakingTurns = .lineUp, line: [UInt16] = [], you: UInt16 = 3) -> TheLine {
        var l = TheLine()
        let changed = l.heard(.joined(Joined(v: 1, you: you, members: [], talking: 1, isPrivate: false,
                                             turns: turns, line: line)), at: 0)
        XCTAssertEqual(changed, [.mode, .line])
        return l
    }

    func testJoinedSaysTheSettingAndTheLine() {
        let l = joined(line: [5, 3])
        XCTAssertEqual(l.turns, .lineUp)
        XCTAssertEqual(l.order, [5, 3])
        XCTAssertEqual(l.place, 2)
        XCTAssertEqual(l.floorEvent, .inLine)
        XCTAssertEqual(l.placeLine, "You're 2nd in line")
        XCTAssertEqual(joined(turns: .breakIn).turns, .breakIn)
    }

    func testThePlaceLine() {
        var l = joined()
        XCTAssertNil(l.placeLine)
        XCTAssertEqual(l.floorEvent, .notInLine)
        l.heard(.line([3]), at: 1)
        XCTAssertEqual(l.placeLine, "You're next")
        XCTAssertEqual(l.floorEvent, .nextInLine)
        XCTAssertEqual(l.openEvent, .nextInLine)
        for (place, words) in [(2, "You're 2nd in line"), (3, "You're 3rd in line"), (4, "You're 4th in line"),
                               (5, "You're 5th in line")] {
            l.heard(.line([UInt16](repeating: 9, count: place - 1) + [3]), at: 1)
            XCTAssertEqual(l.placeLine, words)
        }
    }

    func testNextAndWaitingLeaveThisRadioOut() {
        var l = joined()
        XCTAssertNil(l.nextLine(name: name))
        XCTAssertNil(l.waitingLine(name: name))
        l.heard(.line([3, 5]), at: 1)
        XCTAssertEqual(l.nextLine(name: name), "Next: Cat")
        l.heard(.line([5, 6]), at: 1)
        XCTAssertEqual(l.nextLine(name: name), "Next: Cat, Dan")
        XCTAssertEqual(l.waitingLine(name: name), "Cat and Dan are waiting")
        l.heard(.line([5]), at: 1)
        XCTAssertEqual(l.waitingLine(name: name), "Cat is waiting")
        l.heard(.line([5, 6, 1]), at: 1)
        XCTAssertEqual(l.waitingLine(name: name), "Cat and 2 more are waiting")
        // A Member with no name this Radio knows is left out.
        l.heard(.line([42, 5]), at: 1)
        XCTAssertEqual(l.nextLine(name: name), "Next: Cat")
    }

    func testYourTurnsWindow() {
        var l = joined(line: [3])
        l.heard(.end(who: 1, reason: .end), at: 10)
        l.heard(.granted(limit: 60000, within: 5000), at: 10)
        XCTAssertTrue(l.grantIsYourTurn)
        XCTAssertEqual(l.windowSeconds(at: 10), 5)
        XCTAssertEqual(l.windowSeconds(at: 10.001), 5)
        XCTAssertEqual(l.windowSeconds(at: 11), 4)
        XCTAssertEqual(l.windowSeconds(at: 14.999), 1)
        XCTAssertEqual(l.windowSeconds(at: 15), 0)
        XCTAssertTrue(l.timed(at: 14))
        // `end` closes it, and a plain grant has none.
        l.heard(.end(who: 3, reason: .silence), at: 12)
        XCTAssertFalse(l.grantIsYourTurn)
        XCTAssertEqual(l.windowSeconds(at: 12), 0)
        l.heard(.granted(limit: 60000), at: 20)
        XCTAssertFalse(l.grantIsYourTurn)
    }

    func testMissedYourTurnFor5Seconds() {
        var l = joined()
        XCTAssertNil(l.missedLine(at: 0))
        l.missed(at: 10)
        XCTAssertEqual(l.missedLine(at: 10), "Missed your turn")
        XCTAssertEqual(l.missedLine(at: 14.9), "Missed your turn")
        XCTAssertNil(l.missedLine(at: 15))
    }

    func testAChangeOfSettingShowsFor5SecondsAndToBreakInEmptiesTheLine() {
        var l = joined(line: [5])
        XCTAssertNil(l.noticeLine(at: 0), "no notice on joining")
        XCTAssertEqual(l.heard(.turns(.lineUp), at: 1), [], "no change")
        XCTAssertEqual(l.heard(.turns(.breakIn), at: 2), [.mode, .notice, .line])
        XCTAssertEqual(l.order, [])
        XCTAssertEqual(l.noticeLine(at: 2), "Taking turns is now Break in")
        XCTAssertNil(l.noticeLine(at: 7))
        XCTAssertEqual(l.heard(.turns(.lineUp), at: 8), [.mode, .notice])
        XCTAssertEqual(l.noticeLine(at: 9), "Taking turns is now Line up")
    }

    func testADropForgetsTheLineButNotTheSetting() {
        var l = joined(line: [3])
        l.linkDown()
        XCTAssertNil(l.place)
        XCTAssertEqual(l.turns, .lineUp)
    }
}
