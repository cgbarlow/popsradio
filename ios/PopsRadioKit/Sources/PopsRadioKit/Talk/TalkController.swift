import Foundation

/// The microphone, as the talk controller drives it: `MicrophoneCapture` in the app, a
/// fake in `swift test`, a tone in CI's simulator (which has no microphone).
public protocol AudioCapture: AnyObject {
    /// Open the microphone and deliver what it hears as 16 kHz mono 16-bit samples, in chunks
    /// of any size, on the controller's queue, until `stop()`.
    func start(_ samples: @escaping ([Int16]) -> Void)
    func stop()
}

/// Where a Turn goes: the Channel. `ChannelSession` is one.
public protocol TalkSink: AnyObject {
    /// This Radio's sender id, while on the Channel.
    var you: UInt16? { get }
    @discardableResult func send(_ message: RadioMessage) -> Bool
    @discardableResult func send(_ frame: Frame) -> Bool
}

extension ChannelSession: TalkSink {}

/// What the Floor puts on the screen over the Channel's own READY (docs/client-behaviour.md,
/// "States and sounds"). LISTENING belongs to playout (#301).
public enum TalkScreen: Equatable, Sendable {
    /// Button down, waiting for `granted`: pale grey "…".
    case waiting
    /// Red TALKING.
    case talking
    /// Denied: amber WAIT until the button comes up.
    case wait
    /// The button is down with no connection: amber NOT CONNECTED.
    case notConnected
}

/// Hold to talk (#300): the talk button and the service's Floor messages in; `floor`, `end`
/// and Frames out (docs/protocol.md, "Turn-Taking", "Pre-roll", "Codec 0", "Codec 1").
///
/// Turns go out as codec 1, Opus, unless `sendCodec` says codec 0 (#303): the spec says a Radio
/// SHOULD send codec 1. Each Turn gets a fresh encoder at its `floor`; the Pre-roll holds
/// encoded Frames and is thrown away with the encoder on `denied`. If no encoder can be made,
/// that Turn goes as codec 0.
///
/// The microphone opens when the button goes down (#294); what it hears before `granted` waits
/// in the Pre-roll, so its start-up time costs no words, and goes out from `seq` 0 once granted.
/// Frames go out as the microphone fills them, 50 a second, quiet or not (the silence rule).
///
/// `press()` and `release()` are the only talk controls, so Apple's Push to Talk framework can
/// drive them later (#310). Call everything, and deliver captured samples, on one queue.
public final class TalkController {
    /// 20 ms at 16 kHz, for either codec.
    public static let samplesPerFrame = FrameHeader.pcm16PayloadBytes / 2

    /// The codec Turns go out in, from the next `floor`: `.opus` (codec 1) or `.pcm16` (codec 0).
    public var sendCodec: Codec

    /// Under Apple's Push to Talk, which plays its own sound for the grant: skip our chirp, and
    /// keep the busy tone and the buzz (#294, for #310).
    public var soundsUnderPushToTalk = false

    /// What the microphone hears after the chirp starts goes out as silence for this long, so
    /// the chirp isn't sent in the Turn: its 60 ms, and the loudspeaker's latency after (the R1
    /// measured 240 ms, #90). To be measured on an iPhone.
    public static let chirpMuteSamples = RadioSound.rate * 340 / 1000
    /// The same for your turn's two chirps: the second ends 180 ms later than one would.
    public static let chirpTwiceMuteSamples = chirpMuteSamples + RadioSound.rate * 180 / 1000

    public private(set) var floor = Floor()

    /// Open mode (RFC 0012, #661): while the switch is at OPEN a 3 s hold of the talk button pauses
    /// and carries on (RFC 0014, #730), and speech takes open Turns. The Floor still hears the service's Floor messages.
    public private(set) var open = OpenMode()

    /// The Channel's Taking turns and its Line, and your turn from it (RFC 0013 and 0014, #698).
    public private(set) var line = TheLine()

    /// The PUSH / OPEN switch is at OPEN.
    public var switchedOpen: Bool { open.switchOn }

    /// Waiting in the Line, PUSH or open: the talk button reads IN LINE, with "Tap to leave".
    public var inLine: Bool { floor.state == .inLine || open.inLine }

