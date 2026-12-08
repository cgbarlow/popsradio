import Foundation

/// A 440 Hz tone in place of the microphone, at the microphone's pace: 16,000 samples a second
/// by `now`, handed over every 20 ms. For the iOS simulator in CI, which has no microphone, and
/// for a test Turn that doesn't record the room (as the R1's `--es mic tone`).
public final class ToneCapture: AudioCapture {
    public static let sampleRate = 16_000.0
    public static let hertz = 440.0

    private let clock: SessionClock
    private let now: () -> TimeInterval
    private let startUp: TimeInterval
    private var timer: SessionTimer?
    private var startedAt: TimeInterval = 0
    private var delivered = 0
    /// Silence for `quiet` seconds, then the tone for `on`, over and over; nil for the tone throughout.
    private let pulse: (quiet: TimeInterval, on: TimeInterval)?

    /// `startUp` is how long it waits before its first sample, as a microphone takes to open.
    /// With `pulse`, it is a person speaking now and then, for open mode's voice detection (#661):
    /// a steady tone is the noise floor, never speech.
    public init(clock: SessionClock, now: @escaping () -> TimeInterval, startUp: TimeInterval = 0.1,
                pulse: (quiet: TimeInterval, on: TimeInterval)? = nil) {
        self.clock = clock
        self.now = now
        self.startUp = startUp
        self.pulse = pulse
    }

    /// Sample `n`, counted from the start.
    private func sample(_ n: Int) -> Int16 {
        if let pulse {
            let period = Int((pulse.quiet + pulse.on) * Self.sampleRate)
            if n % period < Int(pulse.quiet * Self.sampleRate) { return 0 }
        }
        return Int16(16_000 * sin(2 * Double.pi * Self.hertz / Self.sampleRate * Double(n)))
    }

    public func start(_ samples: @escaping ([Int16]) -> Void) {
        stop()
        startedAt = now() + startUp
        delivered = 0
        tick(after: max(startUp, 0.02), samples)
    }

    public func stop() {
        timer?.cancel()
        timer = nil
    }

    private func tick(after: TimeInterval, _ deliver: @escaping ([Int16]) -> Void) {
        timer = clock.after(after) { [weak self] in
            guard let self else { return }
            let due = Int(((self.now() - self.startedAt) * Self.sampleRate).rounded(.down))
            if due > self.delivered {
                deliver((self.delivered..<due).map(self.sample))
                self.delivered = due
            }
            self.tick(after: 0.02, deliver)
        }
    }
}
