import Foundation

/// The Radio sounds (#302; docs/client-behaviour.md, "States and sounds"), and the notice tone
/// (docs/client-behaviour.md, "Notifications" and "Notes"), made in code
/// as 16 kHz mono 16-bit samples. A port of core/sounds.c, so the iPhone sounds like the ESP32
/// Radio: the same notes, lengths, 5 ms fades and 0.3 gain, worked in single precision as the C
/// does. Its tests check the values against core/sounds.h and a few samples against
/// `make -C core wavs`.
///
/// | Sound | When | Played by |
/// |---|---|---|
/// | chirp | `granted`; none if the button came up first, none under Push to Talk (#294) | `TalkController.onSound` |
/// | busy | `denied` | `TalkController.onSound` |
/// | noLink | button down with no connection | `TalkController.onSound` |
/// | kerchunk | before the first Frame of a heard Turn | `Playback`, in line with the speech |
/// | roger | after a heard Turn has played out; never for the Talker's own | `Playback`, in line with the speech |
/// | notice | another Member's Note, while READY (#609) | the app, from `TranscriptsController.onNote` |
/// | inLine | joining the Line, in place of the busy tone (#698) | `TalkController.onSound` |
/// | chirpTwice | your turn from the Line: `granted` with `within` (#698) | `TalkController.onSound` |
///
/// The Line's two are not core/sounds.c's yet: they are talk.html's, as Android has them (#725,
/// #727). The in-line tone is one soft tick, 20 ms at 1400 Hz at a third of the chirp's level; your
/// turn is the squelch chirp twice, 120 ms apart.
public enum RadioSound: CaseIterable, Hashable, Sendable {
    case chirp, kerchunk, busy, noLink, roger, notice, inLine, chirpTwice

    public static let rate = 16_000
    /// The peak of every sound, as a part of full scale (PR_SOUND_GAIN).
    public static let gain: Float = 0.3
    /// The fade in and out on every tone, so nothing clicks.
    public static let fadeMs = 5
    /// The noise's band-pass Q.
    public static let noiseQ: Float = 1.5
    /// The notice tone's level, on top of `gain`: a chime, not a signal (PR_NOTICE_LEVEL).
    public static let noticeLevel: Float = 0.5
    /// The in-line tone's level, on top of `gain`: soft, as talk.html's tick is a third of its chirp.
    public static let inLineLevel: Float = 1.0 / 3
    /// Between your turn's two chirps.
    public static let chirpTwiceGapMs = 120

    /// The name for the log, as core/tools/wavs.c names its files.
    public var name: String {
        switch self {
        case .chirp: return "chirp"
        case .kerchunk: return "kerchunk"
        case .busy: return "busy"
        case .noLink: return "no-link"
        case .roger: return "roger"
        case .notice: return "notice"
        case .inLine: return "in-line"
        case .chirpTwice: return "chirp-twice"
        }
    }

    /// Whether the notice tone plays for another Member's Note in this screen state: only when
    /// READY, never while hearing a Turn, talking or waiting for `granted` (docs/client-behaviour.md,
    /// "Notes"). Otherwise the Note only shows.
    public static func noticePlays(in state: RadioState) -> Bool {
        state == .ready
    }

    /// The sound a Floor action plays, or nil. The Floor's own `roger` (at `end`) plays nothing
    /// here: the roger beep waits until the heard Turn has played out, which `Playback` knows.
    /// `underPushToTalk` skips the chirp, which Apple's Push to Talk plays its own of (#294, #310).
    public static func forFloor(_ action: Floor.Actions, underPushToTalk: Bool) -> RadioSound? {
        switch action {
        case .chirp: return underPushToTalk ? nil : .chirp
        case .chirpTwice: return underPushToTalk ? nil : .chirpTwice
        case .inLineTone: return .inLine
        case .busy: return .busy
        case .noLink: return .noLink
        default: return nil
        }
    }

    /// The whole sound. The same on every call.
    public var samples: [Int16] { Self.made[self]! }

    /// The sound in -1...1, for `Playback`.
    public var floats: [Float] { Self.madeFloats[self]! }

    private static let made: [RadioSound: [Int16]] = Dictionary(uniqueKeysWithValues: allCases.map { ($0, $0.make()) })
    private static let madeFloats: [RadioSound: [Float]] = made.mapValues { $0.map { Float($0) / 32768 } }

    // MARK: core/sounds.c

    private static func ms(_ ms: Int) -> Int { ms * rate / 1000 }

