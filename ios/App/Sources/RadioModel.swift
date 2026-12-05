import Foundation
import PopsRadioKit

/// The app's Channel session, on the main queue. Foreground-only for now (#293): the app
/// coming to the front joins, and leaving it takes the Radio off the Channel. Apple's Push to
/// Talk framework (#310) will drive the same `start()` and `stop()`, and `press()` and `release()`.
///
/// A paired iPhone's Channels come from its Channel list (#308): PopsRadioKit's
/// ChannelsController fetches it, joins by reference and follows it, and says when it's time
/// for the pairing screen. TEMPORARY(hack day): an iPhone whose settings hold a name, a Channel
/// and the token joins that Channel by name instead, until joining by name goes (#289).
///
/// Beside the pairing screen, a person may sign in instead (#325, RFC 0006): the iPhone then
/// follows that Person's Channels, shows "Ask an Admin to give you Channels" while they have
/// none, and signs out from its settings, back to the pairing screen with a new key.
@MainActor
final class RadioModel: ObservableObject {
    /// Which screen is in front.
    enum Route: Equatable {
        /// TEMPORARY(hack day): joined by name, from the settings.
        case byName
        /// Not paired, or paired with no Channels: the pairing screen.
        case pairing
        /// A paired iPhone's Channels, or fetching them.
        case channels
        /// Signed in, and the Person has no Channels yet (#325): never a Pairing code.
        case empty
    }

    @Published private(set) var route: Route = .channels
    @Published private(set) var screen: ChannelSession.Screen = .connecting
    @Published private(set) var members: [Member] = []
    @Published private(set) var settings: RadioSettings
    /// The Floor's screen over READY while talking (#300), or nil for the Channel's own.
    @Published private(set) var talk: TalkScreen?
    /// The Talker's name while someone else's Turn is heard: LISTENING (#301).
    @Published private(set) var listeningTo: String?
    /// What the screen shows, with its colour and word (#302): from the Channel, the Floor and
    /// who is heard, in PopsRadioKit's one place for it.
    @Published private(set) var state: RadioState = .connecting
    /// A paired iPhone's Channels in the Portal's order, and the one it's on (#308).
    @Published private(set) var channels: [ListedChannel] = []
    @Published private(set) var current: ListedChannel?
    /// Why the Channel list couldn't be fetched, while it matters.
    @Published private(set) var listProblem: String?
    /// The Channel's Transcripts, newest first (#304).
    @Published private(set) var transcripts: [TranscriptRow] = []
    /// "Transcripts paused until 13:00" where the newest Transcript sits, or nil.
    @Published private(set) var pausedLine: String?
    /// While the Account is closed (#450), its one steady line where the newest Transcript sits.
    @Published private(set) var closedLine: String?
    /// The Channel is Private (#305): the chip is filled.
    @Published private(set) var isPrivate = false
    /// The chip's words: "Private: on" or "Private: off".
    @Published private(set) var privateChip = ""
    /// "Bob turned Private on" for 5 s after a flip, or nil.
    @Published private(set) var privateLine: String?
    /// Who the iPhone follows while it's signed in (#325), or nil.
    @Published private(set) var signedInAs: SignedInAs?
    /// Why signing out didn't go through, for the settings, or nil.
    @Published private(set) var signOutProblem: String?
    /// Debug builds in CI: open the settings (1), ask to sign out (2), sign out (3) (#325).
    @Published private(set) var testSignOutStep = 0

