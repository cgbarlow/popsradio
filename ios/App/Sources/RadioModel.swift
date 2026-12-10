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
    /// READY's line while another Member is open (RFC 0012): "Pop is open", or nil.
    @Published private(set) var openReadyLine: String?
    /// "Pop opened the Channel" or "Pop closed the Channel" for 5 s, or nil.
    @Published private(set) var openLine: String?
    /// This iPhone's PUSH / OPEN switch is at OPEN (#661). It starts at PUSH each launch.
    @Published private(set) var openSwitch = false
    /// The red OPEN band with the Channel's name: open, and not paused.
    @Published private(set) var openBand = false
    /// Open but paused by a 3 s hold of the talk button or 10 quiet minutes: PAUSED.
    @Published private(set) var openPaused = false
    /// When a 3 s hold of the talk button to pause or carry on began, while it fills (#730), or nil.
    @Published private(set) var openHoldStart: Date?
    /// What open mode last said aloud, shown with it for 5 s, or a tap's hint, shown for 3 s.
    @Published private(set) var openSaid: String?
    @Published private(set) var settings: RadioSettings
    /// The Floor's screen over READY while talking (#300), or nil for the Channel's own.
    @Published private(set) var talk: TalkScreen?
    /// The Talker's name while someone else's Turn is heard: LISTENING (#301).
    @Published private(set) var listeningTo: String?
    /// What the screen shows, with its colour and word (#302): from the Channel, the Floor and
    /// who is heard, in PopsRadioKit's one place for it.
    @Published private(set) var state: RadioState = .connecting
    /// The Turn's countdown from 10 s left (#697): the figures beside TALKING, or LISTENING's
    /// "Pop · 8 s left". Never a sound. In your turn from the Line, the window's seconds (#698).
    @Published private(set) var countdown: Countdown.Shown?
    /// The Line's line (#698): "You're next", "Next: Bob, Cat", "Bob is waiting", "Your turn: hold
    /// to talk", "Missed your turn", or nil.
    @Published private(set) var lineLine: String?
    /// "Taking turns is now Line up" for 5 s after the setting changed, or nil.
    @Published private(set) var turnsNotice: String?
    /// Waiting in the Line: the talk button reads IN LINE, with "Tap to leave".
    @Published private(set) var inLine = false
    /// The Channel's Taking turns, for the settings, read only.
    @Published private(set) var takingTurns: TakingTurns = .breakIn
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
    /// The Note being written (#610), in the "Write a note" field under the Transcripts.
    @Published var noteDraft = ""
    /// The field is on: on the Channel, and the Account not closed (docs/client-behaviour.md,
    /// "Notes"). Private and Transcripts paused don't turn it off.
    @Published private(set) var canWriteNote = false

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
    private let speech = OpenSpeech()
    /// Counts what `openSaid` has shown, so only the latest is taken away.
    private var openSaidCount = 0
    /// Open mode's and the Line's clock, every 100 ms while the switch is at OPEN or a line goes by itself.
    private var openTicker: Timer?
    private lazy var playback: Playback = makePlayback()
    private lazy var transcriptsController: TranscriptsController = makeTranscripts()
    private lazy var noteSender: NoteSender = makeNoteSender()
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
    /// Debug builds in CI: the countdown's seconds shown on the test state, for its screenshot.
    private let testCountdown = TestTurn.countdownFromEnvironment()
    /// Debug builds in CI: made-up Transcripts and Members on READY, for the crowded screen (#744).
    private let testCrowd = TestTurn.crowdFromEnvironment()
    /// The crowded screen's switch at OPEN, with no Channel service behind it.
    private var crowdOpen = false
    /// The Turn's `limit`, counted by this iPhone's own clock.
    private var turnCountdown = Countdown()
    /// Ticks the countdown while a Turn with a `limit` has time left.
    private var countdownTimer: Timer?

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
        crowdOpen = testCrowd?.open ?? false
        pairing.onPaired = { [weak self] _ in self?.channelsController?.paired() }
        signIn.onStarted = { [weak self] in self?.pairing.pause(true) }
        // Signed in, the pairing screen stays quiet: it goes, and the key is bound. Otherwise it asks again.
        signIn.onFinished = { [weak self] in if self?.signedInAs == nil { self?.pairing.pause(false) } }
        signIn.onSignedIn = { [weak self] s in self?.signedIn(s) }
        if let name = testSignIn?.name { signIn.name = name }
        if testCrowd != nil { refresh() } // shown from the start, in the front or not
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
        talkController?.leftScreen() // OPEN closes, `open` off, before the Channel is left
        if let current { AppLog.line("Leaving #\(current.name)") }
        c.stop()
        playback.stop()
        Task {
            let client = SignInClient(signer: signer, signInURL: SignIn.liveURL)
            switch await client.signOut(service: service) {
            case .signedOut:
                transcriptsController.changedChannel()
                noteSender.changedChannel()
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
        // OPEN closes as the app leaves the screen, `open` off before the Channel is left, and
        // doesn't reopen by itself (RFC 0012's decision 5): there's no capture in the background.
        if talkController?.switchedOpen == true { AppLog.line("Open: the app left the screen") }
        talkController?.leftScreen()
        session?.stop()
        channelsController?.stop()
        playback.stop()
        refresh()
    }

    /// New settings: save them, leave the Channel, and join again with them.
    func update(_ new: RadioSettings) {
        SettingsStore.save(new)
        if new.channel != settings.channel || new.service != settings.service {
            transcriptsController.changedChannel()
            noteSender.changedChannel()
        }
        settings = new
        talkController?.leftScreen()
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

    /// The PUSH / OPEN switch by the talk button (docs/client-behaviour.md, "Open mode").
    func setOpen(_ on: Bool) {
        // The crowded screen's switch moves by itself: no service is there to answer `open`.
        if testCrowd != nil {
            AppLog.line("Open: switch to \(on ? "OPEN" : "PUSH") (crowd)")
            crowdOpen = on
            return refresh()
        }
        guard let talkController else { return }
        if on && testTurn == nil { MicrophoneCapture.askForPermission() }
        AppLog.line("Open: switch to \(on ? "OPEN" : "PUSH")")
        talkController.switchTo(open: on)
        refresh()
    }

    /// What open mode asks to be said: aloud, and on the screen for 5 s.
    private func openTold(_ action: OpenMode.Actions) {
        switch action {
        case .chimeOpen: say("Channel open to \(channel). Everyone on this channel can hear you")
        case .chimeClosed: say("Channel closed")
        case .showPaused: say("Paused. Hold for 3 seconds to carry on")
        // A tap's hints are shown, not said, so the button never seems broken (RFC 0014).
        case .hintOpen: hint("Just talk. Hold for 3 seconds to pause")
        case .hintPaused: hint("Paused. Hold for 3 seconds to carry on")
        case .noReceipt: say("The Channel didn't answer, so it stays closed. Back to push to talk")
        case .noLink: playback.play(.noLink)
        default: break
        }
    }

    private func say(_ text: String) {
        AppLog.line("Said: \(text)")
        // Open mode hears again once the words are out, and 300 ms more.
        speech.say(text) { [weak self] in MainActor.assumeIsolated { self?.talkController?.played() } }
        show(text, for: 5)
    }

    /// A tap's hint: on the screen for 3 s, with no sound.
    private func hint(_ text: String) {
        AppLog.line("Shown: \(text)")
        show(text, for: 3)
    }

    /// Words on the screen for a while.
    private func show(_ text: String, for seconds: Double) {
        openSaid = text
        openSaidCount += 1
        let mine = openSaidCount // the same words again keep their own time
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
            MainActor.assumeIsolated {
                if self?.openSaidCount == mine { self?.openSaid = nil }
            }
        }
    }

    /// Ticks open mode's clock while the switch is at OPEN, and the Line's while one of its lines
    /// goes by itself (your turn's window, "Missed your turn", the setting's change), and stops when
    /// neither is.
    private func keepOpenTicking(_ on: Bool) {
        if on, openTicker == nil {
            openTicker = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.talkController?.tick()
                    self?.showLine()
                }
            }
        } else if !on, let t = openTicker {
            t.invalidate()
            openTicker = nil
        }
    }

    /// The Private chip was tapped: ask for the other mode, with no confirm. The chip changes
    /// when the service's `private` comes back.
    func togglePrivate() {
        guard let session, session.state == .onChannel else { return }
        _ = session.send(transcriptsController.mode.tap)
    }

    /// Return or Send in the note field: send the draft as a Note, and empty the field.
    func sendNote() {
        guard canWriteNote, noteSender.send(noteDraft) else { return }
        noteDraft = ""
    }

    /// A tap on a Note that reads "Not sent": send it again.
    func resendNote(_ id: Int) {
        guard canWriteNote else { return }
        noteSender.resend(id)
    }

    /// A swipe across the state area: the next Channel (1) or the one before (-1) in the
    /// Portal's order (#294). Not while the button is held.
    func swipe(by: Int) {
        // Locked while open, so the microphone can't be moved onto another Channel.
        guard talk == nil, !openSwitch else { return }
        channelsController?.swipe(by: by)
    }

    /// A Channel chosen from the whole list. Not while the button is held.
    func choose(_ ref: String) {
        guard talk == nil, !openSwitch else { return }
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
            talkController?.leftScreen() // one connection is one Channel: OPEN doesn't follow to the next
            playback.reset()
        }
        turnCountdown = Countdown()
        let now = { ProcessInfo.processInfo.systemUptime }
        // The simulator has no microphone. For open mode the tone comes and goes, as speech does.
        let capture: AudioCapture = testTurn == nil
            ? MicrophoneCapture()
            : ToneCapture(clock: DispatchSessionClock(), now: now, pulse: testTurn?.open == nil ? nil : (quiet: 3, on: 2))
        let t = TalkController(capture: capture, sink: s, now: now, sendCodec: settings.sendCodec)
        t.onLog = { NSLog("PopsRadio: %@", $0) }
        t.onOpen = { [weak self] action in MainActor.assumeIsolated { self?.openTold(action) } }
        // The chirp, the busy tone and the buzz (#302), mixed over whatever plays. Under Apple's
        // Push to Talk (#310), `soundsUnderPushToTalk` will skip the chirp. The Line's tick and
        // your turn's two chirps too (#698): once they have played, an open Radio hears again.
        t.onSound = { [weak self] sound in
            MainActor.assumeIsolated {
                self?.playback.play(sound)
                if sound == .chirpTwice {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                        MainActor.assumeIsolated { self?.talkController?.played() }
                    }
                }
            }
        }
        // Transcripts for this Channel (#304): by reference, signed, on a paired iPhone;
        // TEMPORARY(hack day): by Channel name with the shared test token otherwise.
        let token = settings.token.isEmpty ? nil : settings.token
        let channel: TranscriptsChannel = s.ref.map { .reference($0) } ?? .name(settings.channel)
        if channel != transcriptsChannel {
            if transcriptsChannel != nil {
                transcriptsController.changedChannel()
                noteSender.changedChannel()
            }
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
                if s?.state != .onChannel { self?.turnCountdown.linkDown() }
                self?.refresh()
            }
        }
        s.onMessage = { [weak self, weak t] message in
            MainActor.assumeIsolated {
                t?.heard(message)
                // First in the Line as the Turn ends: no roger, so your turn's chirps are heard clearly.
                self?.playback.heard(message, skipRoger: t?.skipsRoger ?? false)
                self?.turnCountdown.heard(message, at: ProcessInfo.processInfo.systemUptime)
                // Its own `note` is the receipt: off the outgoing ones, then into the list.
                self?.noteSender.heard(message)
                self?.transcriptsController.heard(message)
                self?.channelModeHeard(message)
                if case .joined = message {
                    self?.joined()
                    if self?.signedInAs != nil {
                        self?.testSignIn?.beginSignOut { step in self?.testSignOutStep = step }
                    }
                    self?.testTurn?.begin(press: { self?.press() }, release: { self?.release() },
                                          togglePrivate: { self?.togglePrivate() },
                                          setOpen: { self?.setOpen($0) },
                                          note: { text in
                                              self?.noteDraft = text
                                              self?.sendNote()
                                          })
                }
                self?.showCountdown()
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
        // Another Member's Note (docs/client-behaviour.md, "Notes"): the notice tone once, and a
        // dimmed screen brightens, only when READY. Hearing a Turn, talking or waiting, it only shows.
        c.onNote = { [weak self] _ in
            guard let self else { return }
            guard RadioSound.noticePlays(in: self.state) else {
                AppLog.line("Note: no tone, the screen is \(self.state.look.word)")
                return
            }
            self.playback.play(.notice)
            ScreenAwake.brighten()
        }
        // A 423 from /transcribe or /transcripts: CLOSED, as from the Channel list (#450).
        c.onAccountClosed = { [weak self] wait in
            guard let self, self.route == .channels else { return }
            self.channelsController?.accountClosed(wait: wait)
        }
        return c
    }

    /// This Radio's Notes on their way (#610), sent on the Channel's connection.
    private func makeNoteSender() -> NoteSender {
        let n = NoteSender(send: { [weak self] message in self?.session?.send(message) ?? false })
        n.onLog = { AppLog.line($0) }
        n.onChange = { [weak self] in self?.refresh() }
        return n
    }

    private func makePlayback() -> Playback {
        let p = Playback(output: SpeakerOutput(), deliver: { work in DispatchQueue.main.async(execute: work) })
        p.onChange = { [weak self] in MainActor.assumeIsolated { self?.refresh() } }
        p.onTurnStarted = { [weak self] talker in
            MainActor.assumeIsolated { AppLog.line("Turn playing: \(self?.name(of: talker) ?? "Someone")") }
        }
        p.onTurnFinished = { [weak self] report in
            AppLog.line(report.logLine)
            // Open mode hears again once the roger tail has played, and 300 ms more (half duplex).
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { // the roger beep and its tail
                MainActor.assumeIsolated { self?.talkController?.played() }
            }
        }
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
        if let crowd = testCrowd {
            screen = .ready
            members = crowd.members
        }
        // Another Member open (docs/client-behaviour.md, "Open mode"); CI follows it in the log.
        let ready = OpenMembers.readyLine(members, you: session?.you)
        if ready != openReadyLine { AppLog.line("Open: \(ready ?? "nobody")") }
        openReadyLine = ready
        let notice = session?.openLine
        if notice != openLine, let notice { AppLog.line(notice) }
        openLine = notice
        talk = talkController?.screen
        // This iPhone open (#661): the switch, the red band, PAUSED.
        let open = talkController?.open
        openSwitch = talkController?.switchedOpen ?? false
        var band = open?.showing ?? false
        if testCrowd != nil { openSwitch = crowdOpen; band = crowdOpen }
        if band != openBand { AppLog.line(band ? "Open: band OPEN #\(channel)" : "Open: band gone") }
        openBand = band
        openPaused = open?.state == .paused
        // The hold filling (#730): from when it began, so the button can fill smoothly by itself.
        if let fill = talkController?.holdFill {
            if openHoldStart == nil {
                AppLog.line("Open: holding to \(openPaused || !openBand ? "carry on" : "pause")")
                openHoldStart = Date().addingTimeInterval(-fill * Double(OpenMode.holdMs) / 1000)
            }
        } else if openHoldStart != nil {
            openHoldStart = nil
        }
        keepOpenTicking(talkController?.needsTick ?? false)
        listeningTo = screen == .ready ? playback.talker.map(name(of:)) : nil
        let shown = testState ?? RadioState.of(channel: screen, talk: talk, listeningTo: listeningTo)
        if shown != state { AppLog.line("Screen: \(shown.look.word)\(testState == nil ? "" : " (test)")") }
        state = shown
        // Open, the screen stays on: the iPhone locking would take the app off the screen, and close it.
        ScreenAwake.keepOn(shown.keepsScreenOn || openBand)
        // This Radio's own Notes on their way sit on top, greyed, until their receipt (#610).
        let me = session?.you.flatMap { session?.name(of: $0) } ?? settings.name
        transcripts = noteSender.outgoing.map { o in
            TranscriptRow(id: "outgoing-\(o.id)", name: me, time: nil, text: o.text, isNote: true,
                          outgoing: o.id, status: o.state.words)
        } + transcriptsController.list.map { t in
            let id = t.at.map { "\($0)" } ?? "\(t.who)-\(t.spurt.map(String.init) ?? "note")-\(t.text.hashValue)"
            return TranscriptRow(id: id, name: t.name ?? name(of: t.who), time: transcriptsController.said(t),
                                 text: t.text.isEmpty && !t.isNote ? "(nothing heard)" : t.text, isNote: t.isNote)
        } + (testCrowd?.transcripts ?? [])
        let canWrite = session?.state == .onChannel && shown != .closed
        if canWrite != canWriteNote { AppLog.line("Note field: \(canWrite ? "on" : "off")") }
        canWriteNote = canWrite
        let line = transcriptsController.pausedLine()
        if line != pausedLine, let line { AppLog.line(line) }
        pausedLine = line
        let closed = shown == .closed ? AccountClosed.line : nil
        if closed != closedLine, let closed { AppLog.line("CLOSED: \(closed)") }
        closedLine = closed
        isPrivate = transcriptsController.isPrivate
        privateChip = transcriptsController.chip
        privateLine = transcriptsController.privateLine()
        showLine()
    }

    /// The Line's lines (docs/client-behaviour.md, "Taking turns"), the talk button's IN LINE, and
    /// the countdown, which shows your turn's window. CI follows them in the log.
    private func showLine() {
        let t = talkController
        let line = t?.lineShown { [weak self] id in self?.session?.name(of: id) }
        if line != lineLine { AppLog.line("Line: \(line ?? "none")") }
        lineLine = line
        let notice = t?.turnsNotice
        if notice != turnsNotice, let notice { AppLog.line(notice) }
        turnsNotice = notice
        let waiting = t?.inLine ?? false
        if waiting != inLine { AppLog.line("Button: \(waiting ? "IN LINE" : "back")") }
        inLine = waiting
        takingTurns = t?.line.turns ?? takingTurns
        keepOpenTicking(t?.needsTick ?? false)
        showCountdown()
    }

    /// The countdown for the screen now (docs/client-behaviour.md, "The countdown"), ticking
    /// while a Turn with a `limit` has time left. The service's `end` is what ends the Turn.
    private func showCountdown() {
        let now = ProcessInfo.processInfo.systemUptime
        let shown: Countdown.Shown?
        if let seconds = testCountdown {
            switch state {
            case .talking: shown = .figures(seconds)
            case .listening(let talker): shown = .line(Countdown.line(talker, seconds: seconds))
            default: shown = nil
            }
        } else if let seconds = talkController?.yourTurnSeconds, state == .talking {
            shown = .figures(seconds) // your turn from the Line: the window's seconds (#698)
        } else {
            shown = turnCountdown.shown(in: state, members: members, at: now)
        }
        if shown != countdown {
            switch shown {
            case .figures(let n)?: AppLog.line("Countdown: TALKING \(n)")
            case .line(let line)?: AppLog.line("Countdown: \(line)")
            case nil: AppLog.line("Countdown: none")
            }
            countdown = shown
        }
        let ticking = testCountdown == nil && turnCountdown.counting(at: now)
        if ticking, countdownTimer == nil {
            countdownTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.showCountdown() }
            }
        } else if !ticking, let timer = countdownTimer {
            timer.invalidate()
            countdownTimer = nil
        }
    }
}

/// One Transcript or Note as the screen shows it.
struct TranscriptRow: Identifiable, Equatable {
    let id: String
    /// The Talker's, or the Note's sender's, name at the time.
    let name: String
    /// "7:51", "Yesterday 7:51", "Tue 3 Dec 7:51".
    let time: String?
    let text: String
    /// A typed Note: shown as "✎ Bob: On my way".
    let isNote: Bool
    /// This Radio's own Note on its way: its id in `NoteSender`, for a tap to send it again.
    var outgoing: Int? = nil
    /// "Sending…" or "Not sent" under an outgoing Note, greyed; nil once it has its receipt.
    var status: String? = nil
}
