import Foundation
import XCTest
@testable import PopsRadioKit

/// Cloudflare Access's Managed OAuth as #319 found it (#325): discovery from the sign-in URL's
/// 401, dynamic registration as a public client, the authorize URL with PKCE S256 and
/// `resource`, the code swapped for a token, revocation, and the callback.
final class ManagedOAuthTests: XCTestCase {
    typealias FakeHTTP = PairingControllerTests.FakeHTTP

    static let signIn = "https://popsradio.chrisbarlow.nz/radio/sign-in"
    static let resourceDoc = "https://popsradio.chrisbarlow.nz/.well-known/cloudflare-access-protected-resource/radio/sign-in"
    static let team = "https://cgbarlow.cloudflareaccess.com"
    static let server = ManagedOAuth.Server(
        resource: signIn, authorize: team + "/cdn-cgi/access/oauth/authorization", token: team + "/cdn-cgi/access/oauth/token",
        register: team + "/cdn-cgi/access/oauth/registration", revoke: team + "/cdn-cgi/access/oauth/revoke")

    /// The 401 Access gives with no token, as #319 recorded it.
    static func challenge(_ doc: String = resourceDoc) -> HTTPAnswer {
        HTTPAnswer(status: 401, body: Data("<p>Unauthorized</p>".utf8), headers: [
            "www-authenticate": #"Bearer realm="OAuth", error="invalid_token", error_description="Missing or invalid access token", resource_metadata="\#(doc)""#,
        ])
    }

    static func json(_ text: String, status: Int = 200) -> HTTPAnswer {
        HTTPAnswer(status: status, body: Data(text.utf8), headers: ["content-type": "application/json"])
    }

