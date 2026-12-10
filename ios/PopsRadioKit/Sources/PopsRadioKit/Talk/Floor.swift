/// The Floor as this Radio sees it (docs/protocol.md, "Turn-Taking" and "The Line"): events in,
/// actions out, nothing else. A port of core/ptt.c, so the iPhone keeps the Floor exactly as the
/// ESP32 Radio does (#300), with tapping to wait in the Line on a Line up Channel and its turn from
/// it (RFC 0013 and 0014, #698; docs/client-behaviour.md, "Taking turns"). `TalkController`
/// carries the actions out.
public struct Floor: Equatable, Sendable {
    public enum State: Equatable, Sendable {
        /// Not on the Channel.
        case noLink
        case ready
        /// Button down (or just up), `floor` sent, waiting for `granted` or `denied`: "…".
        case requesting
        case talking
        /// Denied while held: WAIT until the button comes up.
        case wait
        /// Someone else's Turn.
        case listening
        /// Waiting in the Line: LISTENING with the place line, the button reading IN LINE. Reached
        /// only while `lineUp` is on. Nothing is captured.
        case inLine
        /// Granted from the Line with the button up: TALKING, "Your turn: hold to talk" with the
        /// window's seconds. Nothing is captured until a press.
        case yourTurn
    }

    public enum Event: Equatable, Sendable {
        case linkUp, linkDown
        /// The talk button went down, or came up.
        case down, up
        case granted, denied
        /// `talking` for another Member.
        case otherTalking
        /// `end` for this Radio's own Turn (the service ended it, or echoes ours).
        case endMine
        /// `end` for another Member's Turn.
        case endOther
        /// This Radio's own place in the Line, after each `line` and `joined`
        /// (`TheLine.floorEvent`): first, further back, or not in it.
        case nextInLine, inLine, notInLine
        /// `granted` with `within`: a Turn from the Line (`TheLine.grantIsYourTurn`).
        case yourTurn
        /// The your-turn window passed with no press, by this Radio's clock.
        case windowPassed
    }

    /// What to do. Carry them out in `inOrder`'s order: the bits are numbered so that ascending
    /// is right (stop capture before sending `end`, flush the Pre-roll before `end` or the chirp).
    public struct Actions: OptionSet, Hashable, Sendable {
        public let rawValue: UInt16
        public init(rawValue: UInt16) { self.rawValue = rawValue }

        public static let sendFloor = Actions(rawValue: 1 << 0)
        public static let startCapture = Actions(rawValue: 1 << 1)
        public static let stopCapture = Actions(rawValue: 1 << 2)
        public static let flushPreRoll = Actions(rawValue: 1 << 3)
        public static let discardPreRoll = Actions(rawValue: 1 << 4)
        public static let sendEnd = Actions(rawValue: 1 << 5)
        /// Sounds (not yet played, #300 has none): the squelch chirp on `granted`, the busy tone
        /// on `denied`, the low double buzz for a press with no connection, the roger beep.
        public static let chirp = Actions(rawValue: 1 << 6)
        public static let busy = Actions(rawValue: 1 << 7)
        public static let noLink = Actions(rawValue: 1 << 8)
        public static let roger = Actions(rawValue: 1 << 9)
        /// Only with `sendFloor`: it is `{"t":"floor","line":true}`.
        public static let floorLine = Actions(rawValue: 1 << 10)
        /// The in-line tone, one soft tick, in place of the busy tone.
        public static let inLineTone = Actions(rawValue: 1 << 11)
        /// Your turn: the squelch chirp twice, 120 ms apart, in place of `chirp`.
        public static let chirpTwice = Actions(rawValue: 1 << 12)
        /// "Missed your turn" for 5 s, with no sound.
        public static let missedTurn = Actions(rawValue: 1 << 13)

        /// Each action on its own, lowest bit first.
        public var inOrder: [Actions] {
            (0..<16).map { Actions(rawValue: 1 << $0) }.filter { contains($0) }
        }
    }

    public private(set) var state: State = .noLink
    /// The talk button is down.
    public private(set) var held = false
    public private(set) var otherTalking = false
    /// A press may join the Line: the Channel is Line up (`setLineUp`).
    public private(set) var lineUp = false
    /// In the Line, and a `line` has had this Radio's id in it.
    public private(set) var lined = false
    /// Lined, and first in the Line: the roger of the Turn that ends is skipped, since `granted` follows.
    public private(set) var next = false

    public init() {}

    /// Whether a press may join the Line: on while the Channel is Line up. It changes no state: a
    /// Radio waiting in the Line when the Channel becomes Break in is answered `denied`.
    public mutating func setLineUp(_ on: Bool) {
        lineUp = on
    }

    private var idle: State { otherTalking ? .listening : .ready }

    /// Out of the Line, by whatever way.
    private mutating func unline() {
        lined = false
        next = false
    }

