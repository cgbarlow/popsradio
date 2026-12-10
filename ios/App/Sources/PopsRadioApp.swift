import SwiftUI
import PopsRadioKit

@main
struct PopsRadioApp: App {
    @StateObject private var radio = RadioModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            // A paired iPhone is on its Channels (#308); one with none shows its pairing screen
            // (#307). TEMPORARY(hack day): one set up with a name, a Channel and the token joins by name.
            if radio.route == .pairing {
                PairingView(pairing: radio.pairing, radio: radio)
            } else if radio.route == .empty {
                // Signed in, with no Channels yet (#325): never a Pairing code.
                SignedInEmptyView(radio: radio)
            } else {
                RadioView(radio: radio)
            }
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            switch phase {
            case .active: radio.enteredForeground()
            case .background: radio.leftForeground()
            default: break
            }
        }
    }
}

/// The one screen: the Channel's name, its state, and who is on it (docs/client-behaviour.md).
/// A paired iPhone moves through its Channels by swiping across the state area, and taps the
/// Channel's name for the whole list (#294, #308).
struct RadioView: View {
    @ObservedObject var radio: RadioModel
    @State private var showingSettings = false
    @State private var showingChannels = false
    /// The state word's size: 44 points at the usual text size, and bigger with Dynamic Type,
    /// so it stays the biggest thing on the screen.
    @ScaledMetric(relativeTo: .largeTitle) private var wordSize: CGFloat = 44

    /// A paired iPhone: its Channels come from its list, not the settings.
    private var paired: Bool { radio.route == .channels }

