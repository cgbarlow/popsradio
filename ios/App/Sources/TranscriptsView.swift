import PopsRadioKit
import SwiftUI

/// The Channel's Transcripts (#304, docs/client-behaviour.md "Transcripts", "Transcripts
/// paused"): the newest on top with the Talker's name and its time, older ones below where
/// there's room, fetched as the list is scrolled to its end. While the Account's Transcripts
/// are paused, or the Account is closed (#450), a steady line sits where the newest one does.
/// No show/hide control.
struct TranscriptsView: View {
    @ObservedObject var radio: RadioModel

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                if let line = radio.closedLine {
                    Text(line)
                        .font(.callout)
                        .accessibilityIdentifier("account-closed")
                }
                if let line = radio.pausedLine {
                    Text(line)
                        .font(.callout)
                        .opacity(0.8)
                        .accessibilityIdentifier("transcripts-paused")
                }
                ForEach(radio.transcripts) { t in
                    Group {
                        if t.isNote { note(t) } else { transcript(t) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                    .onAppear {
                        if t.id == radio.transcripts.last?.id { radio.loadOlderTranscripts() }
                    }
                }
            }
            .padding(12)
        }
        .background(Color.black.opacity(0.2), in: RoundedRectangle(cornerRadius: 12))
        .accessibilityIdentifier("transcripts")
    }

    /// A Turn's words: the Talker's name and the time, the words below.
    private func transcript(_ t: TranscriptRow) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline) {
                Text(verbatim: t.name).font(.subheadline.bold())
                Spacer()
                if let time = t.time {
                    Text(time).font(.caption).opacity(0.7)
                }
            }
            Text(verbatim: t.text).font(.body)
        }
    }

    /// A Note (docs/client-behaviour.md, "Notes"): one row, "✎ Bob: On my way", with its time.
    /// The pencil means typed words are never taken for spoken ones. Always plain text, never markup.
    /// This Radio's own Note on its way (#610) is greyed, "Sending…" or "Not sent" where the time
    /// goes; a tap on one that wasn't sent sends it again.
    private func note(_ t: TranscriptRow) -> some View {
        var line = AttributedString("\u{270E} ")
        var name = AttributedString(t.name)
        name.inlinePresentationIntent = .stronglyEmphasized // bold
        line += name
        line += AttributedString(": " + t.text) // never parsed as Markdown
        let notSent = t.status == NoteSender.Outgoing.State.notSent.words
        return HStack(alignment: .firstTextBaseline) {
            Text(line).font(.body)
            Spacer()
            if let status = t.status {
                Text(status).font(.caption.bold())
                    .accessibilityIdentifier(notSent ? "note-not-sent" : "note-sending")
            } else if let time = t.time {
                Text(time).font(.caption).opacity(0.7)
            }
        }
        .opacity(t.status == nil ? 1 : 0.55)
        .contentShape(Rectangle())
        .onTapGesture { if notSent, let id = t.outgoing { radio.resendNote(id) } }
        .accessibilityIdentifier("note")
        .accessibilityLabel(Transcript.noteLine(name: t.name, text: t.text) + (t.status.map { ", \($0)" } ?? ""))
        .accessibilityHint(notSent ? "Double-tap to send it again" : "")
    }
}
