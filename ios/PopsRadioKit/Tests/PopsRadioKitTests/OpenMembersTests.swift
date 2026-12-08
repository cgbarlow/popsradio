import XCTest
@testable import PopsRadioKit

/// Who is open on the Channel, and the lines that show it (RFC 0012; docs/protocol.md "open",
/// "Open Mode"; docs/client-behaviour.md "Open mode"). The words match core/members.c's.
final class OpenMembersTests: XCTestCase {
    var connector: FakeConnector!
    var clock: FakeClock!

    override func setUp() {
        connector = FakeConnector()
        clock = FakeClock()
    }

    func joined(you: Int = 3, _ members: String = #"{"id":1,"name":"Nana"},{"id":3,"name":"Bob"}"#) -> ChannelSession {
        let address = ChannelAddress(base: URL(string: "wss://pops-api.chrisbarlow.nz")!, channel: "kitchen", name: "Bob", token: "t0k")
        let s = ChannelSession(address: address, connector: connector, clock: clock, jitter: { 0 })
        s.start()
        connector.last.open()
        connector.last.say(#"{"t":"joined","v":1,"you":\#(you),"members":[\#(members)],"talking":null,"private":false}"#)
        return s
    }

    // MARK: - The lines

    func testAnOpenMemberIsListedWithOpenBesideTheirName() {
        XCTAssertEqual(OpenMembers.listed(Member(id: 1, name: "Pop", open: true)), "Pop · OPEN")
        XCTAssertEqual(OpenMembers.listed(Member(id: 1, name: "Pop")), "Pop")
    }

    func testReadysLineNamesTheOtherMembersThatAreOpen() {
        let pop = Member(id: 1, name: "Pop", open: true)
        let nana = Member(id: 2, name: "Nana", open: true)
        let jo = Member(id: 4, name: "Jo", open: true)
        let bob = Member(id: 3, name: "Bob")
        XCTAssertNil(OpenMembers.readyLine([bob, Member(id: 1, name: "Pop")], you: 3))
        XCTAssertEqual(OpenMembers.readyLine([pop, bob], you: 3), "Pop is open")
        XCTAssertEqual(OpenMembers.readyLine([pop, nana, bob], you: 3), "Pop and Nana are open")
        XCTAssertEqual(OpenMembers.readyLine([pop, nana, bob, jo], you: 3), "Pop and 2 more are open")
        // This Radio's own openness is shown its own way, not on READY's line.
        XCTAssertNil(OpenMembers.readyLine([Member(id: 3, name: "Bob", open: true)], you: 3))
    }

    func testTheNoticeSaysWhoOpenedOrClosedTheChannel() {
        XCTAssertEqual(OpenMembers.notice(name: "Pop", on: true), "Pop opened the Channel")
        XCTAssertEqual(OpenMembers.notice(name: "Pop", on: false), "Pop closed the Channel")
    }

    // MARK: - The session keeps who is open

    func testJoinedSaysWhoIsAlreadyOpen() {
        let s = joined(#"{"id":1,"name":"Pop","open":true},{"id":3,"name":"Bob"}"#)
        XCTAssertEqual(s.members, [Member(id: 1, name: "Pop", open: true), Member(id: 3, name: "Bob")])
        // Already open when this Radio came on: no notice.
        XCTAssertNil(s.openLine)
    }

    func testOpenMarksAMemberOpenAndShowsTheNoticeForFiveSeconds() {
        let s = joined()
        var changes = 0
        s.onChange = { changes += 1 }
        var heard: [ServiceMessage] = []
        s.onMessage = { heard.append($0) }
        connector.last.say(#"{"t":"open","who":1,"on":true}"#)
        XCTAssertEqual(s.members.first, Member(id: 1, name: "Nana", open: true))
        XCTAssertEqual(s.openLine, "Nana opened the Channel")
        XCTAssertEqual(heard, [.open(who: 1, on: true)])
        XCTAssertEqual(changes, 1)
        clock.advance(by: 4.9)
        XCTAssertEqual(s.openLine, "Nana opened the Channel")
        clock.advance(by: 0.1)
        XCTAssertNil(s.openLine)
        XCTAssertEqual(changes, 2, "the line going is a change too, so the screen redraws")
        XCTAssertTrue(s.members.first!.open, "still open after the line goes")
    }

    func testOpenOffClosesTheChannelAgain() {
        let s = joined(#"{"id":1,"name":"Nana","open":true},{"id":3,"name":"Bob"}"#)
        connector.last.say(#"{"t":"open","who":1,"on":false}"#)
        XCTAssertEqual(s.members.first, Member(id: 1, name: "Nana"))
        XCTAssertEqual(s.openLine, "Nana closed the Channel")
    }

    func testAnOpenThatChangesNothingShowsNothing() {
        let s = joined(#"{"id":1,"name":"Nana","open":true},{"id":3,"name":"Bob"}"#)
        connector.last.say(#"{"t":"open","who":1,"on":true}"#)
        XCTAssertNil(s.openLine)
        connector.last.say(#"{"t":"open","who":9,"on":true}"#)
        XCTAssertNil(s.openLine, "not a Member on the Channel")
    }

    func testThisRadiosOwnOpenIsKeptButBringsNoNotice() {
        let s = joined()
        connector.last.say(#"{"t":"open","who":3,"on":true}"#)
        XCTAssertEqual(s.members.last, Member(id: 3, name: "Bob", open: true))
        XCTAssertNil(s.openLine)
    }

    func testAMemberThatGoesOffIsNoLongerOpenAndComesBackClosed() {
        let s = joined(#"{"id":1,"name":"Nana","open":true},{"id":3,"name":"Bob"}"#)
        connector.last.say(#"{"t":"member","id":1,"name":"Nana","present":false}"#)
        connector.last.say(#"{"t":"member","id":1,"name":"Nana","present":true}"#)
        XCTAssertEqual(s.members.first, Member(id: 1, name: "Nana"))
        XCTAssertNil(s.openLine, "going off is said by member, not by a notice")
    }

    func testJoiningAgainTakesWhoIsOpenFromTheNewJoined() {
        let s = joined(#"{"id":1,"name":"Nana","open":true},{"id":3,"name":"Bob"}"#)
        connector.last.drop()
        clock.advance(by: 1)
        connector.last.open()
        connector.last.join(you: 3, [(1, "Nana"), (3, "Bob")])
        XCTAssertEqual(s.members.first, Member(id: 1, name: "Nana"))
    }
}
