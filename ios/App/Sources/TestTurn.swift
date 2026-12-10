import Foundation
import PopsRadioKit

/// A Turn the app takes by itself, for CI (#300): a debug build launched with
/// POPSRADIO_TEST_TURN=<seconds> holds the talk button that long, once, a second after it first
/// joins, with `ToneCapture` in place of the microphone, which CI's simulator doesn't have.
/// POPSRADIO_TEST_TURN_AFTER=<seconds> holds it that long after joining instead of 1 s, and
/// POPSRADIO_TEST_TAP_PRIVATE=<seconds> taps the Private chip once that long after joining (#305).
///
/// For the sounds and screen states (#302): POPSRADIO_TEST_PRESSES=<after>:<hold>,… presses
/// once for each pair, each that long after joining; POPSRADIO_TEST_PRESS_OFFLINE=<after> presses
/// for 1 s that long after the app starts, joined or not; POPSRADIO_TEST_STATE=<state> shows that
/// screen state ("listening:Nana" for LISTENING) in place of the real one, for its screenshot;
/// POPSRADIO_TEST_COUNTDOWN=<seconds> shows the Turn's countdown on it, as from 10 s left (#697).
///
/// For Notes (#610): POPSRADIO_TEST_SEND_NOTE=<words> types them in the note field 2 s after
/// joining and sends them, as Return does, through the service like any Note.
///
/// For open mode (#661): POPSRADIO_TEST_OPEN=<after>:<for> moves the PUSH / OPEN switch to OPEN
/// that long after joining, and back to PUSH that long later (0 leaves it at OPEN). The tone
/// then comes and goes, 3 s quiet and 2 s on, so the voice detection hears speech in it.
@MainActor
final class TestTurn {
    let seconds: Double?
    let after: Double
    let tapPrivate: Double?
    let note: String?
    /// Each press: seconds after joining, and how long it's held.
    let presses: [(after: Double, hold: Double)]
    let offlinePress: Double?
    /// The switch to OPEN this long after joining, and back to PUSH `hold` later (never if 0).
    let open: (after: Double, hold: Double)?
    private var done = false
    private var offlineDone = false

    private init(seconds: Double?, after: Double, tapPrivate: Double?, note: String?,
                 presses: [(after: Double, hold: Double)], offlinePress: Double?,
                 open: (after: Double, hold: Double)?) {
        self.seconds = seconds
        self.after = after
        self.tapPrivate = tapPrivate
        self.note = note
        self.presses = presses
        self.offlinePress = offlinePress
        self.open = open
    }

    static func fromEnvironment() -> TestTurn? {
        #if DEBUG
        let env = ProcessInfo.processInfo.environment
        func seconds(_ name: String) -> Double? { env[name].flatMap(Double.init).flatMap { $0 > 0 ? $0 : nil } }
        let turn = seconds("POPSRADIO_TEST_TURN"), tap = seconds("POPSRADIO_TEST_TAP_PRIVATE")
        let note = env["POPSRADIO_TEST_SEND_NOTE"].flatMap { $0.isEmpty ? nil : $0 }
        let presses: [(after: Double, hold: Double)] = (env["POPSRADIO_TEST_PRESSES"] ?? "")
            .split(separator: ",").compactMap { pair in
                let p = pair.split(separator: ":").compactMap { Double($0) }
                return p.count == 2 ? (after: p[0], hold: p[1]) : nil
            }
        let offline = seconds("POPSRADIO_TEST_PRESS_OFFLINE")
        let o = (env["POPSRADIO_TEST_OPEN"] ?? "").split(separator: ":").compactMap { Double($0) }
        let open = o.count == 2 ? (after: o[0], hold: o[1]) : nil
        if turn != nil || tap != nil || note != nil || !presses.isEmpty || offline != nil || open != nil {
            return TestTurn(seconds: turn, after: seconds("POPSRADIO_TEST_TURN_AFTER") ?? 1, tapPrivate: tap,
                            note: note, presses: presses, offlinePress: offline, open: open)
        }
        #endif
        return nil
    }

    /// The screen state to show in place of the real one, for a screenshot of each (#302).
    nonisolated static func stateFromEnvironment() -> RadioState? {
        #if DEBUG
        switch ProcessInfo.processInfo.environment["POPSRADIO_TEST_STATE"] {
        case "connecting": return .connecting
        case "ready": return .ready
        case "asking": return .asking
        case "talking": return .talking
        case "wait": return .wait
        case "not-connected": return .notConnected
        case "closed": return .closed
        case let s? where s.hasPrefix("listening:"): return .listening(talker: String(s.dropFirst("listening:".count)))
        default: return nil
        }
        #else
        return nil
        #endif
    }