    /// First in the Line: skip the roger of the Turn that ends, so your turn's chirps are heard
    /// clearly. Ask it as the `end` comes in, after `heard(_:)` has had it.
    public var skipsRoger: Bool { (floor.state == .inLine && floor.next) || open.next }

    /// Granted from the Line and not yet talking: the window is open.
    public var awaitingYourTurn: Bool { floor.state == .yourTurn || open.yourTurn }

    /// The seconds left in the your-turn window, for the figures beside TALKING, or nil.
    public var yourTurnSeconds: Int? {
        guard awaitingYourTurn else { return nil }
        let left = line.windowSeconds(at: now())
        return left > 0 ? left : nil
    }

    /// The Line's line on the screen now (docs/client-behaviour.md, "Taking turns"), naming Members
    /// by `name`: your turn's "Your turn: hold to talk" (PUSH) or "Your turn: go ahead" (OPEN);
    /// "Missed your turn" for 5 s; a waiter's "You're next" or "You're 2nd in line"; the Talker's
    /// "Bob is waiting"; or anyone else's "Next: Bob, Cat". Nil with nothing to say.
    public func lineShown(name: (UInt16) -> String?) -> String? {
        if floor.state == .yourTurn { return TheLine.yourTurnPush }
        if open.yourTurn { return TheLine.yourTurnOpen }
        if let missed = line.missedLine(at: now()) { return missed }
        if inLine { return line.placeLine }
        if screen == .talking { return line.waitingLine(name: name) }
        return line.nextLine(name: name)
    }

    /// "Taking turns is now Line up" (or "Break in") for 5 s after the setting changed, or nil.
    public var turnsNotice: String? { line.noticeLine(at: now()) }

    /// Something on the screen goes by itself, or open mode keeps time: call `tick()` every 100 ms.
    public var needsTick: Bool {
        open.switchOn || open.state != .closed || floor.state == .yourTurn || line.timed(at: now())
    }

    /// How far a 3 s hold of the talk button has filled, 0 to 1, or nil with none under way.
    public var holdFill: Double? { open.holdFill(at: nowMs) }

    /// The last press's microphone start-up: from button down to its first whole Frame.
    public private(set) var micStartup: TimeInterval?

    /// The Floor's screen, or nil for the Channel's own (READY, CONNECTING and the rest). An open
    /// Turn shows TALKING in red, as a pressed one does.
    public var screen: TalkScreen? {
        // Granted from the Line, open, and not yet talking: TALKING with "Your turn: go ahead".
        if open.state == .talking || open.yourTurn { return .talking }
        switch floor.state {
        case .requesting: return .waiting
        case .talking, .yourTurn: return .talking // your turn: TALKING, "Your turn: hold to talk"
        case .wait: return .wait
        case .noLink: return floor.held ? .notConnected : nil
        case .ready, .listening, .inLine: return nil // in the Line: LISTENING, with its place
        }
    }

    /// Called after each event.
    public var onChange: (() -> Void)?
    /// A line for the log: the microphone's start-up time, each Turn sent.
    public var onLog: ((String) -> Void)?
    /// This Radio's own Turn as sent, Pre-roll included, once it ends: at our `end`, or at the
    /// service's `end` for it, whichever comes first (#304, for its Transcript). Not after a
    /// drop or a denial.
    public var onTurn: ((OwnTurn) -> Void)?
    /// A Turn of ours began: a press sent `floor` (#305, for the Private rule, which counts
    /// from the press). Before `floor` goes out.
    public var onTurnStarted: (() -> Void)?
    /// A sound to play now (#302): the chirp on `granted`, the busy tone on `denied`, the low
    /// double buzz for a press with no connection. The roger beep is `Playback`'s, once the
    /// heard Turn has played out.
    public var onSound: ((RadioSound) -> Void)?
    /// What open mode asks the person be told or shown, one at a time: `.chimeOpen` ("Channel open
    /// to family. Everyone on this channel can hear you"), `.chimeClosed` ("Channel closed"),
    /// `.showPaused` ("Paused. Hold for 3 seconds to carry on"), `.noReceipt` (it stayed closed, and
    /// the switch is back at PUSH), `.noLink` (the buzz), and a tap's hints, shown with no sound:
    /// `.hintOpen` ("Just talk. Hold for 3 seconds to pause") and `.hintPaused` ("Paused. Hold for 3
    /// seconds to carry on"). The band itself is `open.showing`.
    public var onOpen: ((OpenMode.Actions) -> Void)?

