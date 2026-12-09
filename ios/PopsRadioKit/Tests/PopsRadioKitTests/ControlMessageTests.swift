import Foundation
import XCTest
@testable import PopsRadioKit

/// Control messages (docs/protocol.md, "Control Messages"). The examples are read from
/// the spec itself, so a message added to the spec fails here until the Swift reads it.
final class ControlMessageTests: XCTestCase {
    struct Example {
        let heading: String
        let json: String
    }

    func controlSection() throws -> String {
        RepoSources.section(try RepoSources.protocolSpec(), from: "# Control Messages", to: "# Audio Frames")
    }

    /// Each `~~~ json` block under "From the Service", with the `###` heading it sits under.
    func serviceExamples() throws -> [Example] {
        let service = RepoSources.section(try controlSection(), from: "## From the Service", to: "## From a Radio")
        var examples: [Example] = []
        var heading = ""
        var block: [String]?
        for line in service.components(separatedBy: "\n") {
            if line.hasPrefix("### ") {
                heading = String(line.dropFirst(4))
            } else if line == "~~~ json" {
                block = []
            } else if line == "~~~", let b = block {
                examples.append(Example(heading: heading, json: b.joined(separator: "\n")))
                block = nil
            } else if block != nil {
                block!.append(line)
            }
        }
        return examples
    }