    let pairing: PairingModel
    let signIn: SignInModel
    /// Debug builds in CI: open the whole Channel list once there are two, for its screenshot.
    var openListOnce: Bool = {
        #if DEBUG
        return ProcessInfo.processInfo.environment["POPSRADIO_SHOW_CHANNELS"] == "1"
        #else
        return false
        #endif
    }()
    private let keys: RadioKeys
    private let signer: ServiceSigner
    private let service: URL
    private var channelsController: ChannelsController?
    private var session: ChannelSession?
    private var talkController: TalkController?
    private var inForeground = false
    private lazy var playback: Playback = makePlayback()
    private lazy var transcriptsController: TranscriptsController = makeTranscripts()
    /// The Channel the Transcripts shown are for.
    private var transcriptsChannel: TranscriptsChannel?
    /// Debug builds in CI: hold the button once on the Channel, with a tone for the microphone.
    private let testTurn: TestTurn?
    /// Debug builds in CI: one screen state shown in place of the real one, for its screenshot.
    private let testState = TestTurn.stateFromEnvironment()
    /// Debug builds in CI: sign in, then out, by themselves (#325).
    private let testSignIn: TestSignIn?
    /// Who "No Channels yet" was last logged for, so it's logged once each time.
    private var emptyLogged: String?

    init() {
        let loaded = SettingsStore.load()
        let service = ChannelAddress.service(override: loaded.service)
        let keys = RadioKeys(store: KeychainRadioKeyStore())
        #if DEBUG
        // CI's new iPhone (#325): the Keychain outlives the app, so a debug build launched with
        // POPSRADIO_TEST_NEW_KEY=1 starts with a new Radio key, as a new iPhone would.
        if ProcessInfo.processInfo.environment["POPSRADIO_TEST_NEW_KEY"] == "1" { _ = try? keys.renew() }
        #endif
        let signer = ServiceSigner(keys: keys, http: URLSessionServiceHTTP())
        settings = loaded
        testTurn = TestTurn.fromEnvironment()
        testSignIn = TestSignIn.fromEnvironment()
        self.service = service
        self.keys = keys
        self.signer = signer
        pairing = PairingModel(signer: signer, service: service)
        signIn = SignInModel(keys: keys)
        signedInAs = SignedInStore.load()
        route = loaded.isComplete ? .byName : .channels
        pairing.onPaired = { [weak self] _ in self?.channelsController?.paired() }
        signIn.onStarted = { [weak self] in self?.pairing.pause(true) }
        // Signed in, the pairing screen stays quiet: it goes, and the key is bound. Otherwise it asks again.
        signIn.onFinished = { [weak self] in if self?.signedInAs == nil { self?.pairing.pause(false) } }
        signIn.onSignedIn = { [weak self] s in self?.signedIn(s) }
        if let name = testSignIn?.name { signIn.name = name }
    }

    /// Signed in for a Person (#325): follow their Channels.
    private func signedIn(_ s: SignedInAs) {
        SignedInStore.save(s)
        signedInAs = s
        let c = pairedChannels()
        c.signedIn = true
        c.paired()
        refresh()
    }

    /// Sign out, asked once in the settings (#325, docs/protocol.md "Signing Out"): off the
    /// Channel, the Transcripts cleared, `POST /radio/sign-out`, a new key, and the pairing screen.
    func signOut() {
        guard signedInAs != nil, let c = channelsController else { return }
        AppLog.line("Signing out")
        signOutProblem = nil
        let was = (try? keys.publicKey()) ?? ""
        talkController?.release()
        if let current { AppLog.line("Leaving #\(current.name)") }
        c.stop()
        playback.stop()
        Task {
            let client = SignInClient(signer: signer, signInURL: SignIn.liveURL)
            switch await client.signOut(service: service) {
            case .signedOut:
                transcriptsController.changedChannel()
                forgetSignIn()
                c.unpair()
                signIn.reset()
                let now = (try? keys.publicKey()) ?? ""
                AppLog.line("Signed out: a new Radio key \(now.prefix(8))… (was \(was.prefix(8))…)")
            case let .problem(why):
                AppLog.line("Sign out: \(why)")
                signOutProblem = "Can't sign out: \(why)"
            }
            if inForeground { c.start() }
            begin() // back on the pairing screen, or on the Channel again if signing out failed
        }
    }

    /// No longer signed in: removed, unknown to the service, or signed out. It never signs in
    /// again by itself.
    private func forgetSignIn() {
        guard signedInAs != nil else { return }
        SignedInStore.save(nil)
        signedInAs = nil
    }

    /// The Channel's name to show.
    var channel: String { route == .byName ? settings.channel : current?.name ?? "" }