    /// A crowded screen, for the UI test and screenshot that the talk button stays on it (#744):
    /// POPSRADIO_TEST_CROWD=<transcripts>:<members>, or <transcripts>:<members>:open to start at
    /// OPEN, shows that many made-up Transcripts and Members on READY, in place of the Channel's,
    /// and the PUSH / OPEN switch moves with no Channel service behind it.
    struct Crowd {
        let transcripts: [TranscriptRow]
        let members: [Member]
        let open: Bool
    }

    nonisolated static func crowdFromEnvironment() -> Crowd? {
        #if DEBUG
        let p = (ProcessInfo.processInfo.environment["POPSRADIO_TEST_CROWD"] ?? "").split(separator: ":")
        guard p.count >= 2, let t = Int(p[0]), let m = Int(p[1]), t >= 0, m >= 0 else { return nil }
        let names = ["Nana", "Bob", "Cat", "Dan", "Eve", "Fay", "Gus", "Hal", "Ivy", "Jo"]
        let name = { (i: Int) in names[i % names.count] + (i < names.count ? "" : " \(i / names.count + 1)") }
        let transcripts = (0..<t).map { i in
            TranscriptRow(id: "crowd-\(i)", name: name(i), time: String(format: "7:%02d", 59 - i % 60),
                          text: "Dinner's at six, and bring the big chairs from the shed", isNote: false)
        }
        let members = (0..<m).map { i in Member(id: UInt16(i + 1), name: name(i)) }
        return Crowd(transcripts: transcripts, members: members, open: p.count > 2 && p[2] == "open")
        #else
        return nil
        #endif
    }

    /// The countdown's seconds to show on the test state, 1 to 10, for its screenshot (#697).
    nonisolated static func countdownFromEnvironment() -> Int? {
        #if DEBUG
        return ProcessInfo.processInfo.environment["POPSRADIO_TEST_COUNTDOWN"].flatMap { Int($0) }
            .flatMap { (1...Countdown.from).contains($0) ? $0 : nil }
        #else
        return nil
        #endif
    }

    func begin(press: @escaping @MainActor () -> Void, release: @escaping @MainActor () -> Void,
               togglePrivate: @escaping @MainActor () -> Void,
               setOpen: @escaping @MainActor (Bool) -> Void,
               note write: @escaping @MainActor (String) -> Void) {
        guard !done else { return }
        done = true
        if let note {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                MainActor.assumeIsolated {
                    NSLog("PopsRadio: test: writing a Note")
                    write(note)
                }
            }
        }
        if let seconds {
            NSLog("PopsRadio: test Turn: holding the button for %.1f s, with a tone for the microphone", seconds)
            hold(after: after, for: seconds, press: press, release: release)
        }
        for p in presses {
            NSLog("PopsRadio: test: a press %.1f s after joining, held %.1f s", p.after, p.hold)
            hold(after: p.after, for: p.hold, press: press, release: release)
        }
        if let open {
            NSLog("PopsRadio: test: the switch to OPEN %.1f s after joining", open.after)
            DispatchQueue.main.asyncAfter(deadline: .now() + open.after) {
                MainActor.assumeIsolated { setOpen(true) }
            }
            if open.hold > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + open.after + open.hold) {
                    MainActor.assumeIsolated { setOpen(false) }
                }
            }
        }
        if let tapPrivate {
            DispatchQueue.main.asyncAfter(deadline: .now() + tapPrivate) {
                MainActor.assumeIsolated {
                    NSLog("PopsRadio: test: tapping the Private chip")
                    togglePrivate()
                }
            }
        }
    }

    /// The press from POPSRADIO_TEST_PRESS_OFFLINE, counted from the app's start.
    func beginOffline(press: @escaping @MainActor () -> Void, release: @escaping @MainActor () -> Void) {
        guard let offlinePress, !offlineDone else { return }
        offlineDone = true
        NSLog("PopsRadio: test: a press %.1f s after starting, joined or not", offlinePress)
        hold(after: offlinePress, for: 1, press: press, release: release)
    }

    private func hold(after: Double, for seconds: Double, press: @escaping @MainActor () -> Void,
                      release: @escaping @MainActor () -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + after) {
            MainActor.assumeIsolated { press() }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + after + seconds) {
            MainActor.assumeIsolated { release() }
        }
    }
}
