import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/// Something in the sign-in went wrong. `why` says what, in plain words for the screen and the
/// log, and never carries a token, a code or a verifier.
public struct SignInFailure: Error, Equatable, Sendable {
    public let why: String
    public init(_ why: String) { self.why = why }
}

/// Cloudflare Access's Managed OAuth, as #319 recorded it (#325): how the iPhone gets a token
/// to sign in with. The provider is the sign-in URL's business, not Overline's
/// (docs/protocol.md "Signing In"), so all of it is here, as the Android phone's
/// `ManagedOAuth` (#435) has it.
///
/// 1. **Discovery.** The sign-in URL with no token answers 401, and its `WWW-Authenticate`
///    names `resource_metadata`, which names the authorization server, whose
///    `/.well-known/oauth-authorization-server` has the endpoints.
/// 2. **Dynamic registration** as a public client (`none`, no secret) for the one redirect
///    URI, `redirect`, which the Access app allows exactly. Never a refresh token.
/// 3. **The authorization-code flow with PKCE S256,** which Access requires, in
///    `ASWebAuthenticationSession`. Access redirects back to `redirect` with the code and our
///    `state`.
/// 4. **The code swapped for a token,** which the iPhone sends once, as
///    `Authorization: Bearer`, then revokes. It never keeps it.
///
/// It sends no `Origin`, as Access wants of an app (a browser's registration is refused).
public struct ManagedOAuth: Sendable {
    /// The app's private-use redirect URI, registered exactly on the Access app (#319).
    public static let redirect = "nz.chrisbarlow.popsradio:/oauth/callback"
    /// The scheme `ASWebAuthenticationSession` waits for.
    public static let callbackScheme = "nz.chrisbarlow.popsradio"
    public static let clientName = "Pop's Radio for iPhone"

    /// The authorization server's endpoints, for the protected `resource`: the sign-in URL.
    public struct Server: Equatable, Sendable {
        public var resource: String
        public var authorize: String
        public var token: String
        public var register: String?
        public var revoke: String?

        public init(resource: String, authorize: String, token: String, register: String?, revoke: String?) {
            self.resource = resource
            self.authorize = authorize
            self.token = token
            self.register = register
            self.revoke = revoke
        }
    }

    /// What came back to `redirect`.
    public enum Callback: Equatable, Sendable {
        case code(String)
        /// Access's `error`, or `state` when it isn't ours: nothing to swap.
        case refused(String)
    }

    private let http: ServiceHTTP

    /// `http` must not follow redirects.
    public init(http: ServiceHTTP) {
        self.http = http
    }