    /// The `{"t":...}` in each row of the "Messages from a Radio" table.
    func radioExamples() throws -> [String] {
        let radio = RepoSources.section(try controlSection(), from: "## From a Radio", to: "# ")
        return RepoSources.matches(#"^\| `(\{"t":[^`]*\})` \|"#, in: radio).map { $0[0] }
    }

    /// The spec's example as JSON. The Swift reads every message and field in them: `limit` since
    /// #697, and RFC 0013's `turns` and `line` and RFC 0014's `within` since #698.
    func specJSON(_ e: Example) throws -> JSON {
        try JSON(Data(e.json.utf8))
    }

    /// The service examples: every one, now that the Swift reads them all.
    func readExamples() throws -> [Example] {
        try serviceExamples()
    }

    // MARK: - From the service, round trips through the spec's own examples

    func testFindsAnExampleUnderEveryServiceHeading() throws {
        let examples = try serviceExamples()
        let headings = Set(examples.map(\.heading))
        XCTAssertEqual(headings.count, 18, "one heading per message: \(headings.sorted())")
        XCTAssertEqual(examples.count, 24, "joined and granted have two examples, paused two, replay three, and elsewhere two")
    }

    func testEveryServiceExampleDecodesAndEncodesBackTheSame() throws {
        for e in try readExamples() {
            let message = ServiceMessage.decode(e.json)
            if case .ignored(let why) = message {
                XCTFail("\(e.heading): ignored (\(why)): \(e.json)")
                continue
            }
            // The heading's first word is the message's `t`.
            XCTAssertEqual(message.type, e.heading.components(separatedBy: " ")[0], e.json)
            let back = try message.encoded()
            XCTAssertEqual(try JSON(back), try specJSON(e), e.heading)
            XCTAssertEqual(ServiceMessage.decode(back), message, e.heading)
        }
    }

    func testTheSpecsExamplesReadAsTheirFields() throws {
        let decoded = Dictionary(try readExamples().map { ($0.json, ServiceMessage.decode($0.json)) },
                                 uniquingKeysWith: { a, _ in a })
        let want: Set<ServiceMessage> = [
            .joined(Joined(v: 1, you: 3, members: [Member(id: 1, name: "Alice"), Member(id: 3, name: "Bob")],
                           talking: nil, isPrivate: false)),
            .joined(Joined(v: 1, you: 3, members: [Member(id: 1, name: "Alice"), Member(id: 3, name: "Bob"),
                                                   Member(id: 5, name: "Cat")],
                           talking: 1, limit: 21400, isPrivate: false, turns: .lineUp, line: [5])),
            .member(Member(id: 3, name: "Bob"), present: true),
            .granted(limit: 60000),
            .granted(limit: 60000, within: 5000),
            .denied(who: 1),
            .talking(who: 1, limit: 30000),
            .end(who: 1, reason: .end),
            .transcript(Transcript(who: 1, name: "Alice", spurt: 12, text: "Lunch is at noon", at: 1764792000000)),
            .transcripts([Transcript(who: 1, name: "Alice", spurt: 12, text: "Lunch is at noon", at: 1764792000000)]),
            .note(.note(who: 3, name: "Bob", text: "On my way", at: 1764792060000)),
            .privateMode(on: true, who: 3, name: "Bob"),
            .channels,
            .paused(resumes: 1796515200000),
            .paused(resumes: nil),
            .replay(Replay(frames: 96, who: 1, name: "Pop", spurt: 7)),
            .replay(Replay(frames: 61, who: 1, name: "Pop", spurt: 7, ended: .end)),
            .replay(Replay(frames: 0)),
            .elsewhere(Elsewhere(ref: "a01b6c2d8e9f40718293a4b5c6d7e8f9", event: "turn",
                                 turn: "9b2e4c1d7a3f5e60", name: "Pat")),
            .elsewhere(Elsewhere(ref: "a01b6c2d8e9f40718293a4b5c6d7e8f9", event: "transcript",
                                 turn: "9b2e4c1d7a3f5e60", name: "Pat", at: 1764792000000,
                                 text: "Dinner's ready", quiet: true)),
            .open(who: 3, on: true),
            .turns(.lineUp),
            .line([5, 2]),
            .pong,
        ]
        XCTAssertEqual(Set(decoded.values), want)
    }

    // MARK: - From a Radio

    func testFindsTheSevenRadioMessages() throws {
        XCTAssertEqual(try radioExamples().count, 7)
    }

    func testEveryRadioExampleEncodesTheSame() throws {
        let want: [String: RadioMessage] = [
            #"{"t":"floor"}"#: .floor,
            #"{"t":"floor","line":true}"#: .floorLine,
            #"{"t":"end"}"#: .end,
            #"{"t":"private","on":true}"#: .privateMode(on: true),
            #"{"t":"ping"}"#: .ping,
            #"{"t":"note","text":"On my way"}"#: .note(text: "On my way"),
            #"{"t":"open","on":true}"#: .open(on: true),
        ]
        for json in try radioExamples() {
            let message = try XCTUnwrap(want[json], "a Radio message the Swift doesn't send: \(json)")
            XCTAssertEqual(try JSON(Data(message.text.utf8)), try JSON(Data(json.utf8)), json)
            XCTAssertEqual(RadioMessage.decode(json), message, json)
        }
    }

    func testTheSingleFieldMessagesAreExactlyTheSpecsText() {
        XCTAssertEqual(RadioMessage.floor.text, #"{"t":"floor"}"#)
        XCTAssertEqual(RadioMessage.end.text, #"{"t":"end"}"#)
        XCTAssertEqual(RadioMessage.ping.text, #"{"t":"ping"}"#)
    }

    func testOpenOffIsABooleanFalse() {
        XCTAssertEqual(RadioMessage.open(on: false).text, #"{"t":"open","on":false}"#)
        XCTAssertEqual(RadioMessage.decode(#"{"t":"open","on":false}"#), .open(on: false))
    }

    func testANotesTextIsEscapedAsJSON() throws {
        let text = "She said \"hi\" \\ <b>/</b> \u{270E} \u{1F600}"
        let json = RadioMessage.note(text: text).text
        let back = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: String]
        XCTAssertEqual(back, ["t": "note", "text": text])
        XCTAssertEqual(RadioMessage.decode(json), .note(text: text))
    }

    func testPrivateOffIsTranscribe() throws {
        let json = RadioMessage.privateMode(on: false).text
        XCTAssertEqual(try JSON(Data(json.utf8)), try JSON(Data(#"{"t":"private","on":false}"#.utf8)))
    }

    // MARK: - What is ignored

    func testAnUnknownTypeIsIgnored() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"later","who":1}"#), .ignored(.unknownType("later")))
        XCTAssertEqual(RadioMessage.decode(#"{"t":"granted"}"#), nil)
    }

    // MARK: - Taking turns and the Line (#698; RFC 0013 and 0014)

    func testTurnsAndLineAreReadOnJoined() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"joined","v":1,"you":3,"members":[],"talking":null,"private":false,"turns":"line-up","line":[5,3]}"#),
                       .joined(Joined(v: 1, you: 3, members: [], talking: nil, isPrivate: false, turns: .lineUp, line: [5, 3])))
        // No `turns`, from an older service, or one this Radio doesn't know: Break in.
        for turns in ["", #","turns":"later""#, #","turns":7"#] {
            XCTAssertEqual(ServiceMessage.decode(#"{"t":"joined","v":1,"you":3,"members":[],"talking":null,"private":false\#(turns)}"#),
                           .joined(Joined(v: 1, you: 3, members: [], talking: nil, isPrivate: false)), turns)
        }
        // The Line is read only on a Line up Channel.
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"joined","v":1,"you":3,"members":[],"talking":null,"private":false,"turns":"break-in","line":[5]}"#),
                       .joined(Joined(v: 1, you: 3, members: [], talking: nil, isPrivate: false)))
        // A `line` that isn't one is an empty Line, and the `joined` still counts.
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"joined","v":1,"you":3,"members":[],"talking":null,"private":false,"turns":"line-up","line":"5"}"#),
                       .joined(Joined(v: 1, you: 3, members: [], talking: nil, isPrivate: false, turns: .lineUp)))
    }

    func testTurnsAndLineMessages() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"turns","mode":"line-up"}"#), .turns(.lineUp))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"turns","mode":"break-in"}"#), .turns(.breakIn))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"turns","mode":"later"}"#), .turns(.breakIn))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"line","order":[]}"#), .line([]))
        // An entry that isn't a sender id is skipped; the rest keep their order.
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"line","order":[5,"x",-1,70000,2]}"#), .line([5, 2]))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"line"}"#), .ignored(.malformed("line")))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"line","order":5}"#), .ignored(.malformed("line")))
    }

