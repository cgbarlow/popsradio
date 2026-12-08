import PopsRadioKit
import SwiftUI

/// "Write a note" and Send, under the Transcripts (#610; docs/client-behaviour.md, "Notes"):
/// one line, and Return sends. It counts down from 500 once 50 are left, and Send is off past
/// 500. The field is off while the Radio is off the Channel or the Account is closed; Private
/// and Transcripts paused leave it on. The Note shows at once in the list, "Sending…".
struct NoteField: View {
    @ObservedObject var radio: RadioModel

    var body: some View {
        HStack(spacing: 8) {
            // The prompt in the screen's text colour, dimmed: the system's grey is lost on grey.
            TextField("Write a note", text: $radio.noteDraft,
                      prompt: Text("Write a note").foregroundStyle(HierarchicalShapeStyle.secondary))
                .submitLabel(.send)
                .onSubmit { radio.sendNote() }
                .disabled(!radio.canWriteNote)
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(Color.black.opacity(0.2), in: RoundedRectangle(cornerRadius: 12))
                .accessibilityLabel("Write a note")
                .accessibilityIdentifier("note-field")
            if let left = NoteSender.left(radio.noteDraft) {
                Text("\(left)")
                    .font(.callout.monospacedDigit())
                    .foregroundStyle(left < 0 ? AnyShapeStyle(Color.red) : AnyShapeStyle(HierarchicalShapeStyle.primary))
                    .accessibilityLabel("\(left) characters left")
                    .accessibilityIdentifier("note-left")
            }
            // In the screen's text colour, as the rest of it: the tint's blue reads badly on green.
            Button("Send") { radio.sendNote() }
                .buttonStyle(.plain)
                .font(.headline)
                .disabled(!canSend)
                .opacity(canSend ? 1 : 0.5)
                .accessibilityIdentifier("note-send")
        }
        .opacity(radio.canWriteNote ? 1 : 0.5)
    }

    private var canSend: Bool { radio.canWriteNote && NoteSender.canSend(radio.noteDraft) }
}
