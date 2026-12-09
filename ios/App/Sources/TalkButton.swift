import PopsRadioKit
import SwiftUI

/// The big orange HOLD TO TALK button (docs/client-behaviour.md): down while a finger is on it.
/// A gesture the system cancels (a call, the app leaving the front) counts as coming up.
/// With the switch at OPEN a 3 s hold pauses or carries on (#661, #730): from `holdStart` it fills
/// from the left over the 3 s, with no sound, and empties if let go sooner. Waiting in the Line it
/// reads IN LINE, with "Tap to leave" (#698).
struct TalkButton: View {
    var title = "HOLD TO TALK"
    /// A smaller line under the title: "Tap to leave" in the Line.
    var subtitle: String?
    /// Shorter at OPEN, where the band and the switch need the room.
    var height: CGFloat = 180
    /// When a 3 s hold began, while it fills, or nil.
    var holdStart: Date?
    var press: @MainActor () -> Void
    var release: @MainActor () -> Void
    @GestureState private var held = false

    var body: some View {
        VStack(spacing: 4) {
            Text(title)
                .font(.title.bold())
            if let subtitle {
                Text(subtitle).font(.headline)
            }
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, minHeight: height)
        .background(
            RoundedRectangle(cornerRadius: 32)
                .fill(Color(hex: ScreenLook.talkButton))
                .brightness(held ? -0.12 : 0)
                .overlay(alignment: .leading) { fill }
                .clipShape(RoundedRectangle(cornerRadius: 32))
        )
        .scaleEffect(held ? 0.97 : 1)
        .gesture(DragGesture(minimumDistance: 0).updating($held) { _, state, _ in state = true })
        .onChange(of: held) { _, down in down ? press() : release() }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(subtitle.map { "\(title.capitalized). \($0)" } ?? title.capitalized)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("talk-button")
    }

    /// The hold filling over the 3 s, a lighter bar from the left.
    @ViewBuilder private var fill: some View {
        if let holdStart {
            TimelineView(.animation) { context in
                let done = min(1, max(0, context.date.timeIntervalSince(holdStart) / (Double(OpenMode.holdMs) / 1000)))
                GeometryReader { box in
                    Rectangle()
                        .fill(Color.white.opacity(0.35))
                        .frame(width: box.size.width * done)
                }
            }
            .allowsHitTesting(false)
            .accessibilityIdentifier("hold-fill")
        }
    }
}

/// The PUSH / OPEN switch by the talk button (docs/client-behaviour.md, "Open mode"): at PUSH the
/// button is held to talk; at OPEN the iPhone takes Turns when it hears speech. PUSH each launch.
struct OpenSwitch: View {
    let open: Bool
    var set: (Bool) -> Void

    var body: some View {
        Picker("Talk", selection: Binding(get: { open }, set: { set($0) })) {
            Text("PUSH").tag(false)
            Text("OPEN").tag(true)
        }
        .pickerStyle(.segmented)
        .accessibilityLabel("Push to talk, or open")
        .accessibilityIdentifier("open-switch")
    }
}
