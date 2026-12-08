import XCTest
@testable import PopsRadioKit

/// The tone that stands in for the microphone where there is none (CI's simulator).
final class ToneCaptureTests: XCTestCase {
    func testItDeliversSixteenThousandSamplesASecondAsTimePasses() {
        let clock = FakeClock()
        let tone = ToneCapture(clock: clock, now: { clock.now }, startUp: 0.1)
        var got: [Int16] = []
        tone.start { got += $0 }
        clock.advance(by: 0.09)
        XCTAssertEqual(got.count, 0, "nothing during its start-up")
        clock.advance(by: 1.01)
        // From 0.1 s to 1.1 s: one second of samples, to within a tick.
        XCTAssertEqual(Double(got.count), 16_000, accuracy: 320)
        tone.stop()
        let count = got.count
        clock.advance(by: 1)
        XCTAssertEqual(got.count, count, "nothing after stop")
        XCTAssertEqual(clock.pending, 0)
    }

    func testItIsA440HzToneAtAboutAHalfOfFullScale() {
        let clock = FakeClock()
        let tone = ToneCapture(clock: clock, now: { clock.now }, startUp: 0)
        var got: [Int16] = []
        tone.start { got += $0 }
        clock.advance(by: 0.5)
        let peak = got.map { abs(Int($0)) }.max() ?? 0
        XCTAssertGreaterThan(peak, 12_000)
        XCTAssertLessThan(peak, 20_000)
        // 440 Hz crosses zero going up 440 times a second.
        let ups = zip(got, got.dropFirst()).filter { $0 < 0 && $1 >= 0 }.count
        XCTAssertEqual(Double(ups) / (Double(got.count) / 16_000), 440, accuracy: 5)
    }

    func testAPulsedToneIsQuietThenOnOverAndOver() {
        let clock = FakeClock()
        let tone = ToneCapture(clock: clock, now: { clock.now }, startUp: 0, pulse: (quiet: 1, on: 0.5))
        var got: [Int16] = []
        tone.start { got += $0 }
        clock.advance(by: 3.1)
        func peak(_ from: Double, _ to: Double) -> Int {
            got[Int(from * 16_000)..<Int(to * 16_000)].map { abs(Int($0)) }.max() ?? 0
        }
        XCTAssertEqual(peak(0, 0.99), 0, "quiet first")
        XCTAssertGreaterThan(peak(1.01, 1.49), 12_000)
        XCTAssertEqual(peak(1.51, 2.49), 0)
        XCTAssertGreaterThan(peak(2.51, 2.99), 12_000)
    }
}
