import Foundation
import XCTest
@testable import PopsRadioKit

/// Voice activity, ported from core/test_vad.c, and every vector in core/vectors/vad/, read from
/// the repo where it is (not copied), so a new recording there is checked here too.
final class VoiceActivityTests: XCTestCase {
    typealias V = VoiceActivity

    /// A Frame whose level is exactly a * a.
    private func steady(_ a: Int16) -> [Int16] {
        (0..<V.samplesPerFrame).map { $0 % 2 == 1 ? Int16(truncatingIfNeeded: -Int32(a)) : a }
    }

    /// Hears n Frames of steady(a) and asserts that none says anything.
    private func hearNone(_ v: inout V, _ a: Int16, _ n: Int, line: UInt = #line) {
        for _ in 0..<n { XCTAssertEqual(v.hear(steady(a)), .none, line: line) }
    }

    /// Hears n Frames of steady(a), whatever they say.
    private func hear(_ v: inout V, _ a: Int16, _ n: Int) {
        for _ in 0..<n { _ = v.hear(steady(a)) }
    }

    private let quiet: Int16 = 100  // level 10000, the floor below
    private let loud: Int16 = 400   // level 160000: 16x, just over 12 dB above it
    private let almost: Int16 = 398 // level 158404: just under

    // MARK: the level and the floor

    func testLevelIsTheMeanSquare() {
        XCTAssertEqual(V.meanSquare(steady(0)), 0)
        XCTAssertEqual(V.meanSquare(steady(100)), 10000)
        XCTAssertEqual(V.meanSquare(steady(-32768)), 1_073_741_824)
        XCTAssertEqual(V.meanSquare(steady(32767)), 1_073_676_289)
        // Rounded down: one sample of 17 in a Frame of zeros is 289 / 320.
        var frame = [Int16](repeating: 0, count: V.samplesPerFrame)
        frame[7] = 17
        XCTAssertEqual(V.meanSquare(frame), 0)
        frame[8] = -17
        XCTAssertEqual(V.meanSquare(frame), 1)
    }

    func testPCM16IsLittleEndian() {
        XCTAssertEqual(V.pcm16Samples(Data([0x01, 0x00, 0xff, 0xff, 0x00, 0x80])), [1, -1, -32768])
        var v = V()
        XCTAssertEqual(v.hear(pcm16: Data(repeating: 0, count: FrameHeader.pcm16PayloadBytes)), .none)
    }

    func testLoudIsMoreThan12dBOverTheFloor() {
        var v = V()
        hearNone(&v, quiet, 20)
        XCTAssertEqual(v.floor, 10000)
        // 12 dB is 15.849 times: 158404 is under 158490, 160000 is over.
        hearNone(&v, almost, 60)
        XCTAssertEqual(v.state, .quiet)
        hearNone(&v, loud, 2)
        XCTAssertEqual(v.state, .quiet)
        hearNone(&v, loud, 1)
        XCTAssertEqual(v.state, .onset)
    }

    func testTheFloorNeverGoesBelowItsLeast() {
        var v = V()
        hearNone(&v, 0, 10)
        XCTAssertEqual(v.floor, V.floorMin)
        // 64 * 64 = 4096 is 16x the least floor: loud. 63 * 63 is not.
        hearNone(&v, 63, 20)
        XCTAssertEqual(v.state, .quiet)
        hearNone(&v, 64, 3)
        XCTAssertEqual(v.state, .onset)
    }

    func testTheFloorIsTheQuietestOfTheLast3s() {
        var v = V()
        // The floor counts this Frame: steady noise from the start is never loud.
        hearNone(&v, loud, 20)
        XCTAssertEqual(v.floor, 160000)
        hear(&v, quiet, 1)
        hear(&v, loud, V.floorFrames - 1)
        XCTAssertEqual(v.floor, 10000)
        hear(&v, loud, 1) // the quiet Frame is now 3 s back, and gone
        XCTAssertEqual(v.floor, 160000)
    }

    // MARK: starting

    func testTwoLoudFramesAreNotSpeech() {
        var v = V()
        hearNone(&v, quiet, 20)
        for _ in 0..<10 {
            hearNone(&v, loud, V.onsetFrames - 1)
            hearNone(&v, quiet, 1)
        }
        XCTAssertEqual(v.state, .quiet)
    }

