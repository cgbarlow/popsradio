import Foundation
import XCTest
@testable import PopsRadioKit

/// Sending a Note (#610; docs/protocol.md "Notes"; docs/client-behaviour.md "Notes"): made one
/// line as the service makes it, at most 500 characters with a countdown from 50 left, shown at
/// once as "Sending…", its own `note` back as its receipt, "Not sent" after 5 s, and a tap to send
/// it again.
@MainActor
final class NoteSenderTests: XCTestCase {
    var sleep: PairingControllerTests.FakeSleep!
    var sent: [RadioMessage] = []
    var onChannel = true
    var seconds: Double = 1_000
    var logs: [String] = []
    var changes = 0

    override func setUp() async throws {
        sleep = PairingControllerTests.FakeSleep()
        sent = []
        onChannel = true
        seconds = 1_000
        logs = []
        changes = 0
    }

    func sender(you: UInt16 = 3) -> NoteSender {
        let sleep = self.sleep!
        let s = NoteSender(send: { [unowned self] m in
                               guard onChannel else { return false }
                               sent.append(m)
                               return true
                           },
                           now: { [unowned self] in Date(timeIntervalSince1970: seconds) },
                           sleep: { try await sleep.sleep($0) })
        s.onLog = { [unowned self] in logs.append($0) }
        s.onChange = { [unowned self] in changes += 1 }
        s.heard(.joined(Joined(v: 1, you: you, members: [], talking: nil, isPrivate: false)))
        return s
    }

    func settle(_ what: String, _ done: @escaping () -> Bool) async {
        var tries = 0
        while !done() && tries < 2_000 {
            await Task.yield()
            tries += 1
        }
        XCTAssertTrue(done(), "timed out waiting until \(what)")
    }

    func receipt(_ text: String, who: UInt16 = 3, at: Int64 = 7) -> ServiceMessage {
        .note(.note(who: who, name: "Pop", text: text, at: at))
    }

    // MARK: - Folding, as the service does

    func testFoldingMakesOneLineAsTheServiceDoes() {
        XCTAssertEqual(NoteSender.oneLine("  On my\n\n way \t "), "On my way")
        XCTAssertEqual(NoteSender.oneLine("a\r\nb\u{2028}c\u{00A0}\u{00A0}d\u{FEFF}e\u{3000}f"), "a b c d e f")
        XCTAssertEqual(NoteSender.oneLine(" \n\t "), "")
        // JS's \s doesn't take the zero-width space or the next-line control: nor does the service.
        XCTAssertEqual(NoteSender.oneLine("a\u{200B}b\u{0085}c"), "a\u{200B}b\u{0085}c")
    }

    func testLengthIsInCodePoints() {
        XCTAssertEqual(NoteSender.length("\u{1F600}"), 1) // one code point, two UTF-16 units
        XCTAssertEqual(NoteSender.length("e\u{301}"), 2)  // one grapheme, two code points
        XCTAssertEqual(NoteSender.length(" a \n b "), 3)  // counted once made one line
    }

    // MARK: - The countdown and what may be sent

    func testTheCountdownShowsFromFiftyLeft() {
        XCTAssertNil(NoteSender.left(String(repeating: "a", count: 449)))
        XCTAssertEqual(NoteSender.left(String(repeating: "a", count: 450)), 50)
        XCTAssertEqual(NoteSender.left(String(repeating: "a", count: 500)), 0)
        XCTAssertEqual(NoteSender.left(String(repeating: "a", count: 503)), -3)
        XCTAssertEqual(NoteSender.left(String(repeating: "\u{1F600}", count: 460)), 40)
    }

    func testCanSendOnlySomethingUpToFiveHundred() {
        XCTAssertFalse(NoteSender.canSend(""))
        XCTAssertFalse(NoteSender.canSend(" \n "))
        XCTAssertTrue(NoteSender.canSend("hi"))
        XCTAssertTrue(NoteSender.canSend(String(repeating: "a", count: 500)))
        XCTAssertFalse(NoteSender.canSend(String(repeating: "a", count: 501)))
        XCTAssertTrue(NoteSender.canSend(String(repeating: "a", count: 500) + "  \n"), "trimmed first")
    }

    // MARK: - Sending, the receipt and "Not sent"

    func testSendingSendsTheOneLineAndShowsItAtOnce() {
        let s = sender()
        XCTAssertTrue(s.send("  On my\nway "))
        XCTAssertEqual(sent, [.note(text: "On my way")])
        XCTAssertEqual(s.outgoing.map(\.text), ["On my way"])
        XCTAssertEqual(s.outgoing.map(\.state), [.sending])
        XCTAssertEqual(NoteSender.Outgoing.State.sending.words, "Sending\u{2026}")
        XCTAssertGreaterThan(changes, 0)
        XCTAssertTrue(logs.contains("Note sending: On my way"), "\(logs)")
    }

    func testNothingIsSentThatIsEmptyOrTooLong() {
        let s = sender()
        XCTAssertFalse(s.send("  \n "))
        XCTAssertFalse(s.send(String(repeating: "a", count: 501)))
        XCTAssertEqual(sent, [])
        XCTAssertEqual(s.outgoing, [])
    }

