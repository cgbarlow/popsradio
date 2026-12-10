import Foundation
import AuthenticationServices
import UIKit
import PopsRadioKit

/// The Sign in beside the pairing screen, for SwiftUI (#325): PopsRadioKit's SignInController,
/// with the provider's sign-in in `ASWebAuthenticationSession`. Pairing stays the default; this
/// is only ever started by the person tapping Sign in.
@MainActor
final class SignInModel: ObservableObject {
    @Published private(set) var state: SignInController.State = .idle
    /// The name asked for: empty, and the service chooses one from the Person's name and "iPhone".
    @Published var name = ""

    /// Signed in: the Radio follows the Person now.
    var onSignedIn: ((SignedInAs) -> Void)?
    /// The person started a sign-in: the pairing screen stops asking meanwhile.
    var onStarted: (() -> Void)?
    /// The sign-in is no longer working: signed in, choosing, refused or closed.
    var onFinished: (() -> Void)?

    private let controller: SignInController

    /// `keys` is the Radio key the pairing screen and the Channel list use.
    init(keys: RadioKeys) {
        let signInURL = SignInModel.signInURL()
        // The sign-in follows no redirect: the provider's redirect means "not signed in there". So it has its
        // own ServiceSigner over the same RadioKeys: the key is shared, and its clock is learned afresh
        // (a 401 Clock is tried once more with the service's Date).
        let http = URLSessionServiceHTTP.notFollowingRedirects()
        controller = SignInController(http: http, signer: ServiceSigner(keys: keys, http: http), signInURL: signInURL,
                                      web: SignInModel.web(), clients: OAuthClients())
        controller.onChange = { [weak self] in self?.refresh() }
        controller.onLog = { AppLog.line($0) }
        controller.onSignedIn = { [weak self] s in self?.onSignedIn?(s) }
    }

    func signIn() {
        onStarted?()
        Task { await controller.signIn(name: name) }
    }

    func choose(_ account: SignInAccount) {
        onStarted?()
        Task { await controller.choose(account) }
    }

    /// Back to Sign in, after signing out: any token held is given back.
    func reset() {
        Task { await controller.reset() }
    }

    private func refresh() {
        let was = state
        state = controller.state
        if was == .working && state != .working { onFinished?() }
    }

    /// The live sign-in URL; a debug build takes POPSRADIO_SIGN_IN, on this machine only (CI's
    /// Access stand-in, android/ci/play-access.mjs).
    private static func signInURL() -> String {
        #if DEBUG
        return SignIn.url(override: ProcessInfo.processInfo.environment["POPSRADIO_SIGN_IN"])
        #else
        return SignIn.liveURL
        #endif
    }

    private static func web() -> WebAuthenticator {
        #if DEBUG
        // CI can't tap through the system's browser sheet: with POPSRADIO_TEST_WEB_AUTH=direct, a
        // debug build follows the authorize URL's redirect itself, as the sheet would with the
        // Person already signed in at the provider. Everything else in the sign-in is the real flow.
        if ProcessInfo.processInfo.environment["POPSRADIO_TEST_WEB_AUTH"] == "direct" { return DirectWebAuthenticator() }
        #endif
        return SystemWebAuthenticator()
    }
}

/// The provider's sign-in in the system's browser sheet. Ephemeral: it shares no cookies with
/// Safari and keeps none, so the next person on this iPhone doesn't sign in as the last one.
final class SystemWebAuthenticator: NSObject, WebAuthenticator, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?
    /// The window the sheet is shown over, found on the main actor before the sheet starts.
    private var anchor: ASPresentationAnchor?

    @MainActor
    func authenticate(_ url: URL, callbackScheme: String) async throws -> URL {
        anchor = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
            .first(where: \.isKeyWindow) ?? UIWindow()
        defer { session = nil }
        return try await withCheckedThrowingContinuation { (c: CheckedContinuation<URL, Error>) in
            let s = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme) { back, error in
                if let back {
                    c.resume(returning: back)
                } else if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin {
                    c.resume(throwing: WebAuthCancelled())
                } else {
                    c.resume(throwing: SignInFailure("the browser sheet: \(error?.localizedDescription ?? "no answer")"))
                }
            }
            s.presentationContextProvider = self
            s.prefersEphemeralWebBrowserSession = true
            session = s
            // If it doesn't start, its completion never runs.
            if !s.start() { c.resume(throwing: SignInFailure("the browser sheet didn't open")) }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        guard let anchor else { preconditionFailure("the sheet asked for its window before authenticate set it") }
        return anchor
    }
}

#if DEBUG
/// CI's stand-in for the browser sheet: one GET of the authorize URL, not following its
/// redirect, which is the provider sending the app back with a code.
final class DirectWebAuthenticator: WebAuthenticator {
    @MainActor
    func authenticate(_ url: URL, callbackScheme: String) async throws -> URL {
        AppLog.line("Sign in: the browser sheet, played (POPSRADIO_TEST_WEB_AUTH)")
        let a = try await URLSessionServiceHTTP.notFollowingRedirects().send(HTTPRequest(method: "GET", url: url.absoluteString))
        guard (300...399).contains(a.status), let to = a.headers["location"], let back = URL(string: to),
              back.scheme == callbackScheme else {
            throw SignInFailure("the provider didn't send the app back (HTTP \(a.status))")
        }
        return back
    }
}
#endif

/// The app's registered `client_id`, by authorization server, so it registers once (#319: Access
/// takes dynamic registrations from an app). Not a secret: a public client has none.
final class OAuthClients: OAuthClientStore {
    private let defaults = UserDefaults.standard

    func clientId(for authorize: String) -> String? {
        defaults.string(forKey: "oauthClient " + authorize)
    }

    func keep(_ clientId: String, for authorize: String) {
        defaults.set(clientId, forKey: "oauthClient " + authorize)
    }

    func forget(for authorize: String) {
        defaults.removeObject(forKey: "oauthClient " + authorize)
    }
}

/// Who the Radio follows while it's signed in (#325), in the app's storage: no token, only the
/// Person's email, the Account and the Radio's name, to show.
enum SignedInStore {
    private static let key = "signedInAs"

    static func load() -> SignedInAs? {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(SignedInAs.self, from: $0) }
    }

    static func save(_ s: SignedInAs?) {
        if let s, let data = try? JSONEncoder().encode(s) {
            UserDefaults.standard.set(data, forKey: key)
        } else {
            UserDefaults.standard.removeObject(forKey: key)
        }
    }
}
