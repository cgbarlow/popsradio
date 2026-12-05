import Foundation

/// An Account as `/radio/sign-in` names it: its opaque `id`, kept and sent exactly as given,
/// and its `name`, to show.
public struct SignInAccount: Codable, Hashable, Sendable {
    public var id: String
    public var name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

/// Who the Radio follows, and in which Account, with the name it joins with: kept in the
/// app's storage while it is signed in.
public struct SignedInAs: Codable, Equatable, Sendable {
    public var person: String
    public var account: SignInAccount
    public var radio: String

    public init(person: String, account: SignInAccount, radio: String) {
        self.person = person
        self.account = account
        self.radio = radio
    }
}

/// The iPhone signed in for a Person (#325, RFC 0006), as talk.html (#324,
/// talk/talk-sign-in.js) and the Android phone (#435, `SignIn`) are: the words, as
/// docs/client-behaviour.md "Signing in" has them, and what each answer means.
public enum SignIn {
    /// Beneath the Pairing code: the second way in.
    public static let orSignIn = "Or sign in, if an Admin has added you"
    /// Sign out asks once.
    public static let signOutAsk = "This Radio will leave all your Channels"
    public static let didntGoThrough = "The sign-in didn't go through. Try again."
    /// The longest `Retry-After` a sign-in waits out by itself, in seconds.
    public static let shortWait: Double = 5
    /// How long a token is held for another try, such as a choose: the service takes none
    /// issued longer ago.
    public static let hold: Double = 10 * 60
    /// How often a signed-in Radio with no Channels looks again, as talk.html does.
    public static let emptyEvery: Double = 15
    /// The live sign-in URL (docs/protocol.md "The sign-in URL").
    public static let liveURL = "https://popsradio.chrisbarlow.nz/radio/sign-in"

    /// The refusals a person can act on, in the site's voice.
    static let refusals: [String: String] = [
        "Not in an Account": "Ask an Admin to add you, then sign in again",
        "Already paired": "This Radio is already set up. Ask an Admin to link it to you",
        "Name taken": "Another Radio has that name. Choose another",
        "Bad name": "Choose a name of 1 to 32 characters",
        "Account closed": AccountClosed.line,
        "No such Account": "That Account isn't one of yours now. Sign in again",
    ]

    /// A refusal's words for the screen.
    public static func refusal(_ error: String) -> String {
        refusals[error] ?? "Can't sign in: \(error)"
    }

    /// Shown while signed in, in the Radio's settings: who, and in which Account.
    public static func signedInLine(_ s: SignedInAs) -> String { "Signed in as \(s.person), in \(s.account.name)" }

    /// Shown while signed in with no Channels, in place of a Pairing code.
    public static func emptyLine(_ s: SignedInAs) -> String { "Signed in as \(s.person). Ask an Admin to give you Channels" }

    /// The sign-in URL a debug build may be pointed at: this machine only, else the live one,
    /// since the Person's token goes wherever it points.
    public static func url(override raw: String?) -> String {
        guard let raw, let u = URLComponents(string: raw), let host = u.host,
              u.scheme?.lowercased() == "http", host == "127.0.0.1" || host == "localhost",
              u.user == nil, u.query == nil, u.path == "/radio/sign-in" else { return liveURL }
        return raw
    }

    /// One answer from `/radio/sign-in`.
    public enum Answer: Equatable, Sendable {
        case signedIn(SignedInAs)
        /// The Person's Accounts, to choose one.
        case choose([SignInAccount])
        /// Not the service's own answer, or its 401 `Not signed in`: not signed in at the provider.
        case provider
        /// One of the refusals a person can act on, by its words on the wire.
        case refused(String)
        /// 429: try again in this many seconds.
        case busy(Double)
        case problem(String)
    }

    /// What the iPhone does after one go at signing in.
    public enum Next: Equatable, Sendable {
        case signedIn(SignedInAs)
        case choose([SignInAccount])
        /// Say so, and offer Sign in again. `error`: the refusal's words on the wire, if it was one.
        case problem(String, error: String?)
    }

    /// One go at signing in with a token already in hand, `tryIt` sending it for an Account
    /// (nil: none named). A short 429 (the service takes one sign-in per key every 2 s, which
    /// a quick choose meets) is waited out with `sleep` and tried once more. An Account they
    /// aren't in any more signs in again without it, as the protocol says. The provider's
    /// refusal is a problem, never a loop: the iPhone has only just got its token.
    public static func step(account: String?, tryIt: (String?) async -> Answer,
                            sleep: (Double) async -> Void) async -> Next {
        var got = await tryIt(account)
        if case let .busy(wait) = got, wait <= shortWait {
            await sleep(wait)
            got = await tryIt(account)
        }
        if case .refused("No such Account") = got, account != nil { got = await tryIt(nil) }
        switch got {
        case let .signedIn(s): return .signedIn(s)
        case let .choose(accounts): return .choose(accounts)
        case .provider: return .problem(didntGoThrough, error: nil)
        case let .refused(error): return .problem(refusal(error), error: error)
        case let .busy(wait): return .problem("Too many tries just now. Try again in \(Int(wait.rounded(.up))) seconds.", error: nil)
        case let .problem(why): return .problem("Can't sign in: \(why)", error: nil)
        }
    }
}

/// The two signed requests of RFC 0006: `POST /radio/sign-in` to the sign-in URL, with the
/// provider's token as `Authorization: Bearer` and no `Origin`, and `POST /radio/sign-out` to
/// the service host.
public struct SignInClient: Sendable {
    /// The refusals in `/radio/sign-in`'s table that the Radio acts on by name.
    static let refused = Array(SignIn.refusals.keys)

