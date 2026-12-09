import Foundation

/// The Turn's countdown (RFC 0013; docs/protocol.md, "The Countdown"; docs/client-behaviour.md,
/// "The countdown"), by the same rules as core/turns.c, so every Radio counts alike.
///
/// It reads `limit` in `granted`, `talking` and `joined`: the Turn ends at the time the message
/// came plus `limit`, by this Radio's own clock. `end` clears it, and so does a dropped link. A
/// Turn without a `limit` (an older service) has no countdown. It shows only from 10 s left: the
/// seconds left rounded up, so 10,000 ms left shows 10, 10,001 shows nothing, 9,001 shows 10,
/// 9,000 shows 9, 1 shows 1, and 0 shows nothing. No sound, ever: a tone would be heard by the
/// Talker's own microphone and sent. The service's deadline is what ends the Turn, never this.
public struct Countdown: Equatable, Sendable {
    /// The countdown shows from this many seconds left.
    public static let from = 10

    /// What the screen shows for it.
    public enum Shown: Equatable, Sendable {
        /// The Talker's own Turn: "8" in large figures beside TALKING.
        case figures(Int)
        /// Another's Turn: LISTENING's line, "Pop · 8 s left".
        case line(String)
    }

    /// The Turn's Talker, while a Turn is on; nil for this Radio's own from `granted`.
    public private(set) var talker: UInt16?
    /// A Turn is on.
    public private(set) var turn = false
    /// The Turn is this Radio's own.
    public private(set) var mine = false
    /// When the Turn ends at its limit, in milliseconds on the caller's clock, or nil: no Turn, or
    /// it came without a `limit`.
    private var endsAt: Int64?
    /// This Radio's sender id, from `joined`.
    private var you: UInt16?

    public init() {}

    /// A message from the service, heard at `now` seconds on the Radio's own clock (as
    /// `ProcessInfo.systemUptime`).
    public mutating func heard(_ message: ServiceMessage, at now: TimeInterval) {
        switch message {
        case .joined(let j):
            self = Countdown()
            you = j.you
            if let talker = j.talking { start(talker: talker, mine: talker == j.you, limit: j.limit, at: now) }
        case .granted(let limit, _):
            start(talker: you, mine: true, limit: limit, at: now)
        case .talking(let who, let limit):
            start(talker: who, mine: false, limit: limit, at: now)
        case .end:
            end()
        default:
            break
        }
    }

    /// The link dropped: no Turn is known now.
    public mutating func linkDown() {
        end()
    }

    /// The seconds left to show at `now`, 10 down to 1, or nil: no Turn, no `limit`, more than
    /// 10 s left, or its time is up.
    public func seconds(at now: TimeInterval) -> Int? {
        guard turn, let endsAt else { return nil }
        let left = endsAt - Self.milliseconds(now)
        guard left > 0, left <= Int64(Self.from) * 1000 else { return nil }
        return Int((left + 999) / 1000)
    }

    /// The countdown is still to come or showing at `now`: the screen needs a tick.
    public func counting(at now: TimeInterval) -> Bool {
        guard turn, let endsAt else { return false }
        return endsAt > Self.milliseconds(now)
    }

    /// What the screen in `state` shows at `now`: the figures on TALKING for this Radio's own
    /// Turn, and LISTENING's line for another's, the Talker named as the list names it ("Pop ·
    /// OPEN" while open), else as LISTENING names them. Nil otherwise.
    public func shown(in state: RadioState, members: [Member], at now: TimeInterval) -> Shown? {
        guard let seconds = seconds(at: now) else { return nil }
        switch state {
        case .talking where mine:
            return .figures(seconds)
        case .listening(let name) where !mine:
            let listed = members.first { $0.id == talker }.map(OpenMembers.listed) ?? name
            return .line(Self.line(listed, seconds: seconds))
        default:
            return nil
        }
    }

    /// LISTENING's line: "Pop · 8 s left".
    public static func line(_ listed: String, seconds: Int) -> String {
        "\(listed) \u{00B7} \(seconds) s left"
    }

    private mutating func start(talker: UInt16?, mine: Bool, limit: Int?, at now: TimeInterval) {
        turn = true
        self.talker = talker
        self.mine = mine
        endsAt = limit.map { Self.milliseconds(now) + Int64($0) }
    }

    private mutating func end() {
        turn = false
        talker = nil
        mine = false
        endsAt = nil
    }

    /// Whole milliseconds, so 10,000 ms left is exactly 10 s, whatever the floating point.
    private static func milliseconds(_ seconds: TimeInterval) -> Int64 {
        Int64((seconds * 1000).rounded())
    }
}
