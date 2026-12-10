import Foundation

/// The sign-in and sign-out a debug build takes by itself, for CI (#325), which can't tap:
///
/// - POPSRADIO_TEST_SIGN_IN=<seconds>: taps Sign in that long after the app starts, if the
///   pairing screen is up. With POPSRADIO_TEST_WEB_AUTH=direct the browser sheet is played
///   (`DirectWebAuthenticator`); POPSRADIO_SIGN_IN points it at CI's Access stand-in.
/// - POPSRADIO_TEST_SIGN_IN_NAME=<name>: the name typed before it.
/// - POPSRADIO_TEST_SIGN_OUT=<seconds>: that long after a signed-in iPhone first joins, opens the
///   settings; 3 s on, taps Sign out, which asks; 3 s on, confirms it.
@MainActor
final class TestSignIn {
    let signIn: Double?
    let name: String?
    let signOut: Double?
    private var signedIn = false
    private var signedOut = false

    /// Seconds between the sign-out's steps, for a screenshot of each.
    static let step: Double = 3

    private init(signIn: Double?, name: String?, signOut: Double?) {
        self.signIn = signIn
        self.name = name
        self.signOut = signOut
    }

    static func fromEnvironment() -> TestSignIn? {
        #if DEBUG
        let env = ProcessInfo.processInfo.environment
        func seconds(_ name: String) -> Double? { env[name].flatMap(Double.init).flatMap { $0 > 0 ? $0 : nil } }
        let signIn = seconds("POPSRADIO_TEST_SIGN_IN"), signOut = seconds("POPSRADIO_TEST_SIGN_OUT")
        if signIn != nil || signOut != nil {
            return TestSignIn(signIn: signIn, name: env["POPSRADIO_TEST_SIGN_IN_NAME"], signOut: signOut)
        }
        #endif
        return nil
    }

    func beginSignIn(_ tap: @escaping @MainActor () -> Void) {
        guard let signIn, !signedIn else { return }
        signedIn = true
        DispatchQueue.main.asyncAfter(deadline: .now() + signIn) {
            MainActor.assumeIsolated {
                AppLog.line("test: tapping Sign in")
                tap()
            }
        }
    }

    /// `step` is told 1 (open the settings), 2 (tap Sign out) and 3 (confirm it), in turn.
    func beginSignOut(_ step: @escaping @MainActor (Int) -> Void) {
        guard let signOut, !signedOut else { return }
        signedOut = true
        for n in 1...3 {
            DispatchQueue.main.asyncAfter(deadline: .now() + signOut + Double(n - 1) * Self.step) {
                MainActor.assumeIsolated {
                    AppLog.line("test: sign out, step \(n)")
                    step(n)
                }
            }
        }
    }
}
