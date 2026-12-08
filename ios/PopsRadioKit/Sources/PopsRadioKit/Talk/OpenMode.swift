/// The state machine of an open Radio (RFC 0012; docs/protocol.md "Open Turns" and "Open Mode";
/// docs/client-behaviour.md "Open mode"): events in, actions out, like `Floor`. A port of
/// core/open.c, so the iPhone is open exactly as the ESP32 Radio is (#660). No clock of its own:
/// every event carries the time in milliseconds from any start, and the sums wrap safely.
///
/// While the switch is at OPEN the talk button comes here, not to `Floor`; the caller still
/// feeds `Floor` the Floor events, for its screen. The caller hears its microphone with
/// `VoiceActivity` only while `hearing` is true, and tells this machine what it heard.
public struct OpenMode: Equatable, Sendable {
    /// No receipt in this long: stay closed and say so.
    public static let receiptMs: UInt32 = 5000
    /// Send `end` this long after `granted`: an open Turn is 30 s at most.
    public static let turnEndMs: UInt32 = 29000
    /// After its own open Turn, no `floor` for this long.
    public static let retakeMs: UInt32 = 2000
    /// Nothing heard for this long after the speaker goes quiet.
    public static let afterPlayMs: UInt32 = 300
    /// No `.played` this long after a Turn ends or the receipt: carry on.
    public static let playedMaxMs: UInt32 = 8000
    /// 10 minutes with no Turn, anyone's: pause.
    public static let quietMs: UInt32 = 600_000

    public enum State: Equatable, Sendable {
        /// Not open: the switch is at PUSH, the link is down, or no receipt came.
        case closed
        /// Sent `open` on, showing OPEN, waiting for the receipt.
        case waiting
        /// Open and hearing: speech asks for the Floor.
        case listening
        /// Sent `floor`, capturing into the Pre-roll, waiting for the answer.
        case asking
        /// An open Turn: sending Frames.
        case talking
        /// Open but hearing nothing: playing, 300 ms after, or 2 s after its own Turn.
        case muted
        /// The talk button or 10 quiet minutes paused it: `open` off, shows PAUSED.
        case paused
    }

    public enum Event: Equatable, Sendable {
        /// The person switched to OPEN (or the on-screen switch).
        case switchOn
        /// Back to PUSH, or the app left the screen.
        case switchOff
        /// The service's `open` with this Radio's own `who` and `on` true.
        case receipt
        /// Joined the Channel, or left it.
        case linkUp, linkDown
        /// `VoiceActivity` said `.started`, or `.ended`.
        case speechStarted, speechEnded
        case granted, denied
        /// Another Member's Turn started: `talking`.
        case otherTalking
        /// `end` for another Member's Turn.
        case otherEnd
        /// `end` for this Radio's own Turn, any reason, `yield` included.
        case endMine
        /// The speaker went quiet: playout drained, roger tail and chimes done.
        case played
        /// The talk button pressed (down), while the switch is at OPEN.
        case button
        /// The clock: send it at least every 100 ms.
        case tick
    }

    /// What to do. Carry them out in `inOrder`'s order: the bits are numbered so that ascending
    /// is right (show OPEN before `open` on, stop capturing before `end`, `end` before `open` off).
    /// There is no squelch chirp and no busy tone: nobody pressed anything for an open Turn.
    public struct Actions: OptionSet, Hashable, Sendable {
        public let rawValue: UInt16
        public init(rawValue: UInt16) { self.rawValue = rawValue }