    func testItsOwnNoteBackIsItsReceipt() async {
        let s = sender()
        s.send("On my way")
        await settle("waiting for the receipt") { self.sleep.sleepers == 1 }
        XCTAssertEqual(sleep.requests, [NoteSender.receiptSeconds])
        XCTAssertEqual(NoteSender.receiptSeconds, 5)
        s.heard(receipt("On my way"))
        XCTAssertEqual(s.outgoing, [], "the Note itself is now in the list, from the service")
        XCTAssertTrue(logs.contains("Note sent: On my way"), "\(logs)")
        await settle("the wait is let go") { self.sleep.sleepers == 0 }
    }

    func testAnotherMembersNoteWithTheSameWordsIsNoReceipt() {
        let s = sender(you: 3)
        s.send("On my way")
        s.heard(receipt("On my way", who: 5))
        XCTAssertEqual(s.outgoing.map(\.state), [.sending])
    }

    func testOtherWordsFromUsAreNoReceiptForThisOne() {
        let s = sender()
        s.send("On my way")
        s.heard(receipt("On my way!"))
        XCTAssertEqual(s.outgoing.map(\.text), ["On my way"])
    }

    func testNoReceiptInFiveSecondsIsNotSent() async {
        let s = sender()
        s.send("On my way")
        await settle("waiting for the receipt") { self.sleep.sleepers == 1 }
        sleep.wake()
        await settle("Not sent") { s.outgoing.first?.state == .notSent }
        XCTAssertEqual(NoteSender.Outgoing.State.notSent.words, "Not sent")
        XCTAssertTrue(logs.contains("Note not sent: On my way (no receipt in 5 s)"), "\(logs)")
    }

    func testATapSendsANotSentNoteAgain() async {
        let s = sender()
        s.send("On my way")
        await settle("waiting") { self.sleep.sleepers == 1 }
        sleep.wake()
        await settle("Not sent") { s.outgoing.first?.state == .notSent }
        let id = s.outgoing[0].id
        s.resend(id)
        XCTAssertEqual(sent, [.note(text: "On my way"), .note(text: "On my way")])
        XCTAssertEqual(s.outgoing.map(\.state), [.sending])
        await settle("waiting again") { self.sleep.sleepers == 1 }
        s.heard(receipt("On my way"))
        XCTAssertEqual(s.outgoing, [])
    }

    func testALateReceiptStillCounts() async {
        let s = sender()
        s.send("On my way")
        await settle("waiting") { self.sleep.sleepers == 1 }
        sleep.wake()
        await settle("Not sent") { s.outgoing.first?.state == .notSent }
        s.heard(receipt("On my way"))
        XCTAssertEqual(s.outgoing, [], "it was sent after all")
    }

    func testOneReceiptTakesTheOldestOfTwoTheSame() {
        let s = sender()
        s.send("Yes")
        s.send("Yes")
        let ids = s.outgoing.map(\.id)
        XCTAssertEqual(ids.count, 2)
        s.heard(receipt("Yes", at: 1))
        XCTAssertEqual(s.outgoing.map(\.id), [ids[0]], "newest first: the newer one still waits")
        s.heard(receipt("Yes", at: 2))
        XCTAssertEqual(s.outgoing, [])
    }

    func testNewestFirst() {
        let s = sender()
        s.send("One")
        s.send("Two")
        XCTAssertEqual(s.outgoing.map(\.text), ["Two", "One"])
    }

    func testOffTheChannelItIsNotSentAtOnce() {
        let s = sender()
        onChannel = false
        XCTAssertTrue(s.send("On my way"))
        XCTAssertEqual(s.outgoing.map(\.state), [.notSent])
        onChannel = true
        s.resend(s.outgoing[0].id)
        XCTAssertEqual(sent, [.note(text: "On my way")])
        XCTAssertEqual(s.outgoing.map(\.state), [.sending])
    }

    func testTwentyAMinuteThenNotSentWithoutSending() {
        let s = sender()
        for i in 0..<20 { s.send("n\(i)") }
        XCTAssertEqual(sent.count, 20)
        s.send("one too many")
        XCTAssertEqual(sent.count, 20, "the service would drop it")
        XCTAssertEqual(s.outgoing.first?.state, .notSent)
        seconds += 60
        s.resend(s.outgoing[0].id)
        XCTAssertEqual(sent.count, 21, "a minute on, it goes")
    }

    func testJoiningAgainStartsTheMinuteAfresh() {
        let s = sender()
        for i in 0..<20 { s.send("n\(i)") }
        s.heard(.joined(Joined(v: 1, you: 4, members: [], talking: nil, isPrivate: false)))
        s.send("on a new connection")
        XCTAssertEqual(sent.count, 21)
    }

    func testAnotherChannelForgetsTheOutgoingOnes() async {
        let s = sender()
        s.send("On my way")
        await settle("waiting") { self.sleep.sleepers == 1 }
        s.changedChannel()
        XCTAssertEqual(s.outgoing, [])
        await settle("the wait is let go") { self.sleep.sleepers == 0 }
    }

    func testAReceiptAfterJoiningAgainUsesTheNewSenderID() {
        let s = sender(you: 3)
        s.heard(.joined(Joined(v: 1, you: 9, members: [], talking: nil, isPrivate: false)))
        s.send("Hi")
        s.heard(receipt("Hi", who: 3))
        XCTAssertEqual(s.outgoing.count, 1)
        s.heard(receipt("Hi", who: 9))
        XCTAssertEqual(s.outgoing, [])
    }
}
