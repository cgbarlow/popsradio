import Foundation

/// The Channel's Taking turns, the Line and your turn from it (RFC 0013 and 0014; docs/protocol.md
/// "The Line" and "Taking Turns"; docs/client-behaviour.md "Taking turns"), by the same rules as
/// core/turns.c, so every Radio waits alike (#698). It reads `joined`, `granted`, `end`, `turns`
/// and `line`, and makes the screen's lines:
///
/// - a waiter's "You're next" or "You're 2nd in line";
/// - LISTENING's "Next: Bob, Cat", and the Talker's "Bob is waiting";
/// - your turn's "Your turn: hold to talk" (PUSH) or "Your turn: go ahead" (OPEN), with the seconds
///   left in its window from `granted`'s `within`, and "Missed your turn" for 5 s, with no sound;
/// - for 5 s after a `turns`: "Taking turns is now Line up" (or "Break in"), with no sound.
///
/// What the talk button does in the Line is `Floor`'s and `OpenMode`'s: `floorEvent` says which
/// event to send them after a `line` or `joined`, `grantIsYourTurn` which after a `granted`, and
/// `turns` whether to turn their `setLineUp` on. Times are seconds on the Radio's own clock.
public struct TheLine: Equatable, Sendable {
    /// How long "Taking turns is now Line up", and "Missed your turn", stay up.
    public static let noticeSeconds: TimeInterval = 5
    /// Your turn's words on a PUSH Radio, and on an open one.
    public static let yourTurnPush = "Your turn: hold to talk"
    public static let yourTurnOpen = "Your turn: go ahead"
    public static let missedWords = "Missed your turn"

    /// The Channel's Taking turns, from `joined` and `turns`.
    public private(set) var turns: TakingTurns = .breakIn
    /// The sender ids in the Line, first first.
    public private(set) var order: [UInt16] = []
    /// This Radio's sender id, from `joined`.
    public private(set) var you: UInt16?
    /// When this Radio's own Turn from the Line stops waiting for its first Frame, in ms, or nil.
    private var windowEnds: Int64?
    /// When "Taking turns is now …" went up, and "Missed your turn", in ms.
    private var noticeAt: Int64?
    private var missedAt: Int64?

    public init() {}

    /// What `heard` changed.
    public struct Changed: OptionSet, Equatable, Sendable {
        public let rawValue: UInt8
        public init(rawValue: UInt8) { self.rawValue = rawValue }
        /// The Taking turns changed: set `Floor.setLineUp` and `OpenMode.setLineUp` again.
        public static let mode = Changed(rawValue: 1 << 0)
        /// The Line changed: send them `floorEvent`.
        public static let line = Changed(rawValue: 1 << 1)
        /// A `turns` changed the setting: the 5 s line went up, with no sound.
        public static let notice = Changed(rawValue: 1 << 2)
    }

    /// A message from the service, heard at `now`.
    @discardableResult
    public mutating func heard(_ message: ServiceMessage, at now: TimeInterval) -> Changed {
        let ms = Self.milliseconds(now)
        switch message {
        case .joined(let j):
            guard let you = j.you else { return [] }
            self = TheLine()
            self.you = you
            turns = j.turns
            order = j.line
            return [.mode, .line]
        case .granted(_, let within):
            windowEnds = within.map { ms + Int64($0) }
            return []
        case .talking, .end:
            windowEnds = nil
            return []
        case .turns(let mode):
            guard mode != turns else { return [] }
            turns = mode
            noticeAt = ms
            var changed: Changed = [.mode, .notice]
            if mode == .breakIn && !order.isEmpty {
                order = []
                changed.insert(.line)
            }
            return changed
        case .line(let ids):
            order = ids
            return .line
        default:
            return []
        }
    }

    /// The link went down: no Turn, no Line. The setting stays until the next `joined`.
    public mutating func linkDown() {
        windowEnds = nil
        order = []
    }

    // MARK: The Line

