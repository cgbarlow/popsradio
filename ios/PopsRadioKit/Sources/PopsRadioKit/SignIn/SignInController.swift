import Foundation

/// Opens the provider's sign-in in the system's browser sheet and brings back the URL it sent
/// the app back to: `ASWebAuthenticationSession` in the app, a fake in tests.
public protocol WebAuthenticator: AnyObject {
    /// Opens `url` and gives the URL with `callbackScheme` that ends it. Throws
    /// `WebAuthCancelled` if the person closed the sheet.
    @MainActor func authenticate(_ url: URL, callbackScheme: String) async throws -> URL
}

/// The person closed the browser sheet: no sign-in, and nothing to say about it.
public struct WebAuthCancelled: Error, Equatable {
    public init() {}
}

/// Where the app keeps its registered `client_id`, by authorization server, so it registers
/// once. `UserDefaults` in the app, memory in tests.
public protocol OAuthClientStore: AnyObject {
    func clientId(for authorize: String) -> String?
    func keep(_ clientId: String, for authorize: String)
    /// A kept client the provider may no longer know: the next sign-in registers again.
    func forget(for authorize: String)
}

/// The Sign in beside the pairing screen (#325, RFC 0006): the whole sign-in, from the button
/// to signed in, as docs/protocol.md "Signing In" and docs/client-behaviour.md "Signing in"
/// say, and as talk.html and the Android phone do it.
///
/// 1. Finds the provider from the sign-in URL's 401, registers once as a public client, and
///    opens the authorization-code flow with PKCE S256 in the browser sheet (`ManagedOAuth`).
/// 2. Swaps the code for a token, and sends the signed `POST /radio/sign-in` with it as
///    `Authorization: Bearer` (`SignInClient`), waiting out a short 429 once.
/// 3. **Signed in:** `onSignedIn`, and the token is revoked. **Choose:** the Accounts, with the
///    token held in memory for at most 10 minutes for `choose(_:)`. **A refusal:** its words;
///    the token is held the same way, so another name needs no second trip to the browser.
///
/// It never stores the token, and never asks for a refresh token. It never signs in by itself:
/// only `signIn(name:)` starts it, so a Radio an Admin removed doesn't come straight back.
@MainActor
public final class SignInController {
    public enum State: Equatable, Sendable {
        case idle
        /// Finding the provider, in the browser sheet, or signing in.
        case working
        /// The Person's Accounts, to choose one.
        case choose([SignInAccount])
        /// The sign-in's words for the screen, and Sign in again.
        case problem(String)
        case signedIn(SignedInAs)
    }

    public private(set) var state: State = .idle
    /// Called on every change to `state`.
    public var onChange: (() -> Void)?
    /// Signed in: the Radio follows the Person now.
    public var onSignedIn: ((SignedInAs) -> Void)?
    /// A line for the log, never with a token, code or verifier in it.
    public var onLog: ((String) -> Void)?

    private let oauth: ManagedOAuth
    private let client: SignInClient
    private let web: WebAuthenticator
    private let clients: OAuthClientStore
    private let signInURL: String
    private let now: () -> Date
    private let sleep: @Sendable (Double) async -> Void

    /// A token held for another try (a choose, or another name), in memory only.
    private struct Held {
        let token: String
        let server: ManagedOAuth.Server
        let clientId: String
        let at: Date
    }
    private var held: Held?
    /// The name asked for with the last try, for a choose.
    private var name: String?

    /// - Parameters:
    ///   - http: for the provider: must not follow redirects.
    ///   - signer: signs `/radio/sign-in` with the Radio key, through a `ServiceHTTP` that doesn't follow redirects.
    public init(http: ServiceHTTP, signer: ServiceSigner, signInURL: String, web: WebAuthenticator,
                clients: OAuthClientStore, model: String = "iPhone", now: @escaping () -> Date = Date.init,
                sleep: @escaping @Sendable (Double) async -> Void = { try? await Task.sleep(nanoseconds: UInt64($0 * 1e9)) }) {
        oauth = ManagedOAuth(http: http)
        client = SignInClient(signer: signer, signInURL: signInURL, model: model)
        self.web = web
        self.clients = clients
        self.signInURL = signInURL
        self.now = now
        self.sleep = sleep
    }

