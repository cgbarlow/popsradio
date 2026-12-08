import Foundation

/// A Member's Notes on their way (#610; docs/protocol.md "Notes"; docs/client-behaviour.md
/// "Notes"):
///
/// - **Made one line** as the service makes it (`oneLine`): each run of white space, line breaks
///   included, one space, and both ends trimmed. At most **500** characters, counted as code
///   points; the field counts down from 50 left (`left`).
/// - **Shown at once,** greyed, "Sending…", in `outgoing`, newest first, until its receipt: this
///   Radio's own `note` back, with its sender id and the same one-line words. With none in
///   **5 s** it reads "Not sent", and `resend` sends it again.
/// - **Never more than 20 a minute** on one connection: the service drops any more, so the 21st
///   is "Not sent" at once. A new `joined` is a new connection.
///
/// Feed it every message from the service (`ChannelSession.onMessage`), on the main actor. The
/// Note itself joins the Transcripts from its receipt, through `TranscriptsController`.
@MainActor
public final class NoteSender {
    /// The most characters in a Note, as Unicode code points.
    public static let most = 500
    /// The field shows how many are left from this many.
    public static let countdownFrom = 50
    /// With no receipt in this many seconds, a Note is not sent.
    public static let receiptSeconds: Double = 5
    /// The most Notes the service takes in a minute on one connection.
    public static let aMinute = 20

    /// A Note sent and waiting for its receipt, or not sent.
    public struct Outgoing: Hashable, Identifiable, Sendable {
        public enum State: Hashable, Sendable {
            case sending, notSent

            /// What the screen says under the Note.
            public var words: String {
                switch self {
                case .sending: return "Sending\u{2026}"
                case .notSent: return "Not sent"
                }
            }
        }

        public let id: Int
        /// One line, as sent.
        public let text: String
        public var state: State
    }

    /// Newest first.
    public private(set) var outgoing: [Outgoing] = []
    /// Called after `outgoing` changes.
    public var onChange: (() -> Void)?
    /// A line for the log: each Note sending, sent and not sent.
    public var onLog: ((String) -> Void)?

    private let sink: (RadioMessage) -> Bool
    private let now: () -> Date
    private let sleep: @Sendable (Double) async throws -> Void
    /// This Radio's sender id on the Channel, from `joined`.
    private var you: UInt16?
    private var nextID = 0
    /// When each Note went on this connection, for the 20 a minute.
    private var sentAt: [Date] = []
    /// Each waiting Note's 5 s, by its id.
    private var waits: [Int: Task<Void, Never>] = [:]

    /// - Parameters:
    ///   - send: sends a message on the Channel's connection; false if it's off the Channel
    ///     (`ChannelSession.send`).
    ///   - now: our clock, for the 20 a minute.
    ///   - sleep: waits that many seconds, throwing if the task is cancelled.
    public init(send: @escaping (RadioMessage) -> Bool,
                now: @escaping () -> Date = Date.init,
                sleep: @escaping @Sendable (Double) async throws -> Void = { try await Task.sleep(nanoseconds: UInt64($0 * 1e9)) }) {
        self.sink = send
        self.now = now
        self.sleep = sleep
    }

    // MARK: - The words

    /// The words made one line as the service makes them: each run of white space (JavaScript's
    /// `\s`), line breaks included, one space, and both ends trimmed.
    public static func oneLine(_ text: String) -> String {
        var out = String.UnicodeScalarView()
        var space = false
        for s in text.unicodeScalars {
            if isSpace(s) {
                space = true
            } else {
                if space && !out.isEmpty { out.append(" ") }
                space = false
                out.append(s)
            }
        }
        return String(out)
    }

    /// The Note's length once made one line, in code points, as the service counts it.
    public static func length(_ text: String) -> Int {
        oneLine(text).unicodeScalars.count
    }

    /// How many characters are left, once 50 or fewer are, else nil. Below 0 when over.
    public static func left(_ draft: String) -> Int? {
        let left = most - length(draft)
        return left <= countdownFrom ? left : nil
    }

    /// Whether these words can be sent: something, and at most 500 once made one line.
    public static func canSend(_ draft: String) -> Bool {
        let n = length(draft)
        return n > 0 && n <= most
    }

    // MARK: - Sending

    /// Sends the words as a Note and shows them at once, "Sending…". False, sending nothing, if
    /// they're empty or over 500 once made one line. Off the Channel, or past 20 in a minute, it
    /// shows "Not sent" at once.
    @discardableResult
    public func send(_ draft: String) -> Bool {
        let text = Self.oneLine(draft)
        guard Self.canSend(text) else { return false }
        nextID += 1
        outgoing.insert(Outgoing(id: nextID, text: text, state: .sending), at: 0)
        go(nextID)
        return true
    }

    /// A tap on a Note that wasn't sent: send it again.
    public func resend(_ id: Int) {
        guard let i = outgoing.firstIndex(where: { $0.id == id }), outgoing[i].state == .notSent else { return }
        outgoing[i].state = .sending
        go(id)
    }

    /// A message from the service: `joined` says who this Radio is, and its own `note` back is
    /// a Note's receipt.
    public func heard(_ message: ServiceMessage) {
        switch message {
        case .joined(let j):
            you = j.you
            sentAt = [] // a new connection
        case .note(let n):
            guard let you, n.who == you,
                  let i = outgoing.lastIndex(where: { $0.text == n.text }) else { return }
            let o = outgoing.remove(at: i)
            waits.removeValue(forKey: o.id)?.cancel()
            onLog?("Note sent: \(o.text)")
            onChange?()
        default:
            return
        }
    }

    /// The Radio is going to another Channel: its Notes on their way don't belong on it.
    public func changedChannel() {
        for w in waits.values { w.cancel() }
        waits = [:]
        guard !outgoing.isEmpty else { return }
        outgoing = []
        onChange?()
    }

    // MARK: - Inside

    /// Sends the Note with this id, which is `sending`, and waits 5 s for its receipt.
    private func go(_ id: Int) {
        guard let i = outgoing.firstIndex(where: { $0.id == id }) else { return }
        let text = outgoing[i].text
        let t = now()
        sentAt = sentAt.filter { t.timeIntervalSince($0) < 60 }
        if sentAt.count >= Self.aMinute {
            notSent(at: i, why: "\(Self.aMinute) in the last minute")
        } else if !sink(.note(text: text)) {
            notSent(at: i, why: "off the Channel")
        } else {
            sentAt.append(t)
            onLog?("Note sending: \(text)")
            waits[id]?.cancel()
            waits[id] = Task { [weak self, sleep] in
                do { try await sleep(Self.receiptSeconds) } catch { return }
                guard let self, let i = self.outgoing.firstIndex(where: { $0.id == id }),
                      self.outgoing[i].state == .sending else { return }
                self.waits[id] = nil
                self.notSent(at: i, why: "no receipt in \(Int(Self.receiptSeconds)) s")
            }
        }
        onChange?()
    }

    private func notSent(at i: Int, why: String) {
        outgoing[i].state = .notSent
        onLog?("Note not sent: \(outgoing[i].text) (\(why))")
        onChange?()
    }

    /// JavaScript's `\s`, which the service's `replace(/\s+/g, " ").trim()` uses.
    private static func isSpace(_ s: Unicode.Scalar) -> Bool {
        switch s.value {
        case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF:
            return true
        default:
            return false
        }
    }
}