    /// `/radio/sign-in`'s own refusals by status, as its table has them, lower case; nil: any JSON error.
    private static let ownErrors: [Int: [String]?] = [
        400: nil,
        401: ["bad signature", "clock", "replayed"],
        403: ["not in an account", "bad origin"],
        404: ["no such account"],
        409: ["already paired", "name taken"],
        410: ["removed"],
        415: nil,
        423: ["account closed"],
        429: ["too many"],
    ]

    let signer: ServiceSigner
    let signInURL: String
    let model: String

    /// `signer` must send through a `ServiceHTTP` that doesn't follow redirects, so the
    /// provider's redirect to its sign-in page is seen as one.
    public init(signer: ServiceSigner, signInURL: String, model: String = "iPhone") {
        self.signer = signer
        self.signInURL = signInURL
        self.model = model
    }

    /// Signs the Radio key in with `bearer`, for `account` if one was chosen, asking for `name`
    /// if one was given. A 410 has made a new key: it signs in with that once.
    public func signIn(bearer: String, account: String? = nil, name: String? = nil) async -> SignIn.Answer {
        var body: [String: Any] = ["alg": "Ed25519", "model": model]
        if let name = name?.trimmingCharacters(in: .whitespaces), !name.isEmpty { body["name"] = name }
        if let account { body["account"] = account }
        guard let bytes = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]) else { return .problem("a bad body") }
        let headers = ["Authorization": "Bearer \(bearer)", "Content-Type": "application/json"]
        for attempt in 0...1 {
            let a: HTTPAnswer
            do {
                a = try await signer.send(method: "POST", url: signInURL, body: bytes, headers: headers)
            } catch {
                return .problem("Can't reach the sign-in")
            }
            guard Self.fromService(a), let j = try? JSONSerialization.jsonObject(with: a.body) as? [String: Any] else { return .provider }
            if a.status == 200 { return Self.read(j) ?? .provider }
            if a.status == 410 && attempt == 0 { continue } // the signer has made a new key
            let words = j["error"] as? String ?? ""
            if let known = Self.refused.first(where: { $0.lowercased() == words.lowercased() }) { return .refused(known) }
            if a.status == 429 { return .busy(a.retryAfter ?? 2) }
            return .problem(words.isEmpty ? "HTTP \(a.status)" : "\(a.status) \(words)")
        }
        return .problem("410 Removed") // not reached: the second 410 is a problem above
    }

    /// The two ways signing out can end.
    public enum SignOut: Equatable, Sendable {
        /// The key is given up and a new one made: show the pairing screen.
        case signedOut
        case problem(String)
    }

    /// `POST /radio/sign-out` to the service host, with `{}`: the key is given up and a new one
    /// made, as after a 410. 403 Not paired: the service doesn't know the key, so a new one is
    /// right too.
    public func signOut(service: URL) async -> SignOut {
        let url = PairingController.httpBase(service) + "/radio/sign-out"
        let a: HTTPAnswer
        do {
            a = try await signer.send(method: "POST", url: url, body: Data("{}".utf8), headers: ["Content-Type": "application/json"])
        } catch {
            return .problem("Can't reach the Channel service")
        }
        switch a.status {
        case 410:
            return .signedOut // the signer has made the new key
        case 200 where (try? JSONSerialization.jsonObject(with: a.body) as? [String: Any])?["state"] as? String == "signed-out",
             403:
            do { try signer.removed() } catch { return .problem("Can't make a new Radio key") }
            return .signedOut
        default:
            let words = a.status == 200 ? nil : a.errorWords // a 200 that isn't signed-out has no error to say
            return .problem(words.map { "\(a.status) \($0)" } ?? "HTTP \(a.status)")
        }
    }

    /// Whether a sign-in answer is the service's own, from its table: JSON, with a status it
    /// lists. Anything else, such as the provider's own 401, 403 or 404, or a redirect to its
    /// sign-in page, means "not signed in at the provider". So does the service's own 401
    /// `Not signed in`: the token was refused, and the provider's sign-in starts again.
    static func fromService(_ a: HTTPAnswer) -> Bool {
        guard let j = try? JSONSerialization.jsonObject(with: a.body) as? [String: Any] else { return false }
        if a.status == 200 { return read(j) != nil }
        guard let words = j["error"] as? String, let known = ownErrors[a.status] else { return false }
        return known.map { $0.contains(words.lowercased()) } ?? true
    }

    /// A 200's body: signed in, or choose.
    private static func read(_ j: [String: Any]) -> SignIn.Answer? {
        switch j["state"] as? String {
        case "signed-in":
            guard let radio = j["radio"] as? String, let person = j["person"] as? String,
                  let a = j["account"] as? [String: Any], let id = a["id"] as? String, let name = a["name"] as? String else { return nil }
            return .signedIn(SignedInAs(person: person, account: SignInAccount(id: id, name: name), radio: radio))
        case "choose":
            guard let list = j["accounts"] as? [Any] else { return nil }
            var accounts: [SignInAccount] = []
            for entry in list {
                guard let a = entry as? [String: Any], let id = a["id"] as? String, let name = a["name"] as? String else { return nil }
                accounts.append(SignInAccount(id: id, name: name))
            }
            return .choose(accounts)
        default:
            return nil
        }
    }
}