    /// Sign in was tapped, asking for `name` (nil or empty: the service chooses one). With a
    /// token still held from a try a moment ago, it tries again with that; otherwise it goes
    /// to the provider.
    public func signIn(name: String?) async {
        guard state != .working else { return }
        self.name = name
        set(.working)
        if let h = fresh() {
            let next = await SignIn.step(account: nil, tryIt: { await self.client.signIn(bearer: h.token, account: $0, name: name) },
                                         sleep: sleep)
            if case .problem(SignIn.didntGoThrough, _) = next {
                await spend() // the provider no longer takes it: a new sign-in
            } else {
                return await finish(next)
            }
        }
        let token: String, server: ManagedOAuth.Server, clientId: String
        do {
            (token, server, clientId) = try await provider()
        } catch is WebAuthCancelled {
            log("Sign in: closed before it finished")
            return set(.idle)
        } catch let f as SignInFailure {
            log("Sign in: \(f.why)")
            return set(.problem("Can't sign in: \(f.why)"))
        } catch {
            log("Sign in: \(error)")
            return set(.problem(SignIn.didntGoThrough))
        }
        held = Held(token: token, server: server, clientId: clientId, at: now())
        let next = await SignIn.step(account: nil, tryIt: { await self.client.signIn(bearer: token, account: $0, name: name) },
                                     sleep: sleep)
        await finish(next)
    }

    /// An Account was chosen from a `choose`: sign in to it with the token held.
    public func choose(_ account: SignInAccount) async {
        guard case .choose = state else { return }
        guard let h = fresh() else {
            await spend()
            return await signIn(name: name)
        }
        set(.working)
        let next = await SignIn.step(account: account.id, tryIt: { await self.client.signIn(bearer: h.token, account: $0, name: self.name) },
                                     sleep: sleep)
        await finish(next)
    }

    /// Back to the pairing screen's Sign in: gives back any token held.
    public func reset() async {
        await spend()
        set(.idle)
    }

    // MARK: - Inside

    /// Discovery, registration once, the browser sheet with PKCE, and the code for a token.
    private func provider() async throws -> (String, ManagedOAuth.Server, String) {
        log("Sign in: to the provider for \(signInURL)")
        let server = try await oauth.discover(signInURL)
        if let kept = clients.clientId(for: server.authorize) {
            do {
                return try await authorize(server, clientId: kept)
            } catch {
                // Access may have dropped the registration, and then shows its error in the
                // sheet, which the person closes: register again next time rather than for ever.
                clients.forget(for: server.authorize)
                throw error
            }
        }
        let clientId = try await oauth.register(server)
        clients.keep(clientId, for: server.authorize)
        log("Sign in: registered the app")
        return try await authorize(server, clientId: clientId)
    }

    /// The browser sheet with PKCE S256 and a new `state`, and the code swapped for a token.
    private func authorize(_ server: ManagedOAuth.Server, clientId: String) async throws -> (String, ManagedOAuth.Server, String) {
        let verifier = PKCE.verifier(), state = PKCE.state()
        let url = ManagedOAuth.authorizeURL(server, clientId: clientId, challenge: PKCE.challenge(verifier), state: state)
        guard let open = URL(string: url) else { throw SignInFailure("a bad authorization URL") }
        let back = try await web.authenticate(open, callbackScheme: ManagedOAuth.callbackScheme)
        switch ManagedOAuth.callback(back.absoluteString, expected: state) {
        case let .code(code)?:
            let token = try await oauth.exchange(server, clientId: clientId, code: code, verifier: verifier)
            log("Sign in: the provider gave a token")
            return (token, server, clientId)
        case let .refused(why)?:
            throw SignInFailure("the provider said \(why)")
        case nil:
            throw SignInFailure("the provider sent the app somewhere else")
        }
    }

    private func finish(_ next: SignIn.Next) async {
        switch next {
        case let .signedIn(s):
            await spend()
            log("Signed in as \(s.person), in \(s.account.name), as \(s.radio)")
            onSignedIn?(s)
            set(.signedIn(s))
        case let .choose(accounts):
            log("Sign in: choose one of \(accounts.count) Accounts")
            set(.choose(accounts))
        case let .problem(words, error):
            log("Sign in: \(error ?? words)")
            // Kept for another name or a choose; the provider refused it, or the service took
            // it and failed some other way: given back.
            if error == nil { await spend() }
            set(.problem(words))
        }
    }

    /// The token held, if it's still fresh.
    private func fresh() -> Held? {
        guard let held, now().timeIntervalSince(held.at) >= 0, now().timeIntervalSince(held.at) <= SignIn.hold else { return nil }
        return held
    }

    /// Gives back the token held, if any.
    private func spend() async {
        guard let h = held else { return }
        held = nil
        await oauth.revoke(h.server, clientId: h.clientId, token: h.token)
    }

    private func set(_ new: State) {
        guard new != state else { return }
        state = new
        onChange?()
    }

    private func log(_ line: String) { onLog?(line) }
}