    func enteredForeground() {
        inForeground = true
        do { try MicrophoneCapture.activateSession() } catch { NSLog("PopsRadio: no audio session: %@", "\(error)") }
        begin()
        testTurn?.beginOffline(press: { [weak self] in self?.press() }, release: { [weak self] in self?.release() })
        testSignIn?.beginSignIn { [weak self] in
            guard let self, self.route == .pairing else { return }
            self.signIn.signIn()
        }
    }

    func leftForeground() {
        inForeground = false
        talkController?.release()
        session?.stop()
        channelsController?.stop()
        playback.stop()
        refresh()
    }

    /// New settings: save them, leave the Channel, and join again with them.
    func update(_ new: RadioSettings) {
        SettingsStore.save(new)
        if new.channel != settings.channel || new.service != settings.service { transcriptsController.changedChannel() }
        settings = new
        talkController?.release()
        session?.stop()
        session = nil
        talkController = nil
        if new.isComplete {
            channelsController?.stop()
            channelsController = nil
            route = .byName
        } else if route == .byName {
            route = .channels
        }
        begin()
    }

    /// The talk button went down.
    func press() {
        if testTurn == nil { MicrophoneCapture.askForPermission() }
        // While the Account is closed, a press buzzes (no connection) and checks again, at most once a minute.
        if route == .channels { channelsController?.pressed() }
        if let talkController {
            talkController.press()
        } else if state == .closed {
            playback.play(.noLink) // closed before any Channel was joined: the same buzz, no connection
        }
    }

    /// The talk button came up.
    func release() {
        talkController?.release()
    }

    /// The Private chip was tapped: ask for the other mode, with no confirm. The chip changes
    /// when the service's `private` comes back.
    func togglePrivate() {
        guard let session, session.state == .onChannel else { return }
        _ = session.send(transcriptsController.mode.tap)
    }

    /// A swipe across the state area: the next Channel (1) or the one before (-1) in the
    /// Portal's order (#294). Not while the button is held.
    func swipe(by: Int) {
        guard talk == nil else { return }
        channelsController?.swipe(by: by)
    }

    /// A Channel chosen from the whole list. Not while the button is held.
    func choose(_ ref: String) {
        guard talk == nil else { return }
        channelsController?.choose(ref)
    }

    private func begin() {
        guard inForeground else { return refresh() }
        if settings.isComplete {
            if session == nil { wire(ChannelSession(address: settings.address, connector: URLSessionWebSocketConnector(), clock: DispatchSessionClock())) }
            session?.start()
        } else {
            pairedChannels().start()
        }
        do {
            try playback.start()
        } catch {
            AppLog.line("Audio: no output: \(error.localizedDescription)")
        }
        refresh()
    }

    /// The paired iPhone's ChannelsController, made the first time it's needed.
    private func pairedChannels() -> ChannelsController {
        if let c = channelsController { return c }
        let c = ChannelsController(signer: signer, service: service, token: settings.token,
                                   connector: URLSessionWebSocketConnector(), clock: DispatchSessionClock(),
                                   remembered: SettingsStore.lastChannel())
        c.onSession = { [weak self] s in self?.wire(s) }
        c.onChosen = { ref in SettingsStore.saveLastChannel(ref) }
        c.signedIn = signedInAs != nil
        c.onUnpaired = { [weak self] in
            if self?.signedInAs != nil { AppLog.line("Not signed in any more") }
            self?.forgetSignIn()
            self?.pairing.pause(false)
            self?.pairing.unpaired()
        }
        c.onChange = { [weak self] in self?.refresh() }
        channelsController = c
        return c
    }