    /// One event: the new state, and the actions to carry out.
    public mutating func handle(_ event: Event) -> Actions {
        let s = state
        switch event {
        case .linkUp:
            guard s == .noLink else { return [] }
            otherTalking = false
            state = .ready
            return []

        case .linkDown:
            guard s != .noLink else { return [] }
            var acts: Actions = []
            if (s == .requesting || s == .talking) && held { acts.insert(.stopCapture) }
            if s == .requesting { acts.insert(.discardPreRoll) }
            otherTalking = false
            unline()
            state = .noLink
            return acts

        case .down:
            guard !held else { return [] }
            held = true
            switch s {
            case .noLink: return .noLink
            case .ready, .listening, .wait:
                if lineUp && otherTalking {
                    // Someone holds the Floor: this press waits in the Line, so nothing is captured.
                    state = .inLine
                    unline()
                    return [.sendFloor, .floorLine]
                }
                state = .requesting
                return lineUp ? [.sendFloor, .startCapture, .floorLine] : [.sendFloor, .startCapture]
            case .inLine:
                // Another tap leaves the Line, quietly.
                unline()
                state = idle
                return .sendEnd
            case .yourTurn:
                // A press within the window: capture from now, and send it live.
                state = .talking
                return [.startCapture, .flushPreRoll]
            // Pressed again before the answer to the last press: the same Turn carries on.
            case .requesting: return .startCapture
            case .talking: return []
            }

        case .up:
            guard held else { return [] }
            held = false
            switch s {
            case .talking:
                state = .ready
                return [.stopCapture, .sendEnd]
            case .requesting: return .stopCapture // keep the Pre-roll; send it if granted
            case .wait:
                state = idle
                return []
            default: return [] // letting go in the Line stays in it: nothing is sent
            }

        case .yourTurn:
            guard s == .inLine else {
                // Not from the Line here: as any `granted`.
                return s == .requesting ? handle(.granted) : []
            }
            // Granted from the Line, with `within`: two chirps. Held already, it talks at once, the
            // Pre-roll afresh; otherwise it waits for a press within the window.
            unline()
            if held {
                state = .talking
                return [.startCapture, .flushPreRoll, .chirpTwice]
            }
            state = .yourTurn
            return .chirpTwice

        case .windowPassed:
            // The service's `end` follows; nothing is sent.
            guard s == .yourTurn else { return [] }
            state = idle
            return .missedTurn

        case .granted:
            if s == .inLine {
                unline()
                if held {
                    // Granted from the Line: the Pre-roll starts afresh, and the chirp says go.
                    state = .talking
                    return [.startCapture, .flushPreRoll, .chirp]
                }
                // A service with no `within` waits only 1.5 s: give the Turn up at once, so the
                // next is granted.
                state = idle
                return [.sendEnd, .missedTurn]
            }
            guard s == .requesting else { return [] }
            if held {
                state = .talking
                return [.flushPreRoll, .chirp]
            }
            state = .ready
            return [.flushPreRoll, .sendEnd]

        case .denied:
            if s == .inLine {
                // The Line is full, the service predates it, or the Channel became Break in. WAIT
                // while the button is down; let go already, back to LISTENING, as a short press denied.
                unline()
                state = held ? .wait : idle
                return .busy
            }
            guard s == .requesting else { return [] }
            if held {
                state = .wait
                return [.stopCapture, .discardPreRoll, .busy]
            }
            state = idle
            return [.discardPreRoll, .busy]

        case .nextInLine, .inLine:
            var acts: Actions = []
            if s == .requesting {
                // The Floor was taken before this press reached the service, which put it in the
                // Line. Let go already, it stays there, as a tap does; capture stopped at the release.
                state = .inLine
                acts = held ? [.stopCapture, .discardPreRoll] : .discardPreRoll
            } else if s != .inLine {
                return []
            }
            if !lined { acts.insert(.inLineTone) }
            lined = true
            next = event == .nextInLine
            return acts

        case .notInLine:
            // Before its own `floor` reached the service, a `line` without it means nothing. Once
            // in, out of the Line with no `granted` or `denied` is a wait with no end: WAIT while
            // the button is down, with no sound.
            guard s == .inLine, lined else { return [] }
            unline()
            state = held ? .wait : idle
            return []

        case .otherTalking:
            otherTalking = true
            if s == .ready { state = .listening }
            return []

        case .endOther:
            otherTalking = false
            if s == .listening {
                state = .ready
                return .roger
            }
            // First in the Line, `granted` follows: no roger, so the chirps are heard clearly.
            if s == .inLine { return next ? [] : .roger }
            return s == .wait ? .roger : []

        case .endMine:
            if s == .yourTurn {
                // The window passed at the service with no Frame: out of the Line.
                state = idle
                return .missedTurn
            }
            guard s == .talking else { return [] }
            state = .ready
            return .stopCapture // the service cut the Turn; no roger for your own Turn
        }
    }
}
