import AVFoundation

/// Open mode's words, said aloud with the system's speech (docs/client-behaviour.md, "Open
/// mode"; #661): "Channel open to family. Everyone on this channel can hear you", "Channel
/// closed", "Paused. Hold for 3 seconds to carry on". `then` runs once the words have been said, or cut off
/// by the next, so open mode hears nothing of its own announcement.
final class OpenSpeech: NSObject, AVSpeechSynthesizerDelegate {
    private let synthesizer = AVSpeechSynthesizer()
    private var current: AVSpeechUtterance?
    private var then: (() -> Void)?

    override init() {
        super.init()
        synthesizer.delegate = self
        // Through the app's own `.playAndRecord` session, out of the speaker with the Turns.
        synthesizer.usesApplicationAudioSession = true
    }

    /// Say `text`, cutting off anything still being said. On the main queue.
    func say(_ text: String, then: @escaping () -> Void) {
        let before = self.then
        self.then = nil
        current = nil
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        before?()
        let utterance = AVSpeechUtterance(string: text)
        current = utterance
        self.then = then
        synthesizer.speak(utterance)
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        finished(utterance)
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        finished(utterance)
    }

    private func finished(_ utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.current === utterance else { return } // one cut off by a newer
            let done = self.then
            self.current = nil
            self.then = nil
            done?()
        }
    }
}