    /// A new session: the Floor and playback on it, in place of any before (one connection is one Channel).
    private func wire(_ s: ChannelSession) {
        if session != nil {
            talkController?.release()
            playback.reset()
        }
        let now = { ProcessInfo.processInfo.systemUptime }
        let capture: AudioCapture = testTurn == nil
            ? MicrophoneCapture()
            : ToneCapture(clock: DispatchSessionClock(), now: now) // the simulator has no microphone
        let t = TalkController(capture: capture, sink: s, now: now, sendCodec: settings.sendCodec)
        t.onLog = { NSLog("PopsRadio: %@", $0) }
        // The chirp, the busy tone and the buzz (#302), mixed over whatever plays. Under Apple's
        // Push to Talk (#310), `soundsUnderPushToTalk` will skip the chirp.
        t.onSound = { [weak self] sound in MainActor.assumeIsolated { self?.playback.play(sound) } }
        // Transcripts for this Channel (#304): by reference, signed, on a paired iPhone;
        // TEMPORARY(hack day): by Channel name with the shared test token otherwise.
        let token = settings.token.isEmpty ? nil : settings.token
        let channel: TranscriptsChannel = s.ref.map { .reference($0) } ?? .name(settings.channel)
        if channel != transcriptsChannel {
            if transcriptsChannel != nil { transcriptsController.changedChannel() }
            transcriptsChannel = channel
        }
        if case .reference = channel {
            transcriptsController.service = TranscriptsService(service: service, channel: channel, token: token, signer: signer)
        } else {
            transcriptsController.service = TranscriptsService(service: settings.address.base, channel: channel,
                                                               token: token, http: URLSessionServiceHTTP())
        }
        t.onTurnStarted = { [weak self] in MainActor.assumeIsolated { self?.transcriptsController.turnStarted() } }
        t.onTurn = { [weak self] turn in MainActor.assumeIsolated { _ = self?.transcriptsController.turnEnded(turn) } }
        // The connector, the clocks and the capture all deliver on the main queue.
        t.onChange = { [weak self] in MainActor.assumeIsolated { self?.refresh() } }
        s.onChange = { [weak self, weak s, weak t] in
            MainActor.assumeIsolated {
                if let s { t?.linkChanged(up: s.state == .onChannel) }
                self?.refresh()
            }
        }
        s.onMessage = { [weak self, weak t] message in
            MainActor.assumeIsolated {
                t?.heard(message)
                self?.playback.heard(message)
                self?.transcriptsController.heard(message)
                self?.channelModeHeard(message)
                if case .joined = message {
                    self?.joined()
                    if self?.signedInAs != nil {
                        self?.testSignIn?.beginSignOut { step in self?.testSignOutStep = step }
                    }
                    self?.testTurn?.begin(press: { self?.press() }, release: { self?.release() },
                                          togglePrivate: { self?.togglePrivate() })
                }
            }
        }
        s.onFrame = { [weak self] frame in MainActor.assumeIsolated { self?.playback.heard(frame) } }
        session = s
        talkController = t
    }