    private let capture: AudioCapture
    private let sink: TalkSink
    private let now: () -> TimeInterval
    private let makeEncoder: () -> Codec1Encoding?

    private var preRoll = PreRoll()
    /// Samples towards the next Frame.
    private var pending: [Int16] = []
    /// Samples still to silence while the chirp plays.
    private var muteLeft = 0
    /// Counts microphone starts, so a late chunk from one that has stopped is known and ignored.
    private var generation = 0
    private var capturing = false
    private var pressedAt: TimeInterval?
    /// The current Turn's number; the first `floor` makes it 0.
    private var spurt: UInt16 = .max
    private var seq: UInt16 = 0
    private var sent = 0
    /// The current Turn's samples as sent, and the sender id they went with, for `onTurn`.
    /// For codec 1 these are the PCM fed to the encoder (#303).
    private var turnSamples: [Int16] = []
    private var turnWho: UInt16?
    /// The PCM of each Frame in the Pre-roll, oldest first, kept in step with it.
    private var preRollPCM: [ArraySlice<Int16>] = []
    /// The current Turn's codec, and its encoder if that's codec 1.
    private var turnCodec = Codec.pcm16
    private var encoder: Codec1Encoding?

    /// Open mode's ear: what the microphone hears while `open.hearing`, a Frame at a time.
    private var voice = VoiceActivity()
    /// The last Frames heard while hearing, for an open Turn's Pre-roll (`VoiceActivity.ringFrames`).
    private var ring: [ArraySlice<Int16>] = []
    /// How many of `ring` the last `.started` asked for.
    private var startedPreRoll = 0
    /// The microphone is running for open mode.
    private var openMic = false
    /// Frames heard go into the open Turn: to the Pre-roll while asking, out while talking.
    private var openCapturing = false
    /// Samples towards the next open Frame.
    private var openPending: [Int16] = []

    /// `now` is a monotonic clock in seconds, for the start-up time. `makeEncoder` makes each
    /// codec 1 Turn's encoder, or nil if it can't.
    public init(capture: AudioCapture, sink: TalkSink, now: @escaping () -> TimeInterval,
                sendCodec: Codec = .opus,
                makeEncoder: @escaping () -> Codec1Encoding? = { try? Codec1Encoder() }) {
        self.capture = capture
        self.sink = sink
        self.now = now
        self.sendCodec = sendCodec
        self.makeEncoder = makeEncoder
    }

    /// What this Radio sends, for the log: "codec 1 (Opus)" or "codec 0 (raw PCM)", as the R1 says it.
    public static func describe(_ codec: Codec) -> String {
        codec == .opus ? "codec 1 (Opus)" : "codec 0 (raw PCM)"
    }

    /// The talk button went down. While the switch is at OPEN, held 3 s it pauses or carries on;
    /// `tick()` keeps the time.
    public func press() {
        if open.switchOn { return handleOpen(.buttonDown) }
        handle(.down)
    }

    /// The talk button came up. While open, before 3 s, that was a tap: it shows a hint.
    public func release() {
        if open.holdingSince != nil { return handleOpen(.buttonUp) }
        handle(.up)
    }

    /// The PUSH / OPEN switch (docs/client-behaviour.md, "Open mode"). At OPEN it shows the band,
    /// sends `open` on, and hears only after the receipt; at PUSH it ends any open Turn and sends
    /// `open` off.
    public func switchTo(open on: Bool) {
        if on {
            if floor.held { handle(.up) } // a held press ends as the switch moves
            handleOpen(.switchOn)
        } else {
            handleOpen(.switchOff)
        }
    }

    /// The app left the screen: OPEN closes, as if switched to PUSH, and doesn't reopen by
    /// itself (RFC 0012's decision 5). Call it before leaving the Channel, so `open` off goes.
    public func leftScreen() {
        switchTo(open: false) // a hold under way goes with it, so no hint
        release()
    }

    /// The clock, for open mode and your turn's window: call it at least every 100 ms while
    /// `needsTick`. The window passing sends nothing: the service's `end` is the rule.
    public func tick() {
        if awaitingYourTurn && line.windowSeconds(at: now()) == 0 {
            if floor.state == .yourTurn { handle(.windowPassed) }
            if open.yourTurn { handleOpen(.windowPassed) }
        }
        if open.switchOn || open.state != .closed { handleOpen(.tick) }
    }