    static let resource = json(#"{"resource":"\#(signIn)","authorization_servers":["\#(team)/"]}"#)

    static func metadata(methods: String = #"["S256"]"#) -> HTTPAnswer {
        json(#"""
        {"issuer":"\#(team)","authorization_endpoint":"\#(team)/cdn-cgi/access/oauth/authorization",
         "token_endpoint":"\#(team)/cdn-cgi/access/oauth/token","registration_endpoint":"\#(team)/cdn-cgi/access/oauth/registration",
         "revocation_endpoint":"\#(team)/cdn-cgi/access/oauth/revoke","code_challenge_methods_supported":\#(methods),
         "token_endpoint_auth_methods_supported":["none"]}
        """#)
    }

    static func form(_ body: Data?) -> [String: String] {
        let items = URLComponents(string: "x:?" + String(decoding: body ?? Data(), as: UTF8.self))?.queryItems ?? []
        return Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
    }

    func query(_ url: String) -> [String: String] {
        Dictionary((URLComponents(string: url)?.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
    }

    // MARK: - Discovery

    func testItReadsResourceMetadataFromTheChallenge() {
        XCTAssertEqual(ManagedOAuth.resourceMetadata(Self.challenge().headers["www-authenticate"]), Self.resourceDoc)
        XCTAssertNil(ManagedOAuth.resourceMetadata(#"Bearer realm="OAuth""#))
        XCTAssertNil(ManagedOAuth.resourceMetadata(nil))
    }

    func testDiscoveryGoesFromTheSignInURLs401ToTheAuthorizationServersEndpoints() async throws {
        let http = FakeHTTP([Self.challenge(), Self.resource, Self.metadata()])
        let server = try await ManagedOAuth(http: http).discover(Self.signIn)
        XCTAssertEqual(server, Self.server)
        XCTAssertEqual(http.sent.map(\.url), [Self.signIn, Self.resourceDoc, Self.team + "/.well-known/oauth-authorization-server"])
        XCTAssertEqual(http.sent.map(\.method), ["GET", "GET", "GET"])
        XCTAssertTrue(http.sent.allSatisfy { $0.headers["Origin"] == nil && $0.headers["Authorization"] == nil })
    }

    func testDiscoveryRefusesAServerWithoutS256() async {
        let http = FakeHTTP([Self.challenge(), Self.resource, Self.metadata(methods: #"["plain"]"#)])
        do {
            _ = try await ManagedOAuth(http: http).discover(Self.signIn)
            XCTFail("a server without S256 was taken")
        } catch let f as SignInFailure {
            XCTAssertEqual(f.why, "the authorization server doesn't offer PKCE S256")
        } catch { XCTFail("\(error)") }
    }

    func testDiscoveryNeedsTheChallenge() async {
        let http = FakeHTTP([HTTPAnswer(status: 404, body: Data("Not found".utf8))])
        do {
            _ = try await ManagedOAuth(http: http).discover(Self.signIn)
            XCTFail("discovered from a 404")
        } catch let f as SignInFailure {
            XCTAssertEqual(f.why, "the sign-in URL didn't say where to sign in (HTTP 404)")
        } catch { XCTFail("\(error)") }
    }

    // MARK: - Registration

    func testItRegistersAsAPublicClientForTheOneRedirectWithNoRefreshToken() async throws {
        let http = FakeHTTP([Self.json(#"{"client_id":"c1ient","token_endpoint_auth_method":"none"}"#, status: 201)])
        let id = try await ManagedOAuth(http: http).register(Self.server)
        XCTAssertEqual(id, "c1ient")
        let r = try XCTUnwrap(http.sent.first)
        XCTAssertEqual(r.method, "POST")
        XCTAssertEqual(r.url, Self.server.register)
        XCTAssertEqual(r.headers["Content-Type"], "application/json")
        XCTAssertNil(r.headers["Origin"])
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: r.body ?? Data()) as? [String: Any])
        XCTAssertEqual(body["redirect_uris"] as? [String], ["nz.chrisbarlow.popsradio:/oauth/callback"])
        XCTAssertEqual(body["token_endpoint_auth_method"] as? String, "none")
        XCTAssertEqual(body["grant_types"] as? [String], ["authorization_code"])
        XCTAssertEqual(body["response_types"] as? [String], ["code"])
    }

    func testARefusedRegistrationSaysOnlyTheError() async {
        let http = FakeHTTP([Self.json(#"{"error":"invalid_client_metadata","error_description":"Origin not allowed"}"#, status: 400)])
        do {
            _ = try await ManagedOAuth(http: http).register(Self.server)
            XCTFail("registered")
        } catch let f as SignInFailure {
            XCTAssertEqual(f.why, "registering the app: 400 invalid_client_metadata")
        } catch { XCTFail("\(error)") }
    }

    // MARK: - Authorizing

    func testTheAuthorizeURLAsksForACodeWithPKCES256TheStateAndTheResource() {
        let url = ManagedOAuth.authorizeURL(Self.server, clientId: "c1ient", challenge: "ch4llenge", state: "st4te")
        XCTAssertTrue(url.hasPrefix(Self.server.authorize + "?"))
        XCTAssertEqual(query(url), [
            "response_type": "code", "client_id": "c1ient", "redirect_uri": "nz.chrisbarlow.popsradio:/oauth/callback",
            "resource": Self.signIn, "state": "st4te", "code_challenge": "ch4llenge", "code_challenge_method": "S256",
        ])
        // Escaped, so the redirect and resource don't break the query.
        XCTAssertTrue(url.contains("redirect_uri=nz.chrisbarlow.popsradio%3A%2Foauth%2Fcallback"))
    }

    func testTheCodeAndVerifierAreSwappedForAToken() async throws {
        let http = FakeHTTP([Self.json(#"{"access_token":"oauth:t0ken","token_type":"Bearer","expires_in":3600}"#)])
        let token = try await ManagedOAuth(http: http).exchange(Self.server, clientId: "c1ient", code: "c0de", verifier: "v3rifier")
        XCTAssertEqual(token, "oauth:t0ken")
        let r = try XCTUnwrap(http.sent.first)
        XCTAssertEqual(r.url, Self.server.token)
        XCTAssertEqual(r.headers["Content-Type"], "application/x-www-form-urlencoded")
        XCTAssertEqual(Self.form(r.body), [
            "grant_type": "authorization_code", "code": "c0de", "redirect_uri": "nz.chrisbarlow.popsradio:/oauth/callback",
            "client_id": "c1ient", "code_verifier": "v3rifier", "resource": Self.signIn,
        ])
    }

    func testARefusedSwapNeverEchoesTheBody() async {
        let http = FakeHTTP([Self.json(#"{"error":"invalid_grant","error_description":"code c0de expired"}"#, status: 400)])
        do {
            _ = try await ManagedOAuth(http: http).exchange(Self.server, clientId: "c1ient", code: "c0de", verifier: "v3rifier")
            XCTFail("got a token")
        } catch let f as SignInFailure {
            XCTAssertEqual(f.why, "getting a token: 400 invalid_grant")
        } catch { XCTFail("\(error)") }
    }

    func testTheTokenIsRevoked() async throws {
        let http = FakeHTTP([HTTPAnswer(status: 200)])
        await ManagedOAuth(http: http).revoke(Self.server, clientId: "c1ient", token: "oauth:t0ken")
        let r = try XCTUnwrap(http.sent.first)
        XCTAssertEqual(r.url, Self.server.revoke)
        XCTAssertEqual(Self.form(r.body), ["token": "oauth:t0ken", "client_id": "c1ient"])
    }

    // MARK: - The callback

    func testTheCallbackGivesTheCodeOnlyForOurState() {
        let back = "nz.chrisbarlow.popsradio:/oauth/callback?code=c0de%2Bx&state=st4te"
        XCTAssertEqual(ManagedOAuth.callback(back, expected: "st4te"), .code("c0de+x"))
        XCTAssertEqual(ManagedOAuth.callback(back, expected: "other"), .refused("state"))
        XCTAssertEqual(ManagedOAuth.callback(back, expected: nil), .refused("state"))
        XCTAssertEqual(ManagedOAuth.callback("nz.chrisbarlow.popsradio:/oauth/callback?error=access_denied&state=st4te", expected: "st4te"),
                       .refused("access_denied"))
        XCTAssertEqual(ManagedOAuth.callback("nz.chrisbarlow.popsradio:/oauth/callback?state=st4te", expected: "st4te"), .refused("no code"))
        XCTAssertNil(ManagedOAuth.callback("nz.chrisbarlow.popsradio:/elsewhere?code=c0de&state=st4te", expected: "st4te"))
        XCTAssertNil(ManagedOAuth.callback("https://evil.example/oauth/callback?code=c0de&state=st4te", expected: "st4te"))
    }

    // MARK: - PKCE

    func testTheChallengeIsTheVerifiersSHA256InBase64url() {
        // From `printf %s <verifier> | openssl dgst -sha256 -binary | base64`, made url-safe and unpadded.
        XCTAssertEqual(PKCE.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r-wW1gFWFOEjXk"), "NPsYzawS-__wqk67X9gyb4dr3JBo3hnlEi5MNyD5jX0")
    }

    func testEachVerifierAndStateIsNewAndUnreserved() {
        let v = PKCE.verifier(), w = PKCE.verifier()
        XCTAssertNotEqual(v, w)
        XCTAssertEqual(v.count, 43)
        let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        XCTAssertTrue(v.unicodeScalars.allSatisfy(unreserved.contains))
        XCTAssertNotEqual(PKCE.state(), PKCE.state())
        XCTAssertEqual(PKCE.state().count, 22)
    }
}