    private func joined() {
        #if DEBUG
        // CI follows a paired iPhone's joins from here (#308).
        if route == .channels, let current {
            AppLog.line("CHANNELS joined #\(current.name) (\(current.ref)) of \(channels.map { "#\($0.name)" }.joined(separator: ", "))")
        }
        #endif
    }

    /// The list has been scrolled to its end: fetch the Transcripts before the oldest.
    func loadOlderTranscripts() {
        guard state != .closed else { return } // no request sooner than the closed Account's wait
        transcriptsController.loadOlder()
    }

    /// On joining, say the mode for the log; on a flip, chime and show who for 5 s.
    private func channelModeHeard(_ message: ServiceMessage) {
        switch message {
        case .joined(let j):
            AppLog.line("Private: \(j.isPrivate ? "on" : "off") on joining")
        case .privateMode(let on, _, _):
            playback.play(Chime.samples(private: on))
            ScreenAwake.brighten() // a dimmed screen brightens for the change
            if let line = transcriptsController.privateLine() { AppLog.line(line) }
            DispatchQueue.main.asyncAfter(deadline: .now() + ChannelMode.lineSeconds + 0.05) { [weak self] in
                MainActor.assumeIsolated { self?.refresh() }
            }
        default:
            return
        }
        refresh()
    }

    private func makeTranscripts() -> TranscriptsController {
        // Sending a Turn's words finishes even if the app leaves the front as it goes.
        let c = TranscriptsController(keepAlive: { BackgroundWork.begin($0) })
        c.onLog = { AppLog.line($0) }
        c.onChange = { [weak self] in self?.refresh() }
        // A 423 from /transcribe or /transcripts: CLOSED, as from the Channel list (#450).
        c.onAccountClosed = { [weak self] wait in
            guard let self, self.route == .channels else { return }
            self.channelsController?.accountClosed(wait: wait)
        }
        return c
    }

    private func makePlayback() -> Playback {
        let p = Playback(output: SpeakerOutput(), deliver: { work in DispatchQueue.main.async(execute: work) })
        p.onChange = { [weak self] in MainActor.assumeIsolated { self?.refresh() } }
        p.onTurnStarted = { [weak self] talker in
            MainActor.assumeIsolated { AppLog.line("Turn playing: \(self?.name(of: talker) ?? "Someone")") }
        }
        p.onTurnFinished = { report in AppLog.line(report.logLine) }
        // Every Radio sound as it starts to play, the Floor's and each heard Turn's (#302).
        p.onSound = { sound in AppLog.line("Sound: \(sound.name)") }
        return p
    }

    /// The last name this Radio saw for the Talker with this sender id, "Someone" only if it never saw one.
    private func name(of talker: UInt16) -> String {
        session?.name(of: talker) ?? "Someone"
    }

    private func refresh() {
        if let c = channelsController, !settings.isComplete {
            if c.session == nil { session = nil; talkController = nil }
            let before = (channels, current)
            channels = c.list?.list ?? []
            current = c.current
            listProblem = c.problem
            switch c.state {
            case .pairing: route = .pairing
            case .empty: route = .empty
            default: route = .channels
            }
            if route == .empty, let s = signedInAs {
                if emptyLogged != s.person { AppLog.line("No Channels yet: \(SignIn.emptyLine(s))") }
                emptyLogged = s.person
            } else {
                emptyLogged = nil
            }
            #if DEBUG
            if before.0 != channels || before.1 != current {
                AppLog.line("CHANNELS list \(channels.map { "#\($0.name)" }.joined(separator: ", ")); on \(current.map { "#\($0.name)" } ?? "none")")
            }
            #endif
        }
        // A paired iPhone's closed Account (#450): CLOSED, with its Channel kept, while it checks again.
        let accountClosed = route == .channels && channelsController?.state == .closed
        screen = accountClosed ? .closed(.accountClosed) : session?.screen ?? .connecting
        members = session?.members ?? []
        talk = talkController?.screen
        listeningTo = screen == .ready ? playback.talker.map(name(of:)) : nil
        let shown = testState ?? RadioState.of(channel: screen, talk: talk, listeningTo: listeningTo)
        if shown != state { AppLog.line("Screen: \(shown.look.word)\(testState == nil ? "" : " (test)")") }
        state = shown
        ScreenAwake.keepOn(shown.keepsScreenOn)
        transcripts = transcriptsController.list.map { t in
            TranscriptRow(id: t.at.map { "\($0)" } ?? "\(t.who)-\(t.spurt)", name: t.name ?? name(of: t.who),
                          time: transcriptsController.said(t), text: t.text.isEmpty ? "(nothing heard)" : t.text)
        }
        let line = transcriptsController.pausedLine()
        if line != pausedLine, let line { AppLog.line(line) }
        pausedLine = line
        let closed = shown == .closed ? AccountClosed.line : nil
        if closed != closedLine, let closed { AppLog.line("CLOSED: \(closed)") }
        closedLine = closed
        isPrivate = transcriptsController.isPrivate
        privateChip = transcriptsController.chip
        privateLine = transcriptsController.privateLine()
    }
}

/// One Transcript as the screen shows it.
struct TranscriptRow: Identifiable, Equatable {
    let id: String
    /// The Talker's name at the time.
    let name: String
    /// "7:51", "Yesterday 7:51", "Tue 3 Dec 7:51".
    let time: String?
    let text: String
}
