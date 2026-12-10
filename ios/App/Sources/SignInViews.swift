import SwiftUI
import PopsRadioKit

/// Beneath the Pairing code (#325, docs/client-behaviour.md "Signing in"): "Or sign in, if an
/// Admin has added you", an optional name, and Sign in. A choose shows the Accounts as a plain
/// list; a refusal shows its words, in the site's voice.
struct SignInSection: View {
    @ObservedObject var signIn: SignInModel

    var body: some View {
        VStack(spacing: 10) {
            Text(SignIn.orSignIn)
                .font(.subheadline)
                .foregroundStyle(.white.opacity(0.8))
                .multilineTextAlignment(.center)
                .accessibilityIdentifier("or-sign-in")
            switch signIn.state {
            case let .choose(accounts):
                Text("Which Account?").font(.headline)
                ForEach(accounts, id: \.id) { account in
                    Button(account.name) { signIn.choose(account) }
                        .buttonStyle(.bordered)
                        .tint(.white)
                }
            case .working:
                ProgressView().tint(.white)
                Text("Signing in…").font(.footnote).foregroundStyle(.white.opacity(0.7))
            case .idle, .problem, .signedIn:
                HStack(spacing: 8) {
                    TextField("", text: $signIn.name, prompt: Text("Name for this Radio (optional)").foregroundColor(.white.opacity(0.5)))
                        .textInputAutocapitalization(.words)
                        .autocorrectionDisabled()
                        .padding(.horizontal, 10)
                        .frame(height: 40)
                        .background(Color.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 8))
                        .accessibilityLabel("Name for this Radio, optional")
                    Button("Sign in") { signIn.signIn() }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(hex: 0x1F7A3A))
                        .accessibilityIdentifier("sign-in")
                }
                if case let .problem(words) = signIn.state {
                    Text(words)
                        .font(.footnote)
                        .multilineTextAlignment(.center)
                        .accessibilityIdentifier("sign-in-problem")
                }
            }
        }
    }
}

/// Signed in, and the Person has no Channels yet (#325, docs/protocol.md "Following a Person"):
/// "Signed in as pat@example.com. Ask an Admin to give you Channels", and never a Pairing code.
/// The settings still have Sign out.
struct SignedInEmptyView: View {
    @ObservedObject var radio: RadioModel
    @State private var showingSettings = false

    var body: some View {
        ZStack {
            Color(hex: 0x222222).ignoresSafeArea()
            VStack(spacing: 20) {
                HStack {
                    Text(Radio.name).font(.title2.bold())
                    Spacer()
                    Button { showingSettings = true } label: {
                        Image(systemName: "gearshape").font(.title2)
                    }
                    .accessibilityLabel("Settings")
                }
                Spacer()
                Text(radio.signedInAs.map(SignIn.emptyLine) ?? "")
                    .font(.title3.bold())
                    .multilineTextAlignment(.center)
                    .accessibilityIdentifier("signed-in-empty")
                Spacer()
            }
            .foregroundStyle(.white)
            .padding()
        }
        .sheet(isPresented: $showingSettings) {
            SettingsView(settings: radio.settings, radio: radio) { radio.update($0) }
        }
    }
}

/// In the settings while signed in: "Signed in as pat@example.com, in The Barlows" and Sign out,
/// which asks once ("This Radio will leave all your Channels").
struct SignedInSettingsSection: View {
    @ObservedObject var radio: RadioModel
    @State private var asking = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        if let s = radio.signedInAs {
            Section {
                Text(SignIn.signedInLine(s))
                    .accessibilityIdentifier("signed-in-line")
                Button("Sign out", role: .destructive) { asking = true }
                    .accessibilityIdentifier("sign-out")
                if let problem = radio.signOutProblem {
                    Text(problem).font(.footnote).foregroundStyle(.secondary)
                }
            } header: {
                Text("Signed in")
            }
            .confirmationDialog(SignIn.signOutAsk, isPresented: $asking, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) { signOut() }
                Button("Cancel", role: .cancel) {}
            }
            .onChange(of: radio.testSignOutStep) { _, step in
                if step == 2 { asking = true }
                if step == 3 { signOut() }
            }
        }
    }

    private func signOut() {
        asking = false
        radio.signOut()
        dismiss()
    }
}