    var body: some View {
        ZStack {
            background.ignoresSafeArea()
            VStack(spacing: 24) {
                HStack {
                    if paired && !radio.channels.isEmpty {
                        Button { if radio.talk == nil && !radio.openSwitch { showingChannels = true } } label: {
                            HStack(spacing: 6) {
                                Text(title).font(.title2.bold()).lineLimit(1).minimumScaleFactor(0.6)
                                Image(systemName: "chevron.down").font(.headline)
                            }
                        }
                        .accessibilityLabel("Channel \(radio.channel). Show all Channels")
                    } else {
                        Text(title).font(.title2.bold()).lineLimit(1).minimumScaleFactor(0.6)
                    }
                    Spacer()
                    if canTalk {
                        PrivateChip(on: radio.isPrivate, text: radio.privateChip) { radio.togglePrivate() }
                    }
                    Button { showingSettings = true } label: {
                        Image(systemName: "gearshape").font(.title2)
                    }
                    .accessibilityLabel("Settings")
                }
                // This iPhone open (#661): the red band with the Channel's name, or PAUSED.
                if radio.openBand || radio.openPaused {
                    OpenBand(paused: !radio.openBand, channel: title)
                }
                if let said = radio.openSaid {
                    Text(said)
                        .font(.headline)
                        .multilineTextAlignment(.center)
                        .accessibilityIdentifier("open-said")
                }
                if let line = radio.privateLine {
                    Text(line)
                        .font(.headline)
                        .multilineTextAlignment(.center)
                        .accessibilityIdentifier("private-line")
                }
                if let line = radio.openLine {
                    Text(line)
                        .font(.headline)
                        .multilineTextAlignment(.center)
                        .accessibilityIdentifier("open-line")
                }
                // The Channel's Taking turns changed, for 5 s, with no sound (#698).
                if let notice = radio.turnsNotice {
                    Text(notice)
                        .font(.headline)
                        .multilineTextAlignment(.center)
                        .accessibilityIdentifier("turns-notice")
                }
                if paired && radio.channels.count > 1 {
                    ChannelDots(channels: radio.channels, current: radio.current)
                }
                stateArea
                // The closed Account's line shows even before any Channel was joined (#450).
                if radio.closedLine != nil || canTalk && (!radio.transcripts.isEmpty || radio.pausedLine != nil) {
                    TranscriptsView(radio: radio)
                        .frame(maxHeight: radio.openSwitch ? 100 : 260) // room for the band and the switch at OPEN
                }
                // The talk button and what sits by it are laid out first, so a crowded screen
                // (#744) never pushes them off the bottom: the state area and the Transcripts
                // above them scroll in what's left.
                if canTalk {
                    VStack(spacing: 24) {
                        NoteField(radio: radio)
                        OpenSwitch(open: radio.openSwitch) { radio.setOpen($0) }
                        TalkButton(title: talkTitle, subtitle: radio.inLine ? "Tap to leave" : nil,
                                   height: radio.openSwitch ? 90 : 180, holdStart: radio.openHoldStart,
                                   press: { radio.press() }, release: { radio.release() })
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .layoutPriority(1)
                }
            }
            .foregroundStyle(textColour)
            // The largest accessibility sizes would push the talk button off the screen.
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .padding()
        }
        .sheet(isPresented: $showingSettings) {
            SettingsView(settings: radio.settings, radio: radio, turns: radio.takingTurns) { radio.update($0) }
        }
        .sheet(isPresented: $showingChannels) {
            ChannelListView(channels: radio.channels, current: radio.current?.ref) { radio.choose($0) }
        }
        .onChange(of: radio.testSignOutStep) { _, step in
            if step == 1 { showingSettings = true } // CI's sign-out (#325)
        }
        .onChange(of: radio.channels.count, initial: true) { _, count in
            if radio.openListOnce && count > 1 {
                radio.openListOnce = false
                showingChannels = true
            }
        }
    }

    /// The state, the Talker and who's on: swiped left for the next Channel, right for the one before.
    /// Centred in its room while it fits; scrolled, from its top, when the Members are too many (#744).
    private var stateArea: some View {
        ViewThatFits(in: .vertical) {
            stateLines
            ScrollView { stateLines }
                .scrollIndicators(.visible)
                .accessibilityIdentifier("state-area-scroll")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        // Alongside, not in place of, the scroll's own drag, so a crowded list still scrolls.
        .simultaneousGesture(
            DragGesture(minimumDistance: 30)
                .onEnded { drag in
                    guard paired, abs(drag.translation.width) > max(60, abs(drag.translation.height)) else { return }
                    radio.swipe(by: drag.translation.width < 0 ? 1 : -1)
                }
        )
        .accessibilityAction(named: "Next Channel") { radio.swipe(by: 1) }
        .accessibilityAction(named: "Channel before") { radio.swipe(by: -1) }
    }

    /// The state area's lines, with room above and below while there's room.
    private var stateLines: some View {
        VStack(spacing: 24) {
            Spacer(minLength: 0)
            // The state word stays big whatever the text size, and on one line: NOT CONNECTED
            // shrinks to fit a narrow iPhone, as it does on the R1. The names follow Dynamic Type.
            HStack(alignment: .firstTextBaseline, spacing: 16) {
                Text(radio.state.look.word)
                    .font(.system(size: wordSize, weight: .heavy))
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .layoutPriority(1)
                    .multilineTextAlignment(.center)
                    .accessibilityIdentifier("state")
                // The Talker's countdown from 10 s left, in large figures beside TALKING (#697).
                if case .figures(let seconds)? = radio.countdown {
                    Text("\(seconds)")
                        .font(.system(size: wordSize * 1.6, weight: .heavy))
                        .monospacedDigit()
                        .lineLimit(1)
                        .accessibilityLabel("\(seconds) seconds left")
                        .accessibilityIdentifier("countdown")
                }
            }
            // A listener's countdown, "Pop · 8 s left", in place of "Pop is talking" (#697).
            if case .line(let line)? = radio.countdown {
                Text(line).font(.title2.bold()).lineLimit(2).minimumScaleFactor(0.6).multilineTextAlignment(.center)
                    .accessibilityIdentifier("countdown-line")
            } else if let talker = radio.state.talkerLine {
                Text(talker).font(.title2.bold()).lineLimit(2).minimumScaleFactor(0.6).multilineTextAlignment(.center)
            }
            // The Line (#698): "You're next", "Next: Bob, Cat", "Bob is waiting", your turn, or missed.
            if let line = radio.lineLine {
                Text(line).font(.title2.bold()).lineLimit(2).minimumScaleFactor(0.6).multilineTextAlignment(.center)
                    .accessibilityIdentifier("line-line")
            }
            // READY's line while another Member is open (RFC 0012).
            if radio.state == .ready, let open = radio.openReadyLine {
                Text(open).font(.title2.bold()).lineLimit(2).minimumScaleFactor(0.6).multilineTextAlignment(.center)
                    .accessibilityIdentifier("open-ready-line")
            }
            if let detail {
                Text(detail).font(.body).multilineTextAlignment(.center)
            }
            if radio.screen == .ready {
                VStack(spacing: 8) {
                    Text("\(radio.members.count) on").font(.headline)
                    ForEach(radio.members, id: \.id) { member in
                        Text(OpenMembers.listed(member)).font(.title3)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity)
    }

    private var title: String {
        radio.channel.isEmpty ? Radio.name : "#\(radio.channel)"
    }

    /// HOLD TO TALK at PUSH; at OPEN, how to pause while open, or to carry on while not. IN LINE
    /// while waiting in the Line, PUSH or OPEN (#698).
    private var talkTitle: String {
        if radio.inLine { return "IN LINE" }
        guard radio.openSwitch else { return "HOLD TO TALK" }
        // At OPEN a tap only shows a hint: the button says how long to hold (RFC 0014, #730).
        return radio.openBand ? "HOLD 3 S TO PAUSE" : "HOLD 3 S TO CARRY ON"
    }

    private var canTalk: Bool {
        paired ? radio.current != nil : radio.settings.isComplete
    }

    /// The state's colour (docs/client-behaviour.md, "The same on every Radio"), from RadioState.
    private var background: Color { Color(hex: radio.state.look.background) }

    /// White, but dark on amber, where white is only about 3:1.
    private var textColour: Color { Color(hex: radio.state.look.text) }

    private var detail: String? {
        if radio.talk != nil { return nil }
        if paired {
            // The list's own trouble matters only while there's no Channel to be on.
            return radio.current == nil ? radio.listProblem : nil
        }
        switch radio.screen {
        case .closed(.wrongToken): return "The token isn't right. Check it in Settings."
        case .closed(.noSuchChannel): return "The service turned down #\(radio.channel). Check the Channel name in Settings."
        case .closed(.channelGone): return "\(radio.channel) was archived or deleted."
        default: return nil
        }
    }
}

/// The Private control (#305, docs/client-behaviour.md "Private"): "Private: off" with an open
/// padlock, quiet, or "Private: on" with a closed padlock, filled, the same width both ways. The
/// filled chip is the steady marker while the Channel is Private. One tap flips it, no confirm.
struct PrivateChip: View {
    let on: Bool
    /// ChannelMode's words for it.
    let text: String
    let tap: () -> Void

    var body: some View {
        Button(action: tap) {
            HStack(spacing: 6) {
                Image(systemName: on ? "lock.fill" : "lock.open")
                    .frame(width: 18)
                Text(text)
                    .font(.subheadline.weight(on ? .bold : .regular))
            }
            .frame(width: 136, height: 32)
            .foregroundStyle(on ? Color.black : Color.white.opacity(0.85))
            .background(on ? Color.white : Color.clear, in: Capsule())
            .overlay(Capsule().strokeBorder(Color.white.opacity(on ? 1 : 0.5), lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(on ? "Private is on: tap to transcribe" : "Private is off: tap for Private")
        .accessibilityIdentifier("private-chip")
    }
}

/// The red OPEN band with the Channel's name while this iPhone is open, for as long as it is
/// (docs/client-behaviour.md, "Open mode"); never while paused, when it reads PAUSED in grey.
struct OpenBand: View {
    let paused: Bool
    let channel: String

    var body: some View {
        Text(paused ? "PAUSED" : "OPEN · \(channel)")
            .font(.title2.weight(.heavy))
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(Color(hex: paused ? 0x555555 : RadioState.talking.look.background),
                        in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.white.opacity(0.8), lineWidth: 2))
            .accessibilityLabel(paused ? "Paused" : "Open on \(channel). Everyone on this channel can hear you")
            .accessibilityIdentifier("open-band")
    }
}

/// One dot for each of a paired iPhone's Channels, in the Portal's order, the one it's on filled.
struct ChannelDots: View {
    let channels: [ListedChannel]
    let current: ListedChannel?

    var body: some View {
        HStack(spacing: 8) {
            ForEach(channels, id: \.ref) { c in
                Circle()
                    .frame(width: 8, height: 8)
                    .opacity(c.ref == current?.ref ? 1 : 0.35)
            }
        }
        .accessibilityHidden(true)
    }
}

/// A paired iPhone's whole Channel list, in the Portal's order: tap one to go to it.
struct ChannelListView: View {
    let channels: [ListedChannel]
    let current: String?
    var choose: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List(channels, id: \.ref) { c in
                Button {
                    choose(c.ref)
                    dismiss()
                } label: {
                    HStack {
                        Text("#\(c.name)").foregroundStyle(.primary)
                        Spacer()
                        if c.ref == current { Image(systemName: "checkmark") }
                    }
                }
                .accessibilityAddTraits(c.ref == current ? .isSelected : [])
            }
            .navigationTitle("Channels")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
        }
    }
}

/// The settings sheet: who is signed in, with Sign out (#325); the Member name, the Channel name
/// and the token, and the Channel's Taking turns, read only (docs/client-behaviour.md, "Settings").
struct SettingsView: View {
    @State var settings: RadioSettings
    let radio: RadioModel
    /// The Channel's Taking turns: only an Owner or Admin changes it, in the Portal.
    var turns: TakingTurns = .breakIn
    var save: (RadioSettings) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                SignedInSettingsSection(radio: radio)
                Section {
                    TextField("Your name", text: $settings.name)
                        .textContentType(.name)
                } header: {
                    Text("Your name")
                } footer: {
                    Text("Everyone on the Channel sees and hears it.")
                }
                Section {
                    TextField("kitchen", text: $settings.channel)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("Channel")
                } footer: {
                    // TEMPORARY(hack day): joining by name goes with #289.
                    Text("For the hack day: with a name, a Channel and the token, this iPhone joins that Channel by name instead of the Channels an Admin gave it.")
                }
                Section {
                    Text(turns.settingsLine)
                        .accessibilityIdentifier("taking-turns")
                } header: {
                    Text("Taking turns")
                } footer: {
                    Text(TakingTurns.settingsNote)
                }
                Section {
                    SecureField("Token", text: $settings.token)
                } header: {
                    Text("Token")
                } footer: {
                    Text("Typed once and kept in this iPhone's Keychain.")
                }
                Section {
                    Toggle("Send Opus", isOn: Binding(
                        get: { settings.sendCodec == .opus },
                        set: { settings.sendCodec = $0 ? .opus : .pcm16 }
                    ))
                } header: {
                    Text("Audio")
                } footer: {
                    Text("Opus is codec 1, about 27 kbit/s. Off sends raw sound, codec 0, ten times as much. Every Radio plays both.")
                }
                #if DEBUG
                Section {
                    TextField("http://127.0.0.1:8787", text: $settings.service)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                } header: {
                    Text("Channel service (debug)")
                } footer: {
                    Text("Empty for the live service. Only this computer is allowed otherwise.")
                }
                #endif
            }
            .navigationTitle("Settings")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        save(settings)
                        dismiss()
                    }
                    .disabled(!settings.isComplete)
                }
            }
        }
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}