    /// The speaker has gone quiet: the announcement has been said, or a heard Turn's roger tail
    /// has played. Open mode hears again 300 ms later.
    public func played() { handleOpen(.played) }

    /// On the Channel, or off it.
    public func linkChanged(up: Bool) {
        if !up {
            forgetTurn()
            line.linkDown()
        }
        handle(up ? .linkUp : .linkDown)
        handleOpen(up ? .linkUp : .linkDown)
    }

    /// A message from the service (`ChannelSession.onMessage`).
    public func heard(_ message: ServiceMessage) {
        let changed = line.heard(message, at: now())
        if changed.contains(.mode) {
            floor.setLineUp(line.turns == .lineUp)
            open.setLineUp(line.turns == .lineUp)
        }
        if changed.contains(.notice) { onLog?("Taking turns: \(line.turns.words)") }
        switch message {
        case .joined(let j):
            onLog?("Sending \(Self.describe(sendCodec))")
            handle(.linkUp)
            handleOpen(.linkUp)
            if let who = j.talking, who != j.you {
                handle(.otherTalking)
                handleOpen(.otherTalking)
            }
            placeInLine()
        case .granted:
            // With `within`, a Turn from the Line: your turn.
            let yours = line.grantIsYourTurn
            handle(yours ? .yourTurn : .granted)
            handleOpen(yours ? .yourTurn : .granted)
        case .line, .turns:
            if changed.contains(.line) { placeInLine() }
            onChange?()
        case .denied:
            handle(.denied)
            handleOpen(.denied)
        case .talking(let who, _) where who != sink.you:
            handle(.otherTalking)
            handleOpen(.otherTalking)
        case .end(let who, _):
            let mine = who == sink.you
            handle(mine ? .endMine : .endOther)
            handleOpen(mine ? .endMine : .otherEnd)
            if mine { handOverTurn() }
        case .open(let who, true) where who == sink.you:
            handleOpen(.receipt)
        default: break
        }
    }

    /// This Radio's place in the Line, after a `line` or `joined`, to the button's machines.
    private func placeInLine() {
        handle(line.floorEvent)
        handleOpen(line.openEvent)
    }

    // MARK: - A Turn's own steps, pressed or open

    /// Sends `floor`: with `line:true` for a press or tap that may wait in the Line.
    private func beginTurn(line: Bool = false) {
        spurt = FrameHeader.spurt(after: spurt)
        seq = 0
        sent = 0
        preRoll.clear()
        preRollPCM = []
        forgetTurn()
        startEncoder()
        onTurnStarted?()
        sink.send(line ? .floorLine : .floor)
    }

    private func flushPreRoll() {
        while let payload = preRoll.pop() { send(payload, pcm: preRollPCM.removeFirst()) }
    }

    private func discardPreRoll() {
        preRoll.clear()
        preRollPCM = []
        encoder = nil
    }

    private func endTurn(open: Bool) {
        sink.send(.end)
        encoder = nil
        onLog?((open ? "Open Turn" : "Turn")
            + String(format: " sent: spurt %d, %d Frames (%.2f s), codec %d", spurt, sent, Double(sent) * 0.02, turnCodec.rawValue))
        handOverTurn()
    }

    // MARK: - Open mode

    /// Milliseconds by `now`, wrapping, as OpenMode counts them.
    private var nowMs: UInt32 { UInt32(truncatingIfNeeded: Int64((now() * 1000).rounded(.down))) }