    func testWithinIsReadOnGranted() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"granted","limit":60000,"within":5000}"#), .granted(limit: 60000, within: 5000))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"granted","limit":60000}"#), .granted(limit: 60000, within: nil))
        for bad in ["null", #""5000""#, "-1", "5000.5", "86400001"] {
            XCTAssertEqual(ServiceMessage.decode(#"{"t":"granted","limit":60000,"within":\#(bad)}"#), .granted(limit: 60000), bad)
        }
    }

    func testFloorWithLineIsItsOwnMessage() {
        XCTAssertEqual(RadioMessage.floorLine.text, #"{"t":"floor","line":true}"#)
        XCTAssertEqual(RadioMessage.decode(#"{"t":"floor","line":true}"#), .floorLine)
        XCTAssertEqual(RadioMessage.decode(#"{"t":"floor","line":false}"#), .floor)
    }

    func testTakingTurnsWords() {
        XCTAssertEqual(TakingTurns.lineUp.settingsLine, "Taking turns: Line up")
        XCTAssertEqual(TakingTurns.breakIn.settingsLine, "Taking turns: Break in")
        XCTAssertEqual(TakingTurns.settingsNote, "An Owner or Admin can change this in the Portal")
        XCTAssertEqual(TakingTurns.lineUp.changedLine, "Taking turns is now Line up")
        XCTAssertEqual(TakingTurns.breakIn.changedLine, "Taking turns is now Break in")
    }

    // MARK: - The Turn's limit (#697)

    func testLimitIsReadOnGrantedTalkingAndJoined() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"granted","limit":60000}"#), .granted(limit: 60000))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"talking","who":1,"limit":30000}"#), .talking(who: 1, limit: 30000))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"joined","v":1,"you":3,"members":[],"talking":1,"limit":21400,"private":false}"#),
                       .joined(Joined(v: 1, you: 3, members: [], talking: 1, limit: 21400, isPrivate: false)))
    }

    func testNoLimitFromAnOlderServiceIsNoCountdown() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"granted"}"#), .granted(limit: nil))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"talking","who":1}"#), .talking(who: 1, limit: nil))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"joined","v":1,"you":3,"members":[],"talking":1,"private":false}"#),
                       .joined(Joined(v: 1, you: 3, members: [], talking: 1, isPrivate: false)))
        // A limit with no Turn is none.
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"joined","v":1,"you":3,"members":[],"talking":null,"limit":5000,"private":false}"#),
                       .joined(Joined(v: 1, you: 3, members: [], talking: nil, isPrivate: false)))
    }

    func testALimitThatIsntOneIsNoneButTheMessageStillCounts() {
        for bad in ["null", #""5000""#, "-1", "5000.5", "86400001", "99999999999999999999", "[1]"] {
            XCTAssertEqual(ServiceMessage.decode(#"{"t":"granted","limit":\#(bad)}"#), .granted(limit: nil), bad)
            XCTAssertEqual(ServiceMessage.decode(#"{"t":"talking","who":2,"limit":\#(bad)}"#), .talking(who: 2, limit: nil), bad)
        }
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"granted","limit":0}"#), .granted(limit: 0))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"granted","limit":86400000}"#), .granted(limit: 86_400_000))
    }

    func testUnknownFieldsAreIgnored() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"granted","new":[1,{"x":null}]}"#), .granted())
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"talking","who":2,"why":"later"}"#), .talking(who: 2))
    }

    func testWhatIsntAControlMessageIsIgnored() {
        XCTAssertEqual(ServiceMessage.decode("not json"), .ignored(.notJSON))
        XCTAssertEqual(ServiceMessage.decode(""), .ignored(.notJSON))
        XCTAssertEqual(ServiceMessage.decode("[1,2]"), .ignored(.notJSON))
        XCTAssertEqual(ServiceMessage.decode(#"{"who":1}"#), .ignored(.noType))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":7}"#), .ignored(.noType))
    }

    func testAMessageWithoutTheFieldsItNeedsIsIgnored() {
        // As the R1 does since #384: a who that isn't a sender id must not act on Member 0.
        for json in [
            #"{"t":"denied"}"#,
            #"{"t":"talking","who":"1"}"#,
            #"{"t":"talking","who":1.5}"#,
            #"{"t":"talking","who":-1}"#,
            #"{"t":"talking","who":65536}"#,
            #"{"t":"talking","who":null}"#,
            #"{"t":"end","reason":"end"}"#,
            #"{"t":"member","id":3,"name":"Bob"}"#,
            #"{"t":"member","id":3,"present":true}"#,
            #"{"t":"transcript","who":1,"name":"Alice","spurt":12,"at":1}"#,
            #"{"t":"transcript","name":"Alice","spurt":12,"text":"Hi","at":1}"#,
            #"{"t":"transcript","who":1,"name":"Alice","text":"Hi","at":1}"#,
            #"{"t":"transcripts"}"#,
            #"{"t":"transcripts","list":{}}"#,
            #"{"t":"private","who":3,"name":"Bob"}"#,
            #"{"t":"paused","on":true}"#,
            #"{"t":"paused"}"#,
            #"{"t":"replay","who":1}"#,
            #"{"t":"replay","frames":"3"}"#,
        ] {
            let type = (try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])?["t"] as? String
            XCTAssertEqual(ServiceMessage.decode(json), .ignored(.malformed(type!)), json)
        }
    }

    func testJoinedSkipsMalformedMembers() {
        let json = #"{"t":"joined","v":1,"you":3,"members":[{"id":1,"name":"Alice"},{"id":"2","name":"x"},7,{"name":"y"},{"id":3,"name":"Bob"}],"talking":null,"private":false}"#
        guard case .joined(let joined) = ServiceMessage.decode(json) else { return XCTFail() }
        XCTAssertEqual(joined.members, [Member(id: 1, name: "Alice"), Member(id: 3, name: "Bob")])
    }

    func testJoinedIsLenientWhereTheR1Is() {
        // No members is none; a talking that isn't an integer is nobody; private is only ever true.
        let json = #"{"t":"joined","v":1,"you":3,"talking":"x","private":"yes"}"#
        XCTAssertEqual(ServiceMessage.decode(json),
                       .joined(Joined(v: 1, you: 3, members: [], talking: nil, isPrivate: false)))
    }

    func testJoinedKeepsAMissingOrOddVersionForTheSubprotocolCheck() {
        // The subprotocol rule decides what a bad v means: here it is only read.
        guard case .joined(let none) = ServiceMessage.decode(#"{"t":"joined","you":3}"#),
              case .joined(let odd) = ServiceMessage.decode(#"{"t":"joined","v":"1","you":3}"#) else { return XCTFail() }
        XCTAssertNil(none.v)
        XCTAssertNil(odd.v)
    }

    func testAModeChangeNeedsOnlyOn() {
        // As the R1: losing a flip to Private for want of a name would leave the mode stale.
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"private","on":true}"#), .privateMode(on: true, who: nil, name: nil))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"private","on":false,"who":"x","name":7}"#),
                       .privateMode(on: false, who: nil, name: nil))
    }

    func testATranscriptNeedsOnlyWhoSpurtAndText() {
        // As the R1: a missing or odd name or at is none, not a lost Transcript.
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"transcript","who":1,"spurt":12,"text":"Hi","name":null,"at":"soon"}"#),
                       .transcript(Transcript(who: 1, name: nil, spurt: 12, text: "Hi", at: nil)))
    }

    func testJoinedWithoutYouIsLeftToTheSubprotocolCheck() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"joined","v":1,"members":[]}"#),
                       .joined(Joined(v: 1, you: nil, members: [], talking: nil, isPrivate: false)))
    }

    func testTranscriptsSkipsMalformedEntries() {
        let json = #"{"t":"transcripts","list":[{"who":1,"name":"Alice","spurt":12,"text":"Hi","at":5},{"who":2},"x"]}"#
        XCTAssertEqual(ServiceMessage.decode(json),
                       .transcripts([Transcript(who: 1, name: "Alice", spurt: 12, text: "Hi", at: 5)]))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"transcripts","list":[]}"#), .transcripts([]))
    }

    // MARK: - Notes (RFC 0011)

    /// The `~~~ json` blocks of the spec's "Notes" section.
    func notesExamples() throws -> [String] {
        let notes = RepoSources.section(try RepoSources.protocolSpec(), from: "# Notes", to: "# Private")
        var examples: [String] = []
        var block: [String]?
        for line in notes.components(separatedBy: "\n") {
            if line == "~~~ json" { block = [] }
            else if line == "~~~", let b = block { examples.append(b.joined(separator: "\n")); block = nil }
            else if block != nil { block!.append(line) }
        }
        return examples
    }

    func testTheNotesSectionsListHasATranscriptAndANoteInOrder() throws {
        let list = try XCTUnwrap(try notesExamples().first { $0.hasPrefix(#"{"t":"transcripts""#) })
        let want = ServiceMessage.transcripts([
            Transcript(who: 1, name: "Alice", spurt: 12, text: "Lunch is at noon", at: 1764792000000),
            .note(who: 3, name: "Bob", text: "On my way", at: 1764792060000),
        ])
        XCTAssertEqual(ServiceMessage.decode(list), want)
        // And back: the Note with "note":true and no spurt, as the spec writes it.
        XCTAssertEqual(try JSON(try want.encoded()), try JSON(Data(list.utf8)))
    }

    func testANoteListEntryNeedsNoSpurt() {
        let json = #"{"t":"transcripts","list":[{"who":3,"name":"Bob","text":"On my way","at":7,"note":true}]}"#
        guard case .transcripts(let list) = ServiceMessage.decode(json) else { return XCTFail() }
        XCTAssertEqual(list, [.note(who: 3, name: "Bob", text: "On my way", at: 7)])
        XCTAssertTrue(list[0].isNote)
        XCTAssertNil(list[0].spurt)
    }

    func testAnEntryWithNoSpurtThatIsntANoteIsSkipped() {
        let json = #"{"t":"transcripts","list":[{"who":3,"name":"Bob","text":"Hi","at":7},{"who":3,"text":"Hi","note":false}]}"#
        XCTAssertEqual(ServiceMessage.decode(json), .transcripts([]))
    }

    func testANoteNeedsOnlyWhoAndText() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"note","who":3,"text":"Hi","name":7,"at":"soon"}"#),
                       .note(.note(who: 3, name: nil, text: "Hi", at: nil)))
        for json in [#"{"t":"note","name":"Bob","text":"Hi","at":1}"#, #"{"t":"note","who":3,"name":"Bob","at":1}"#,
                     #"{"t":"note","who":3,"text":7}"#] {
            XCTAssertEqual(ServiceMessage.decode(json), .ignored(.malformed("note")), json)
        }
    }

    func testANoteIsShownWithThePencil() {
        XCTAssertEqual(Transcript.noteLine(name: "Bob", text: "On my way"), "✎ Bob: On my way")
    }

    func testANotesTextIsPlainTextAsSent() {
        // Never markup: the words are kept as they came.
        let json = #"{"t":"note","who":3,"name":"Bob","text":"<b>*hi*</b> [x](y)","at":1}"#
        guard case .note(let n) = ServiceMessage.decode(json) else { return XCTFail() }
        XCTAssertEqual(n.text, "<b>*hi*</b> [x](y)")
    }

    func testAnEndStillEndsTheTurnWithAReasonItDoesntKnow() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"end","who":1,"reason":"preempted"}"#),
                       .end(who: 1, reason: .other("preempted")))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"end","who":1}"#), .end(who: 1, reason: .other("")))
        for r in ["end", "silence", "limit", "left", "yield"] {
            XCTAssertEqual(EndReason(rawValue: r).rawValue, r)
        }
        XCTAssertEqual(EndReason(rawValue: "silence"), .silence)
    }

    func testYieldIsAnOpenTurnGivingWayToAPressedButton() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"end","who":3,"reason":"yield"}"#), .end(who: 3, reason: .yield))
        XCTAssertEqual(EndReason(rawValue: "yield"), .yield)
    }

    // MARK: - Open mode (RFC 0012)

    func testOpenSaysWhoAndWhetherTheyAreOpenNow() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"open","who":3,"on":true}"#), .open(who: 3, on: true))
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"open","who":3,"on":false}"#), .open(who: 3, on: false))
        XCTAssertEqual(ServiceMessage.open(who: 3, on: true).type, "open")
    }

    func testAnOpenWithoutWhoOrABooleanOnIsIgnored() {
        for json in [#"{"t":"open","on":true}"#, #"{"t":"open","who":3}"#, #"{"t":"open","who":3,"on":"true"}"#,
                     #"{"t":"open","who":-1,"on":true}"#, #"{"t":"open","who":"3","on":true}"#] {
            XCTAssertEqual(ServiceMessage.decode(json), .ignored(.malformed("open")), json)
        }
    }

    func testJoinedMarksTheMembersThatAreOpen() {
        let json = #"{"t":"joined","v":1,"you":3,"members":[{"id":1,"name":"Pop","open":true},"#
            + #"{"id":2,"name":"Nana","open":false},{"id":3,"name":"Bob"},{"id":4,"name":"Jo","open":"yes"}],"#
            + #""talking":null,"private":false}"#
        guard case .joined(let j) = ServiceMessage.decode(json) else { return XCTFail() }
        // `open` counts only as `true`: absent, or anything else, is not open.
        XCTAssertEqual(j.members, [Member(id: 1, name: "Pop", open: true), Member(id: 2, name: "Nana"),
                                   Member(id: 3, name: "Bob"), Member(id: 4, name: "Jo")])
    }

    func testAMemberThatIsNotOpenIsSentWithNoOpenField() throws {
        let j = ServiceMessage.joined(Joined(v: 1, you: 3, members: [Member(id: 1, name: "Pop", open: true),
                                                                     Member(id: 3, name: "Bob")],
                                             talking: nil, isPrivate: false))
        let back = try JSONSerialization.jsonObject(with: try j.encoded()) as? [String: Any]
        let members = try XCTUnwrap(back?["members"] as? [[String: Any]])
        XCTAssertEqual(members[0]["open"] as? Bool, true)
        XCTAssertNil(members[1]["open"])
        XCTAssertEqual(ServiceMessage.decode(try j.encoded()), j)
    }

    func testResumedEarlyIgnoresAnyResumes() {
        XCTAssertEqual(ServiceMessage.decode(#"{"t":"paused","on":false,"resumes":5}"#), .paused(resumes: nil))
    }

    func testNoPrefixOfAnyExampleCrashes() throws {
        // Malformed input never crashes: every truncation of every example is read or ignored.
        for json in try serviceExamples().map(\.json) + radioExamples() {
            for n in 0...json.utf8.count {
                let cut = String(decoding: Array(json.utf8.prefix(n)), as: UTF8.self)
                _ = ServiceMessage.decode(cut)
                _ = RadioMessage.decode(cut)
            }
        }
    }

    func testIgnoredWontEncode() {
        XCTAssertThrowsError(try ServiceMessage.ignored(.notJSON).encoded())
    }
}

/// Any JSON value, to compare two texts as JSON rather than as strings (key order aside).
enum JSON: Hashable, Decodable {
    case null, bool(Bool), int(Int64), double(Double), string(String), array([JSON]), object([String: JSON])

    init(_ data: Data) throws { self = try JSONDecoder().decode(JSON.self, from: data) }

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let i = try? c.decode(Int64.self) { self = .int(i) }
        else if let d = try? c.decode(Double.self) { self = .double(d) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSON].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSON].self)) }
    }
}
