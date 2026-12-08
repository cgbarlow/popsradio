import Foundation

/// Voice activity for an open Radio (docs/client-behaviour.md, "Open mode"; RFC 0012): one
/// 20 ms Frame of 16 kHz PCM in, a decision out. A port of core/vad.c, in the same whole-number
/// arithmetic, so the iPhone hears the same Turns in core/vectors/vad/ as every other Radio (#660).
///
/// A Frame's level is its mean square, rounded down. The noise floor is the lowest level of the
/// last 3 s of Frames, this one included, but never below `floorMin`. A Frame is loud when
/// `level * 1000 > floor * aboveFloorX1000` (12 dB). Speech starts after 3 loud Frames in a row;
/// it is a Turn once 10 Frames of it have been loud (`.started`); speech that goes quiet for
/// 40 Frames before then is dropped. A Turn ends on the 40th quiet Frame after its last loud one
/// (`.ended`).
public struct VoiceActivity: Equatable, Sendable {
    public static let frameMs = 20
    public static let samplesPerFrame = 320
    /// The Pre-roll ring: what a Turn may send from before it started (300 ms).
    public static let ringFrames = 15
    /// Speech starts after this many loud Frames in a row (60 ms).
    public static let onsetFrames = 3
    /// A Turn ends this many Frames after the last speech (800 ms).
    public static let endFrames = 40
    /// Less speech than this is not a Turn (200 ms).
    public static let shortestFrames = 10
    /// The last 3 s, which the noise floor follows.
    public static let floorFrames = 150
    /// 10^(12/10) * 1000, rounded: 12 dB as a ratio of mean squares, in thousandths.
    public static let aboveFloorX1000: UInt64 = 15849
    /// The lowest the floor goes: about -62 dBFS.
    public static let floorMin: UInt32 = 256

    public enum State: Equatable, Sendable { case quiet, onset, turn }

    public enum Heard: Equatable, Sendable {
        case none
        /// A Turn starts with this Frame. Send `preRoll` Frames first from the Pre-roll ring,
        /// this one the last of them: up to `ringFrames`, never a Frame an earlier Turn sent.
        /// From then on every Frame goes in the Turn, up to and including the one that says `.ended`.
        case started(preRoll: Int)
        case ended
    }

    private var levels = [UInt32](repeating: 0, count: VoiceActivity.floorFrames)
    private var next = 0, count = 0
    public private(set) var state: State = .quiet
    private var run = 0     // loud Frames in a row, while quiet
    private var speech = 0  // loud Frames since speech started, before it is a Turn
    private var quiet = 0   // Frames since the last loud one, once speech has started
    private var unsent = 0  // Frames since the last Turn ended (or since the start), up to the ring's
    /// This Frame's level and floor, for a person tuning it.
    public private(set) var level: UInt32 = 0
    public private(set) var floor: UInt32 = 0

    /// Starts with no floor heard and no speech.
    public init() {}

    /// One Frame's level: the mean square of its samples, rounded down.
    public static func meanSquare<C: Collection>(_ samples: C) -> UInt32 where C.Element == Int16 {
        var sum: UInt64 = 0
        for s in samples { sum += UInt64(Int64(s) * Int64(s)) }
        return UInt32(sum / UInt64(samplesPerFrame))
    }

    /// The samples of a codec 0 payload: 16-bit little-endian PCM.
    public static func pcm16Samples(_ data: Data) -> [Int16] {
        let b = [UInt8](data)
        return stride(from: 0, to: b.count - 1, by: 2).map { Int16(bitPattern: UInt16(b[$0]) | UInt16(b[$0 + 1]) << 8) }
    }

    /// Hears one Frame of 640 bytes of 16-bit little-endian PCM.
    public mutating func hear(pcm16 data: Data) -> Heard {
        hear(Self.pcm16Samples(data))
    }

    /// Hears one Frame of `samplesPerFrame` samples.
    public mutating func hear<C: Collection>(_ samples: C) -> Heard where C.Element == Int16 {
        precondition(samples.count == Self.samplesPerFrame, "a Frame is 320 samples")
        level = Self.meanSquare(samples)
        floor = floorWith(level)
        let loud = UInt64(level) * 1000 > UInt64(floor) * Self.aboveFloorX1000
        if unsent < Self.ringFrames { unsent += 1 }

        switch state {
        case .quiet:
            run = loud ? run + 1 : 0
            if run < Self.onsetFrames { return .none }
            state = .onset
            speech = run
            quiet = 0

        case .onset:
            if loud {
                speech += 1
                quiet = 0
            } else {
                quiet += 1
                if quiet == Self.endFrames {
                    state = .quiet // too short to be a Turn: nothing was sent
                    run = 0
                    return .none
                }
            }

        case .turn:
            if loud {
                quiet = 0
            } else {
                quiet += 1
                if quiet == Self.endFrames {
                    state = .quiet
                    run = 0
                    unsent = 0 // every Frame so far went in this Turn
                    return .ended
                }
            }
            return .none
        }

        if speech < Self.shortestFrames { return .none }
        state = .turn
        quiet = 0
        return .started(preRoll: unsent)
    }

    /// Keeps `level` as the newest of the last 3 s and returns the quietest of them, at least `floorMin`.
    private mutating func floorWith(_ level: UInt32) -> UInt32 {
        levels[next] = level
        next = (next + 1) % Self.floorFrames
        if count < Self.floorFrames { count += 1 }
        var least = level
        for i in 0..<count where levels[i] < least { least = levels[i] }
        return max(least, Self.floorMin)
    }
}