    /// Hears quiet Frames, then loud ones until the Turn starts: how many loud ones it took, and the Pre-roll.
    private func start(_ v: inout V, quietFrames: Int, line: UInt = #line) -> (frames: Int, preRoll: Int) {
        hearNone(&v, quiet, quietFrames, line: line)
        for n in 1..<1000 {
            switch v.hear(steady(loud)) {
            case .none: continue
            case .ended: XCTFail("ended before it started", line: line); return (0, 0)
            case .started(let preRoll): return (n, preRoll)
            }
        }
        XCTFail("never started", line: line)
        return (0, 0)
    }

    func testATurnStartsAfter200msOfSpeech() {
        var v = V()
        let s = start(&v, quietFrames: 20)
        XCTAssertEqual(s.frames, V.shortestFrames)
        XCTAssertEqual(v.state, .turn)
        XCTAssertEqual(s.preRoll, V.ringFrames)
        hearNone(&v, loud, 30) // it started once
    }

    func testSpeechShorterThan200msIsNotATurn() {
        var v = V()
        hearNone(&v, quiet, 20)
        hearNone(&v, loud, V.shortestFrames - 1)
        XCTAssertEqual(v.state, .onset)
        hearNone(&v, quiet, V.endFrames - 1)
        XCTAssertEqual(v.state, .onset)
        hearNone(&v, quiet, 1) // 800 ms after it: dropped, and nothing was sent
        XCTAssertEqual(v.state, .quiet)
        hearNone(&v, quiet, 100)
    }

    func testSpeechWithShortGapsCountsItsLoudFrames() {
        var v = V()
        hearNone(&v, quiet, 20)
        hearNone(&v, loud, 4)
        hearNone(&v, quiet, 5)
        hearNone(&v, loud, 5)
        // The tenth loud Frame since speech started.
        XCTAssertEqual(v.hear(steady(loud)), .started(preRoll: V.ringFrames))
    }

    func testThePreRollIsWhatWasHeardSinceTheLastTurn() {
        var v = V()
        // Just opened: only 2 Frames before the speech are in the ring.
        var s = start(&v, quietFrames: 2)
        XCTAssertEqual(s.frames, V.shortestFrames)
        XCTAssertEqual(s.preRoll, 2 + V.shortestFrames)
        // The Turn ends...
        hearNone(&v, quiet, V.endFrames - 1)
        XCTAssertEqual(v.hear(steady(quiet)), .ended)
        // ...and speech comes again at once: the Frames before are in the last Turn.
        s = start(&v, quietFrames: 0)
        XCTAssertEqual(s.frames, V.shortestFrames)
        XCTAssertEqual(s.preRoll, V.shortestFrames)
    }

    // MARK: ending

    func testATurnEnds800msAfterTheLastSpeech() {
        var v = V()
        _ = start(&v, quietFrames: 20)
        // Pauses up to 780 ms keep it going.
        for _ in 0..<3 {
            hearNone(&v, quiet, V.endFrames - 1)
            hearNone(&v, loud, 1)
        }
        hearNone(&v, quiet, V.endFrames - 1)
        XCTAssertEqual(v.hear(steady(quiet)), .ended)
        XCTAssertEqual(v.state, .quiet)
        hearNone(&v, quiet, 100)
    }

    func testANewTurnNeedsItsOwnOnset() {
        var v = V()
        _ = start(&v, quietFrames: 20)
        hearNone(&v, quiet, V.endFrames - 1)
        XCTAssertEqual(v.hear(steady(quiet)), .ended)
        hearNone(&v, loud, V.onsetFrames - 1)
        hearNone(&v, quiet, 1)
        XCTAssertEqual(v.state, .quiet)
    }

    func testASteadyNoiseEndsOnceTheFloorReachesIt() {
        var v = V()
        hearNone(&v, quiet, 20)
        // A television comes on: it is a Turn at first, as any sudden sound is...
        XCTAssertEqual(start(&v, quietFrames: 0).frames, V.shortestFrames)
        // ...until the floor is the television, when the last quiet Frame, 19, is 3 s back:
        // Frame 169. The Turn started at Frame 29, its last loud Frame is 168, and it ends
        // 800 ms after that.
        hearNone(&v, loud, 168 - 29)
        hearNone(&v, loud, V.endFrames - 1)
        XCTAssertEqual(v.hear(steady(loud)), .ended)
        hearNone(&v, loud, 300)
    }