    /// The authorization server for `signInURL`, from its 401's `resource_metadata`. Every URL
    /// it follows must be `https`, and the server's metadata must name as its `issuer` the URL
    /// it was fetched for (RFC 8414 section 3.3), as the Android phone's does: the code, the
    /// verifier and the token go only where the sign-in URL's own answers lead over TLS. Only a
    /// sign-in URL that is itself plain `http` (a debug build's local stand-in for Access) lets
    /// plain `http` through, and then only to its own host and port.
    public func discover(_ signInURL: String) async throws -> Server {
        func secure(_ url: String, _ what: String) throws -> String {
            guard Self.allowed(url, signIn: signInURL) else { throw SignInFailure("\(what) isn't https") }
            return url
        }
        let challenge = try await get(signInURL)
        guard let metadataURL = Self.resourceMetadata(challenge.headers["www-authenticate"]) else {
            throw SignInFailure("the sign-in URL didn't say where to sign in (HTTP \(challenge.status))")
        }
        let resource = try json(try await get(try secure(metadataURL, "the sign-in's resource metadata")), "the sign-in's resource metadata")
        guard let first = (resource["authorization_servers"] as? [Any])?.first as? String,
              case let issuer = Self.trimSlash(first), !issuer.isEmpty else {
            throw SignInFailure("the sign-in's resource metadata names no authorization server")
        }
        _ = try secure(issuer, "the authorization server")
        let m = try json(try await get(issuer + "/.well-known/oauth-authorization-server"), "the authorization server's metadata")
        guard Self.trimSlash(m["issuer"] as? String ?? "") == issuer else {
            throw SignInFailure("the authorization server's metadata names another issuer")
        }
        if let methods = m["code_challenge_methods_supported"] as? [Any], !methods.contains(where: { $0 as? String == "S256" }) {
            throw SignInFailure("the authorization server doesn't offer PKCE S256")
        }
        func endpoint(_ k: String) throws -> String? {
            try (m[k] as? String).flatMap { $0.isEmpty ? nil : $0 }.map { try secure($0, "the \(k)") }
        }
        guard let authorize = try endpoint("authorization_endpoint") else { throw SignInFailure("no authorization endpoint") }
        guard let token = try endpoint("token_endpoint") else { throw SignInFailure("no token endpoint") }
        let named = (resource["resource"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return Server(resource: named ?? signInURL, authorize: authorize, token: token,
                      register: try endpoint("registration_endpoint"), revoke: try endpoint("revocation_endpoint"))
    }

    /// Whether discovery may follow `url` when signing in at `signIn`: `https` with a host and
    /// no user, or plain `http` to the same host and port as a sign-in URL that is plain `http`.
    public static func allowed(_ url: String, signIn: String) -> Bool {
        guard let u = URLComponents(string: url), let host = u.host, !host.isEmpty, u.user == nil, u.password == nil else { return false }
        let scheme = u.scheme?.lowercased()
        if scheme == "https" { return true }
        guard scheme == "http", let s = URLComponents(string: signIn), s.scheme?.lowercased() == "http" else { return false }
        return host.lowercased() == s.host?.lowercased() && u.port == s.port
    }

    /// Registers this app as a public client for `redirect`: its `client_id`.
    public func register(_ s: Server) async throws -> String {
        guard let url = s.register else { throw SignInFailure("the authorization server takes no registrations") }
        let body: [String: Any] = [
            "client_name": Self.clientName,
            "redirect_uris": [Self.redirect],
            "grant_types": ["authorization_code"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
        ]
        let a = try await http.send(HTTPRequest(method: "POST", url: url,
                                                body: try JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]),
                                                headers: ["Content-Type": "application/json", "Accept": "application/json"]))
        guard (200...299).contains(a.status) else { throw SignInFailure("registering the app: \(Self.refusal(a))") }
        guard let id = try json(a, "the registration")["client_id"] as? String, !id.isEmpty else {
            throw SignInFailure("the registration gave no client_id")
        }
        return id
    }

    /// Where the browser sheet goes: Access's sign-in, then back to `redirect` with a code.
    public static func authorizeURL(_ s: Server, clientId: String, challenge: String, state: String) -> String {
        s.authorize + (s.authorize.contains("?") ? "&" : "?") + form([
            ("response_type", "code"),
            ("client_id", clientId),
            ("redirect_uri", redirect),
            ("resource", s.resource),
            ("state", state),
            ("code_challenge", challenge),
            ("code_challenge_method", "S256"),
        ])
    }

    /// Swaps the callback's `code` for an access token, proving the `verifier`.
    public func exchange(_ s: Server, clientId: String, code: String, verifier: String) async throws -> String {
        let a = try await post(s.token, Self.form([
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", Self.redirect),
            ("client_id", clientId),
            ("code_verifier", verifier),
            ("resource", s.resource),
        ]))
        guard (200...299).contains(a.status) else { throw SignInFailure("getting a token: \(Self.refusal(a))") }
        guard let token = try json(a, "the token answer")["access_token"] as? String, !token.isEmpty else {
            throw SignInFailure("the token answer had no access_token")
        }
        return token
    }

    /// Gives the token back once it's been used: the iPhone never keeps it. Quiet if it fails.
    public func revoke(_ s: Server, clientId: String, token: String) async {
        guard let url = s.revoke else { return }
        _ = try? await post(url, Self.form([("token", token), ("client_id", clientId)]))
    }

    /// `resource_metadata` from a `WWW-Authenticate: Bearer ...` challenge.
    public static func resourceMetadata(_ header: String?) -> String? {
        guard let header, let start = header.range(of: #"resource_metadata=""#) else { return nil }
        let rest = header[start.upperBound...]
        guard let end = rest.firstIndex(of: "\"") else { return nil }
        let value = String(rest[..<end])
        return value.isEmpty ? nil : value
    }

    /// What came back to the app at `url`: nil if it isn't `redirect`. A code counts only with
    /// the `expected` state of the sign-in waiting; with none waiting, or another state, it's
    /// refused as `state`.
    public static func callback(_ url: String, expected: String?) -> Callback? {
        let parts = url.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.first.map(String.init) == redirect else { return nil }
        var q: [String: String] = [:]
        for item in URLComponents(string: "x:?" + (parts.count > 1 ? String(parts[1]) : ""))?.queryItems ?? [] where q[item.name] == nil {
            q[item.name] = item.value ?? ""
        }
        guard let expected, q["state"] == expected else { return .refused("state") }
        if let error = q["error"] { return .refused(error) }
        guard let code = q["code"], !code.isEmpty else { return .refused("no code") }
        return .code(code)
    }

    // MARK: - Inside

    private func get(_ url: String) async throws -> HTTPAnswer {
        try await http.send(HTTPRequest(method: "GET", url: url, headers: ["Accept": "application/json"]))
    }

    private func post(_ url: String, _ body: String) async throws -> HTTPAnswer {
        try await http.send(HTTPRequest(method: "POST", url: url, body: Data(body.utf8),
                                        headers: ["Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"]))
    }

    private func json(_ a: HTTPAnswer, _ what: String) throws -> [String: Any] {
        guard (200...299).contains(a.status) else { throw SignInFailure("\(what): HTTP \(a.status)") }
        guard let j = try? JSONSerialization.jsonObject(with: a.body) as? [String: Any] else { throw SignInFailure("\(what) isn't JSON") }
        return j
    }

    /// An OAuth error answer's `error`, or its status: never the body, which might echo a code.
    private static func refusal(_ a: HTTPAnswer) -> String {
        if let j = try? JSONSerialization.jsonObject(with: a.body) as? [String: Any], let e = j["error"] as? String, !e.isEmpty {
            return "\(a.status) \(e)"
        }
        return "HTTP \(a.status)"
    }

    private static func trimSlash(_ s: String) -> String {
        var s = s
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }

    /// `application/x-www-form-urlencoded`, every character but the unreserved ones escaped.
    static func form(_ pairs: [(String, String)]) -> String {
        pairs.map { "\($0.0)=\(escape($0.1))" }.joined(separator: "&")
    }

    private static let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    static func escape(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: unreserved) ?? s
    }
}

/// PKCE (RFC 7636), S256: a new `verifier` for each sign-in, and its `challenge`.
public enum PKCE {
    /// 32 random bytes in base64url: 43 unreserved characters.
    public static func verifier() -> String { Base64URL.encode(random(32)) }

    public static func challenge(_ verifier: String) -> String {
        Base64URL.encode(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    /// A new `state`, to match the callback to this sign-in.
    public static func state() -> String { Base64URL.encode(random(16)) }

    private static func random(_ n: Int) -> Data {
        var g = SystemRandomNumberGenerator()
        return Data((0..<n).map { _ in UInt8.random(in: 0...255, using: &g) })
    }
}