    private func make() -> [Int16] {
        let ms = Self.ms
        switch self {
        case .chirp:
            return Self.tone(ms(60), hz: 1000)
        case .kerchunk:
            return Self.noise(ms(40), hz: 1500, fadeAway: false)
        case .busy: // three tones, each starting 300 ms after the one before
            var out = [Int16](repeating: 0, count: ms(2 * 300 + 150))
            for i in 0..<3 { out.replaceSubrange(ms(i * 300)..<ms(i * 300 + 150), with: Self.tone(ms(150), hz: 425)) }
            return out
        case .noLink: // two square-wave buzzes, each starting 200 ms after the one before
            var out = [Int16](repeating: 0, count: ms(200 + 120))
            for i in 0..<2 { out.replaceSubrange(ms(i * 200)..<ms(i * 200 + 120), with: Self.tone(ms(120), hz: 200, square: true)) }
            return out
        case .roger: // a beep, then a squelch tail of noise fading to silence
            return Self.tone(ms(80), hz: 1200) + Self.noise(ms(150), hz: 2000, fadeAway: true)
        case .notice: // two soft notes rising a fourth, 40 ms apart
            return Self.tone(ms(90), hz: 784, level: Self.noticeLevel) + [Int16](repeating: 0, count: ms(40))
                + Self.tone(ms(90), hz: 1047, level: Self.noticeLevel)
        case .inLine: // one soft tick
            return Self.tone(ms(20), hz: 1400, level: Self.inLineLevel)
        case .chirpTwice: // the squelch chirp, a gap, and the chirp again
            let chirp = Self.tone(ms(60), hz: 1000)
            return chirp + [Int16](repeating: 0, count: ms(Self.chirpTwiceGapMs)) + chirp
        }
    }

    private static let twoPi: Float = 6.28318530717958647692

    /// Loudness of sample i of n, 0 to 1: a straight fade in, then flat with a straight fade
    /// out; the first and last samples are silent. With `fadeAway` it instead fades to silence
    /// over everything after the fade in.
    private static func envelope(_ i: Int, _ n: Int, fadeAway: Bool) -> Float {
        let ramp = Float(ms(fadeMs))
        let fadeIn = Float(i) / ramp
        let fadeOut = Float(n - 1 - i) / (fadeAway ? Float(n - 1) - ramp : ramp)
        return min(fadeIn, fadeOut, 1)
    }

    /// x is -1 to 1. Rounds towards zero, so a sample never passes `gain` of full scale.
    private static func sample(_ x: Float, _ i: Int, _ n: Int, fadeAway: Bool) -> Int16 {
        Int16((x * envelope(i, n, fadeAway: fadeAway) * gain * 32767).rounded(.towardZero))
    }

    /// Below a `level` of 1, each sample is scaled again and rounded towards zero, as core's `tone_at`.
    private static func tone(_ n: Int, hz: Int, square: Bool = false, level: Float = 1) -> [Int16] {
        (0..<n).map { i in
            let phase = i * hz % rate // where in the cycle, in 1/rate of a turn
            let x: Float = square ? (phase < rate / 2 ? 1 : -1) : sinf(twoPi * Float(phase) / Float(rate))
            let s = sample(x, i, n, fadeAway: false)
            return level == 1 ? s : Int16((Float(s) * level).rounded(.towardZero))
        }
    }

    /// White noise from xorshift32, always from the same seed, through Web Audio's band-pass
    /// biquad at `hz` (peak gain 1), as core does.
    private static func noise(_ n: Int, hz: Int, fadeAway: Bool) -> [Int16] {
        let w = twoPi * Float(hz) / Float(rate)
        let alpha = sinf(w) / (2 * noiseQ)
        let b0 = alpha / (1 + alpha), a1 = -2 * cosf(w) / (1 + alpha), a2 = (1 - alpha) / (1 + alpha)
        var x1: Float = 0, x2: Float = 0, y1: Float = 0, y2: Float = 0
        var seed: UInt32 = 0x504f_5053
        return (0..<n).map { i in
            seed ^= seed << 13
            seed ^= seed >> 17
            seed ^= seed << 5
            let x = Float(seed) / 2_147_483_648 - 1
            // Written as core's one C expression, b0 * (x - x2) - a1 * y1 - a2 * y2.
            let y = b0 * (x - x2) - a1 * y1 - a2 * y2
            x2 = x1; x1 = x; y2 = y1; y1 = y
            return sample(min(max(y, -1), 1), i, n, fadeAway: fadeAway)
        }
    }
}