        /// The red OPEN band.
        public static let showOpen = Actions(rawValue: 1 << 0)
        /// `{"t":"open","on":true}`
        public static let sendOpenOn = Actions(rawValue: 1 << 1)
        public static let sendFloor = Actions(rawValue: 1 << 2)
        /// The `.started` Pre-roll Frames from the ring, then live, into the Pre-roll.
        public static let startCapture = Actions(rawValue: 1 << 3)
        public static let stopCapture = Actions(rawValue: 1 << 4)
        /// Send the Pre-roll, then every Frame live while capturing.
        public static let flushPreRoll = Actions(rawValue: 1 << 5)
        /// Quietly.
        public static let discardPreRoll = Actions(rawValue: 1 << 6)
        public static let sendEnd = Actions(rawValue: 1 << 7)
        /// `{"t":"open","on":false}`
        public static let sendOpenOff = Actions(rawValue: 1 << 8)
        /// The band gone, PAUSED, "Paused. Press to carry on".
        public static let showPaused = Actions(rawValue: 1 << 9)
        /// The band gone.
        public static let showClosed = Actions(rawValue: 1 << 10)
        /// Say it stayed closed: the service didn't answer.
        public static let noReceipt = Actions(rawValue: 1 << 11)
        /// "Channel open to family. Everyone on this channel can hear you", or the rising chime.
        public static let chimeOpen = Actions(rawValue: 1 << 12)
        /// "Channel closed", or the falling chime.
        public static let chimeClosed = Actions(rawValue: 1 << 13)
        /// A fresh `VoiceActivity()`: it starts hearing again.
        public static let resetVoiceActivity = Actions(rawValue: 1 << 14)
        /// The button went nowhere: the no-connection buzz.
        public static let noLink = Actions(rawValue: 1 << 15)

        /// Each action on its own, lowest bit first.
        public var inOrder: [Actions] {
            (0..<16).map { Actions(rawValue: 1 << $0) }.filter { contains($0) }
        }
    }

    public private(set) var state: State = .closed
    /// The switch is at OPEN.
    public private(set) var switchOn = false
    /// On the Channel.
    public private(set) var link = false
    /// Another Member's Turn is on.
    public private(set) var otherTalking = false
    private var awaitingPlayed = false // deaf until `.played`: an announcement, or another's Turn
    private var speechEnded = false    // asking: the speech ended before the answer; capture has stopped
    private var receiptBy: UInt32 = 0
    private var playedBy: UInt32 = 0
    private var deafUntil: UInt32 = 0  // hearing nothing before this
    private var endBy: UInt32 = 0
    private var lastTurn: UInt32 = 0   // the last Turn, anyone's, or going open: for the quiet pause

    public init() {}

    /// True while the microphone goes into `VoiceActivity`: listening, asking and talking.
    public var hearing: Bool { state == .listening || state == .asking || state == .talking }

    /// True while the Radio shows that it is open: waiting to talking, never paused.
    public var showing: Bool { state != .closed && state != .paused }

    /// One event at `nowMs`: the actions to carry out.
    public mutating func handle(_ event: Event, at nowMs: UInt32) -> Actions {
        let acts = apply(event, nowMs)
        return acts.union(settle(nowMs))
    }

    /// True once `now` has reached `t`, with the clock wrapping.
    private static func reached(_ now: UInt32, _ t: UInt32) -> Bool { Int32(bitPattern: now &- t) >= 0 }

    /// Shows OPEN, then sends `open` on, and waits for the receipt.
    private mutating func goOpen(_ now: UInt32) -> Actions {
        state = .waiting
        receiptBy = now &+ Self.receiptMs
        return [.showOpen, .sendOpenOn]
    }

    /// What stopping a Turn of its own takes, asking or talking. With `send`, talking also sends
    /// `end`; without, the link is gone or the service ended it.
    private func stopTurn(send: Bool) -> Actions {
        switch state {
        case .asking: return speechEnded ? [.discardPreRoll] : [.stopCapture, .discardPreRoll]
        case .talking: return send ? [.stopCapture, .sendEnd] : [.stopCapture]
        default: return []
        }
    }

    /// Its own open Turn is over, for any reason: no `floor` for 2 s.
    private mutating func afterOwnTurn(_ now: UInt32) {
        state = .muted
        deafUntil = now &+ Self.retakeMs
        lastTurn = now
    }

    /// The speaker has gone quiet: hear nothing for 300 ms more (keeping a later 2 s).
    private mutating func played(_ now: UInt32) {
        awaitingPlayed = false
        let t = now &+ Self.afterPlayMs
        if Self.reached(now, deafUntil) || Self.reached(t, deafUntil) { deafUntil = t }
    }

