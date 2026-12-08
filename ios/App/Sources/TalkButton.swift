import PopsRadioKit
import SwiftUI

/// The big orange HOLD TO TALK button (docs/client-behaviour.md): down while a finger is on it.
/// A gesture the system cancels (a call, the app leaving the front) counts as coming up.
/// With the switch at OPEN it reads PAUSE or CARRY ON, and a touch pauses or carries on (#661).
struct TalkButton: View {
    var title = "HOLD TO TALK"
    /// Shorter at OPEN, where it is a touch to pause, not a hold.
    var height: CGFloat = 180
    var press: @MainActor () -> Void
    var release: @MainActor () -> Void
    @GestureState private var held = false

    var body: some View {
        Text(title)
            .font(.title.bold())
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: height)
            .background(
                RoundedRectangle(cornerRadius: 32)
                    .fill(Color(hex: ScreenLook.talkButton))
                    .brightness(held ? -0.12 : 0)
            )
            .scaleEffect(held ? 0.97 : 1)
            .gesture(DragGesture(minimumDistance: 0).updating($held) { _, state, _ in state = true })
            .onChange(of: held) { _, down in down ? press() : release() }
            .accessibilityLabel(title.capitalized)
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("talk-button")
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