    private func handleOpen(_ event: OpenMode.Event) {
        let before = open
        let acts = open.handle(event, at: nowMs)
        var backToPush = false
        if open.inLine && !before.inLine { onLog?("Line: tapped in, open") }
        if before.inLine && !open.inLine && acts.contains(.sendEnd) { onLog?("Line: leaving, open") }
        for action in acts.inOrder {
            switch action {
            case .sendOpenOn:
                sink.send(.open(on: true))
                onLog?("Open mode: sent open on")
            case .sendOpenOff:
                sink.send(.open(on: false))
                onLog?("Open mode: sent open off")
            case .sendFloor: beginTurn(line: acts.contains(.floorLine))
            case .floorLine: break // with `sendFloor`
            case .inLineTone: onSound?(.inLine)
            case .chirpTwice: onSound?(.chirpTwice) // half duplex: it hears nothing until `played()`
            case .busy: onSound?(.busy)
            case .missedTurn: missedTurn()
            case .startCapture:
                if encoder == nil { startEncoder() } // a Turn from the Line starts afresh
                openCapturing = true
                // The Frames from before the speech was sure, this one the last of them.
                for pcm in ring.suffix(startedPreRoll) { takeOpen(pcm) }
            case .stopCapture: openCapturing = false
            case .flushPreRoll: flushPreRoll()
            case .discardPreRoll: discardPreRoll()
            case .sendEnd: endTurn(open: true)
            case .resetVoiceActivity:
                voice = VoiceActivity()
                ring = []
            case .noReceipt:
                backToPush = true
                onLog?("Open mode: no receipt in 5 s; back to PUSH")
                onOpen?(action)
            case .showOpen, .showClosed:
                break // `open.showing` says it
            default:
                onOpen?(action)
            }
        }
        // No receipt: it stays closed, and the switch goes back to PUSH, so it doesn't open by itself.
        if backToPush { _ = open.handle(.switchOff, at: nowMs) }
        syncOpenMic()
        if open.state != before.state { onLog?("Open mode: \(open.state)") }
        if open != before || !acts.isEmpty { onChange?() }
    }

    /// The microphone runs while open and past the receipt, hearing or not, so the voice detection
    /// starts on a warm microphone; only what is heard while `open.hearing` counts.
    private func syncOpenMic() {
        let want = open.state != .closed && open.state != .paused && open.state != .waiting
        guard want != openMic else { return }
        openMic = want
        openCapturing = false
        openPending = []
        generation += 1
        if want {
            let mine = generation
            capture.start { [weak self] samples in
                guard let self, self.generation == mine else { return }
                self.heardOpen(samples)
            }
        } else {
            capture.stop()
        }
    }

    private func heardOpen(_ samples: [Int16]) {
        openPending.append(contentsOf: samples)
        while openPending.count >= Self.samplesPerFrame {
            let pcm = ArraySlice(Array(openPending[0..<Self.samplesPerFrame]))
            openPending.removeFirst(Self.samplesPerFrame)
            guard open.hearing else { continue }
            ring.append(pcm)
            if ring.count > VoiceActivity.ringFrames { ring.removeFirst() }
            if openCapturing { takeOpen(pcm) }
            switch voice.hear(pcm) {
            case .started(let preRoll):
                startedPreRoll = preRoll
                handleOpen(.speechStarted)
            case .ended: handleOpen(.speechEnded)
            case .none: break
            }
            if !openMic { return } // the microphone stopped for this Frame's events
        }
    }

    /// One Frame of an open Turn: into the Pre-roll while asking, out while talking.
    private func takeOpen(_ pcm: ArraySlice<Int16>) {
        let payload = (turnCodec == .opus ? encoder?.encode(pcm) : nil) ?? Self.littleEndian(pcm)
        switch open.state {
        case .talking: send(payload, pcm: pcm)
        case .asking:
            preRoll.push(payload)
            preRollPCM.append(pcm)
            if preRollPCM.count > preRoll.capacity { preRollPCM.removeFirst() }
        default: break
        }
    }

    /// Your turn passed with no start: "Missed your turn" for 5 s, with no sound.
    private func missedTurn() {
        line.missed(at: now())
        onLog?("Line: \(TheLine.missedWords)")
    }

    private func handle(_ event: Floor.Event) {
        if event == .down { pressedAt = now() }
        let before = floor.state
        let acts = floor.handle(event)
        if floor.state == .inLine && before != .inLine { onLog?("Line: pressed in") }
        if before == .inLine && event == .down { onLog?("Line: leaving") }
        for action in acts.inOrder {
            switch action {
            case .sendFloor: beginTurn(line: acts.contains(.floorLine))
            case .floorLine: break // with `sendFloor`
            case .missedTurn: missedTurn()
            case .startCapture:
                if encoder == nil { startEncoder() } // a Turn from the Line starts afresh
                startCapture()
            case .stopCapture: stopCapture()
            case .flushPreRoll: flushPreRoll()
            case .discardPreRoll: discardPreRoll()
            case .sendEnd: endTurn(open: false)
            default:
                guard let sound = RadioSound.forFloor(action, underPushToTalk: soundsUnderPushToTalk),
                      let onSound else { break }
                // A chirp that plays mustn't be heard in the Turn.
                if sound == .chirp { muteLeft = Self.chirpMuteSamples }
                if sound == .chirpTwice { muteLeft = Self.chirpTwiceMuteSamples }
                onSound(sound)
            }
        }
        onChange?()
    }