    /// Waits for the speaker to go quiet, or for `playedMaxMs`.
    private mutating func awaitPlayed(_ now: UInt32) {
        awaitingPlayed = true
        playedBy = now &+ Self.playedMaxMs
    }

    private mutating func pause() -> Actions {
        let acts = stopTurn(send: true).union([.sendOpenOff, .showPaused])
        state = .paused
        return acts
    }

    /// The clock, after every event: the receipt, the 30 s, the end of muting, the quiet pause.
    private mutating func settle(_ now: UInt32) -> Actions {
        switch state {
        case .waiting:
            guard Self.reached(now, receiptBy) else { return [] }
            state = .closed
            return [.sendOpenOff, .showClosed, .noReceipt]
        case .talking:
            guard Self.reached(now, endBy) else { return [] }
            afterOwnTurn(now)
            return [.stopCapture, .sendEnd]
        case .muted:
            if otherTalking { return [] }
            if awaitingPlayed && Self.reached(now, playedBy) { played(now) }
            if !Self.reached(now, lastTurn &+ Self.quietMs) {
                if awaitingPlayed || !Self.reached(now, deafUntil) { return [] }
                state = .listening
                return [.resetVoiceActivity]
            }
            return pause()
        case .listening:
            return Self.reached(now, lastTurn &+ Self.quietMs) ? pause() : []
        default:
            return []
        }
    }

    private mutating func apply(_ event: Event, _ now: UInt32) -> Actions {
        let s = state
        switch event {
        case .switchOn:
            if switchOn { return [] }
            switchOn = true
            return link ? goOpen(now) : []

        case .switchOff:
            if !switchOn { return [] }
            switchOn = false
            let acts = stopTurn(send: true)
            state = .closed
            switch s {
            case .closed: return []
            case .paused: return [.showClosed] // `open` off went with the pause
            case .waiting: return [.sendOpenOff, .showClosed]
            default: return acts.union([.sendOpenOff, .showClosed, .chimeClosed])
            }

        case .receipt:
            guard s == .waiting else { return [] }
            state = .muted
            lastTurn = now
            deafUntil = now // open from now: nothing older counts
            awaitPlayed(now) // the announcement
            return [.chimeOpen]

        case .linkUp:
            if link { return [] }
            link = true
            otherTalking = false
            return switchOn && s == .closed ? goOpen(now) : []

        case .linkDown:
            if !link { return [] }
            link = false
            otherTalking = false
            if s == .closed || s == .paused { return [] }
            let acts = stopTurn(send: false)
            state = .closed
            return acts.union(.showClosed)

        case .speechStarted:
            guard s == .listening else { return [] }
            state = .asking
            speechEnded = false
            return [.sendFloor, .startCapture]

        case .speechEnded:
            if s == .asking && !speechEnded {
                speechEnded = true // keep the Pre-roll; send it and `end` if granted
                return [.stopCapture]
            }
            guard s == .talking else { return [] }
            afterOwnTurn(now)
            return [.stopCapture, .sendEnd]

        case .granted:
            guard s == .asking else { return [] }
            if speechEnded {
                afterOwnTurn(now)
                return [.flushPreRoll, .sendEnd]
            }
            state = .talking
            endBy = now &+ Self.turnEndMs
            lastTurn = now
            return [.flushPreRoll]

        case .denied:
            guard s == .asking else { return [] }
            let acts = stopTurn(send: false)
            state = otherTalking ? .muted : .listening
            return acts

        case .otherTalking:
            guard link else { return [] }
            otherTalking = true
            lastTurn = now
            if s == .listening { state = .muted }
            return []

        case .otherEnd:
            guard otherTalking else { return [] }
            otherTalking = false
            lastTurn = now
            awaitPlayed(now) // the rest of the playout and the roger tail
            return []

        case .endMine:
            guard s == .talking else { return [] }
            afterOwnTurn(now)
            return [.stopCapture]

        case .played:
            if awaitingPlayed && !otherTalking { played(now) }
            return []

        case .button:
            guard switchOn else { return [] }
            guard link else { return [.noLink] }
            if s == .closed || s == .paused { return goOpen(now) }
            return pause()

        case .tick:
            return []
        }
    }
}