    /// This Radio's place in the Line: 1 is next, nil is not in it.
    public var place: Int? {
        guard let you, let i = order.firstIndex(of: you) else { return nil }
        return i + 1
    }

    /// The event to send `Floor` after a `line` or `joined`.
    public var floorEvent: Floor.Event {
        place == 1 ? .nextInLine : place != nil ? .inLine : .notInLine
    }

    /// The same for `OpenMode`.
    public var openEvent: OpenMode.Event {
        place == 1 ? .nextInLine : place != nil ? .inLine : .notInLine
    }

    /// A waiter's line: "You're next", or "You're 2nd in line" (3rd, 4th …). Nil when not in the Line.
    public var placeLine: String? {
        guard let place else { return nil }
        if place == 1 { return "You're next" }
        let suffix = place % 100 / 10 == 1 ? "th" : place % 10 == 1 ? "st" : place % 10 == 2 ? "nd" : place % 10 == 3 ? "rd" : "th"
        return "You're \(place)\(suffix) in line"
    }

    /// The others in the Line with a name this Radio knows, in order. This Radio is left out, since
    /// it shows its own place.
    private func others(_ name: (UInt16) -> String?) -> [String] {
        order.filter { $0 != you }.compactMap(name)
    }

    /// LISTENING's line: "Next: Bob, Cat". Nil when nobody else with a name waits.
    public func nextLine(name: (UInt16) -> String?) -> String? {
        let names = others(name)
        return names.isEmpty ? nil : "Next: " + names.joined(separator: ", ")
    }

    /// The Talker's line: "Bob is waiting", "Bob and Cat are waiting", or "Bob and 2 more are
    /// waiting", in the Line's order. Nil when nobody else with a name waits.
    public func waitingLine(name: (UInt16) -> String?) -> String? {
        let names = others(name)
        switch names.count {
        case 0: return nil
        case 1: return "\(names[0]) is waiting"
        case 2: return "\(names[0]) and \(names[1]) are waiting"
        default: return "\(names[0]) and \(names.count - 1) more are waiting"
        }
    }

    // MARK: Your turn

    /// The last `granted` came with `within`: a Turn from the Line.
    public var grantIsYourTurn: Bool { windowEnds != nil }

    /// The seconds left at `now` in this Radio's your-turn window, rounded up, from `within`'s down
    /// to 1; 0 when there is none or it has passed. The Radio sends nothing when it passes: the
    /// service's `end` is the rule.
    public func windowSeconds(at now: TimeInterval) -> Int {
        guard let windowEnds else { return 0 }
        let left = windowEnds - Self.milliseconds(now)
        return left > 0 ? Int((left + 999) / 1000) : 0
    }

    /// "Missed your turn" goes up for 5 s.
    public mutating func missed(at now: TimeInterval) {
        missedAt = Self.milliseconds(now)
    }

    /// "Missed your turn" while it's up at `now`, or nil.
    public func missedLine(at now: TimeInterval) -> String? {
        Self.up(missedAt, now) ? Self.missedWords : nil
    }

    /// "Taking turns is now Line up" (or "Break in") for 5 s after a `turns` changed it, or nil.
    public func noticeLine(at now: TimeInterval) -> String? {
        Self.up(noticeAt, now) ? turns.changedLine : nil
    }

    /// A line that goes by itself is up at `now`: the screen needs a tick.
    public func timed(at now: TimeInterval) -> Bool {
        Self.up(noticeAt, now) || Self.up(missedAt, now) || windowSeconds(at: now) > 0
    }

    private static func up(_ at: Int64?, _ now: TimeInterval) -> Bool {
        guard let at else { return false }
        let since = milliseconds(now) - at
        return since >= 0 && since < Int64(noticeSeconds * 1000)
    }

    /// Whole milliseconds, as `Countdown` counts them.
    private static func milliseconds(_ seconds: TimeInterval) -> Int64 {
        Int64((seconds * 1000).rounded())
    }
}