    /// A fresh encoder for the Turn, or codec 0 if there's none to be had.
    private func startEncoder() {
        encoder = sendCodec == .opus ? makeEncoder() : nil
        turnCodec = encoder == nil ? .pcm16 : .opus
        if sendCodec == .opus, encoder == nil { onLog?("No Opus encoder: this Turn goes as codec 0") }
    }

    private func startCapture() {
        generation += 1
        let mine = generation
        pending = []
        muteLeft = 0
        capturing = true
        capture.start { [weak self] samples in
            guard let self, self.generation == mine else { return }
            self.captured(samples)
        }
    }

    private func stopCapture() {
        generation += 1
        capturing = false
        pending = [] // part of a Frame is never sent
        capture.stop()
    }

    private func captured(_ samples: [Int16]) {
        if muteLeft > 0 {
            let n = min(muteLeft, samples.count)
            muteLeft -= n
            pending.append(contentsOf: repeatElement(0, count: n))
            pending.append(contentsOf: samples[n...])
        } else {
            pending.append(contentsOf: samples)
        }
        while pending.count >= Self.samplesPerFrame {
            let pcm = pending[0..<Self.samplesPerFrame]
            // A packet the encoder can't make goes as codec 0, so a Frame still goes every 20 ms
            // while the button is held (the silence rule) and `seq` has no hole.
            let payload = (turnCodec == .opus ? encoder?.encode(pcm) : nil) ?? Self.littleEndian(pcm)
            pending.removeFirst(Self.samplesPerFrame)
            if let at = pressedAt {
                pressedAt = nil
                micStartup = now() - at
                onLog?("Microphone: first Frame \(Int((micStartup! * 1000).rounded())) ms after the button went down")
            }
            switch floor.state {
            case .talking: send(payload, pcm: pcm)
            case .requesting:
                preRoll.push(payload)
                preRollPCM.append(pcm)
                if preRollPCM.count > preRoll.capacity { preRollPCM.removeFirst() }
            default: break
            }
        }
    }

    private func send(_ payload: Data, pcm: ArraySlice<Int16>) {
        guard let you = sink.you else { return }
        // Each Frame says its own codec. A codec 0 payload is always 640 bytes and a codec 1
        // packet at 24 kbit/s is always 60, so the Pre-roll needn't keep which it was.
        // TEMPORARY(hack day): codec 0, raw 16 kHz PCM, until every Radio sends codec 1.
        let codec: Codec = payload.count == FrameHeader.pcm16PayloadBytes ? .pcm16 : .opus
        sink.send(Frame(header: FrameHeader(codec: codec, sender: you, spurt: spurt, seq: seq), payload: payload))
        seq &+= 1
        sent += 1
        // The Turn's audio as captured, for its Transcript: the PCM the Frame was made from,
        // whichever codec it went in.
        turnWho = you
        if turnSamples.count < OwnTurn.maxSeconds * OwnTurn.sampleRate { turnSamples.append(contentsOf: pcm) }
    }

    /// The Turn is over: hand it to `onTurn`, if anything went out. The other end finds nothing.
    private func handOverTurn() {
        guard let who = turnWho, !turnSamples.isEmpty else { return }
        let turn = OwnTurn(who: who, spurt: spurt, samples: turnSamples)
        forgetTurn()
        onTurn?(turn)
    }

    private func forgetTurn() {
        turnSamples = []
        turnWho = nil
    }

    /// Codec 0's payload: signed 16-bit little-endian.
    static func littleEndian(_ samples: ArraySlice<Int16>) -> Data {
        var out = Data(capacity: samples.count * 2)
        for s in samples {
            let u = UInt16(bitPattern: s)
            out.append(UInt8(u & 0xff))
            out.append(UInt8(u >> 8))
        }
        return out
    }
}