    // MARK: the vectors every Radio's voice activity passes

    private struct Vector: Decodable {
        struct Turn: Decodable { let start: Int, preroll: Int, end: Int }
        let frames: Int
        let speech: [[Int]]
        let turns: [Turn]
    }

    private static func le32(_ b: [UInt8], _ at: Int) -> Int {
        Int(b[at]) | Int(b[at + 1]) << 8 | Int(b[at + 2]) << 16 | Int(b[at + 3]) << 24
    }

    /// The samples of a 16 kHz, 16-bit mono WAV.
    private func wavSamples(_ url: URL) throws -> [Int16] {
        let w = [UInt8](try Data(contentsOf: url))
        XCTAssert(w.count >= 12 && w[0..<4].elementsEqual("RIFF".utf8) && w[8..<12].elementsEqual("WAVE".utf8))
        var fmt = false
        var at = 12
        while at + 8 <= w.count {
            let size = Self.le32(w, at + 4)
            let body = at + 8
            XCTAssert(body + size <= w.count)
            let id = w[at..<at + 4]
            if id.elementsEqual("fmt ".utf8) {
                XCTAssertEqual(w[body], 1)                 // PCM
                XCTAssertEqual(w[body + 2], 1)             // mono
                XCTAssertEqual(Self.le32(w, body + 4), 16000) // 16 kHz
                XCTAssertEqual(w[body + 14], 16)           // 16-bit
                fmt = true
            } else if id.elementsEqual("data".utf8) {
                XCTAssert(fmt)
                return V.pcm16Samples(Data(w[body..<body + size]))
            }
            at += 8 + size + (size & 1)
        }
        XCTFail("\(url.lastPathComponent): no data")
        return []
    }

    func testTheVectors() throws {
        let dir = RepoSources.root.appendingPathComponent("core/vectors/vad")
        let names = try FileManager.default.contentsOfDirectory(atPath: dir.path)
            .filter { $0.hasSuffix(".json") }
            .map { String($0.dropLast(".json".count)) }
            .sorted()
        XCTAssertGreaterThanOrEqual(names.count, 6, "core/vectors/vad/ has its recordings")
        for name in names {
            let vector = try JSONDecoder().decode(Vector.self, from: Data(contentsOf: dir.appendingPathComponent("\(name).json")))
            let pcm = try wavSamples(dir.appendingPathComponent("\(name).wav"))
            let frames = pcm.count / V.samplesPerFrame
            XCTAssertEqual(vector.frames, frames, name)

            // Every Turn as core/vad.c hears it: start, Pre-roll and end.
            var heard: [Vector.Turn] = []
            var started: (frame: Int, preRoll: Int)?
            var v = V()
            for f in 0..<frames {
                let at = f * V.samplesPerFrame
                switch v.hear(pcm[at..<at + V.samplesPerFrame]) {
                case .none: break
                case .started(let preRoll): started = (f, preRoll)
                case .ended:
                    guard let s = started else { XCTFail("\(name): ended at Frame \(f) unstarted"); return }
                    heard.append(.init(start: s.frame, preroll: s.preRoll, end: f))
                    // It lines up with the speech the vector was made with: it starts inside a
                    // stretch of speech, and ends 800 ms after the end of one, give or take a
                    // Frame or two of a syllable fading out.
                    let last = f - V.endFrames
                    XCTAssert(vector.speech.contains { s.frame >= $0[0] && s.frame < $0[1] }, "\(name): Turn at \(s.frame)")
                    XCTAssert(vector.speech.contains { last >= $0[1] - 3 && last < $0[1] }, "\(name): Turn ending \(f)")
                    started = nil
                }
            }
            XCTAssertNil(started, "\(name): a Turn never ended")
            XCTAssertEqual(heard.map { [$0.start, $0.preroll, $0.end] }, vector.turns.map { [$0.start, $0.preroll, $0.end] }, name)
        }
    }
}
