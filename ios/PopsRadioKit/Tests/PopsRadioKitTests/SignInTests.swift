import Foundation
import XCTest
@testable import PopsRadioKit

/// The iPhone's sign-in states (#325), as talk.html's (#324) and the Android phone's (#435)
/// tests have them: the signed `/radio/sign-in` with Bearer and no Origin, every answer in its
/// table, choose, a short 429, an Account no longer theirs, the provider's refusal (never a
/// loop), a 410's new key, sign-out, and the whole flow from the button to signed in.
@MainActor
final class SignInTests: XCTestCase {
    typealias FakeHTTP = PairingControllerTests.FakeHTTP
    typealias OAuth = ManagedOAuthTests

    let signInURL = OAuth.signIn
    let barlows = SignInAccount(id: "a7c41f0e", name: "The Barlows")
    let club = SignInAccount(id: "5d02b9c3", name: "Harbour Running Club")
    var store: InMemoryRadioKeyStore!
    var seconds: Double = 1_764_792_000

    override func setUp() async throws {
        store = InMemoryRadioKeyStore()
    }

    func json(_ text: String, status: Int = 200, headers: [String: String] = [:]) -> HTTPAnswer {
        HTTPAnswer(status: status, body: Data(text.utf8), headers: headers.merging(["content-type": "application/json"]) { a, _ in a })
    }

    func error(_ status: Int, _ words: String, headers: [String: String] = [:]) -> HTTPAnswer {
        json(#"{"error":"\#(words)"}"#, status: status, headers: headers)
    }

    var signedIn: HTTPAnswer {
        json(#"{"state":"signed-in","radio":"Pat's iPhone","person":"pat@example.com","account":{"id":"a7c41f0e","name":"The Barlows"}}"#)
    }

    var pat: SignedInAs { SignedInAs(person: "pat@example.com", account: barlows, radio: "Pat's iPhone") }

    var choose: HTTPAnswer {
        json(#"{"state":"choose","accounts":[{"id":"a7c41f0e","name":"The Barlows"},{"id":"5d02b9c3","name":"Harbour Running Club"}]}"#)
    }

    func client(_ http: FakeHTTP) -> SignInClient {
        SignInClient(signer: ServiceSigner(keys: RadioKeys(store: store), http: http), signInURL: signInURL)
    }

    func body(_ r: HTTPRequest) -> [String: String] {
        ((try? JSONSerialization.jsonObject(with: r.body ?? Data())) as? [String: String]) ?? [:]
    }

    // MARK: - The signed request

    func testItSignsInSignedWithBearerAndNoOriginToTheSignInURL() async throws {
        let http = FakeHTTP([signedIn])
        let got = await client(http).signIn(bearer: "oauth:t0ken", name: " Pat's phone ")
        XCTAssertEqual(got, .signedIn(pat))
        let r = try XCTUnwrap(http.sent.first)
        XCTAssertEqual(r.method, "POST")
        XCTAssertTrue(r.url.hasPrefix(signInURL + "?key="), r.url)
        XCTAssertTrue(r.url.contains("&sig="))
        XCTAssertEqual(r.headers["Authorization"], "Bearer oauth:t0ken")
        XCTAssertEqual(r.headers["Content-Type"], "application/json")
        XCTAssertNil(r.headers["Origin"])
        XCTAssertFalse(r.url.contains("token="), "no shared test token")
        XCTAssertEqual(body(r), ["alg": "Ed25519", "model": "iPhone", "name": "Pat's phone"])
    }

    func testWithNoNameTheServiceChoosesAndAnAccountIsSentAsGiven() async throws {
        let http = FakeHTTP([signedIn])
        _ = await client(http).signIn(bearer: "oauth:t0ken", account: "a7c41f0e", name: "  ")
        XCTAssertEqual(body(try XCTUnwrap(http.sent.first)), ["alg": "Ed25519", "model": "iPhone", "account": "a7c41f0e"])
    }

    func testChooseListsTheAccounts() async {
        let got = await client(FakeHTTP([choose])).signIn(bearer: "t")
        XCTAssertEqual(got, .choose([barlows, club]))
    }

    func testAnAnswerThatIsntTheServicesIsTheProvider() async {
        let access401 = OAuth.challenge()
        let redirect = HTTPAnswer(status: 302, headers: ["location": "https://cgbarlow.cloudflareaccess.com/cdn-cgi/access/login"])
        let notSignedIn = error(401, "Not signed in")
        let unknown = error(403, "Forbidden")
        let odd200 = json(#"{"state":"waiting"}"#)
        for a in [access401, redirect, notSignedIn, unknown, odd200] {
            let got = await client(FakeHTTP([a])).signIn(bearer: "t")
            XCTAssertEqual(got, .provider, "\(a.status) \(String(decoding: a.body, as: UTF8.self))")
        }
    }

    func testEveryRefusalInTheTableIsKnownByItsWords() async {
        let cases: [(HTTPAnswer, SignIn.Answer)] = [
            (error(403, "Not in an Account"), .refused("Not in an Account")),
            (error(409, "Already paired"), .refused("Already paired")),
            (error(409, "Name taken"), .refused("Name taken")),
            (error(400, "Bad name"), .refused("Bad name")),
            (error(404, "No such Account"), .refused("No such Account")),
            (error(423, "Account closed", headers: ["retry-after": "60"]), .refused("Account closed")),
            (error(429, "Too many", headers: ["retry-after": "2"]), .busy(2)),
            (error(400, "Bad body"), .problem("400 Bad body")),
            (error(403, "Bad origin"), .problem("403 Bad origin")),
        ]
        for (answer, want) in cases {
            let got = await client(FakeHTTP([answer])).signIn(bearer: "t")
            XCTAssertEqual(got, want)
        }
    }

    func testA410MakesANewKeyAndSignsInWithItOnce() async throws {
        let http = FakeHTTP([error(410, "Removed"), signedIn])
        let c = client(http)
        let got = await c.signIn(bearer: "t")
        XCTAssertEqual(got, .signedIn(pat))
        XCTAssertEqual(http.sent.count, 2)
        let keys = http.sent.map { URLComponents(string: $0.url)?.queryItems?.first { $0.name == "key" }?.value }
        XCTAssertNotEqual(keys[0], keys[1], "the second try is with a new key")
        XCTAssertEqual(store.deletes, 1)

        let twice = FakeHTTP([error(410, "Removed"), error(410, "Removed")])
        let again = await client(twice).signIn(bearer: "t")
        XCTAssertEqual(again, .problem("410 Removed"))
        XCTAssertEqual(twice.sent.count, 2, "only once")
    }

    func testNoAnswerIsAProblem() async {
        let got = await client(FakeHTTP([nil])).signIn(bearer: "t")
        XCTAssertEqual(got, .problem("Can't reach the sign-in"))
    }

    // MARK: - One go, and the words

    func step(_ answers: [SignIn.Answer], account: String? = nil) async -> (SignIn.Next, [String?], [Double]) {
        var left = answers, tried: [String?] = [], slept: [Double] = []
        let next = await SignIn.step(account: account, tryIt: { tried.append($0); return left.removeFirst() },
                                     sleep: { slept.append($0) })
        return (next, tried, slept)
    }

    func testAShort429IsWaitedOutOnceAndALongOneIsSaid() async {
        let (next, tried, slept) = await step([.busy(2), .signedIn(pat)])
        XCTAssertEqual(next, .signedIn(pat))
        XCTAssertEqual(tried.count, 2)
        XCTAssertEqual(slept, [2])

        let (long, _, none) = await step([.busy(30)])
        XCTAssertEqual(long, .problem("Too many tries just now. Try again in 30 seconds.", error: nil))
        XCTAssertEqual(none, [])
    }

    func testAnAccountNoLongerTheirsSignsInAgainWithoutIt() async {
        let (next, tried, _) = await step([.refused("No such Account"), .choose([club])], account: barlows.id)
        XCTAssertEqual(next, .choose([club]))
        XCTAssertEqual(tried, [barlows.id, nil])
    }

    func testTheProvidersRefusalIsAProblemNeverALoop() async {
        let (next, tried, _) = await step([.provider])
        XCTAssertEqual(next, .problem("The sign-in didn't go through. Try again.", error: nil))
        XCTAssertEqual(tried.count, 1)
    }

    func testTheRefusalsAreInTheSitesVoice() async {
        XCTAssertEqual(SignIn.refusal("Not in an Account"), "Ask an Admin to add you, then sign in again")
        XCTAssertEqual(SignIn.refusal("Already paired"), "This Radio is already set up. Ask an Admin to link it to you")
        XCTAssertEqual(SignIn.refusal("Name taken"), "Another Radio has that name. Choose another")
        XCTAssertEqual(SignIn.refusal("Bad name"), "Choose a name of 1 to 32 characters")
        XCTAssertEqual(SignIn.refusal("Account closed"), "This Account isn't open just now. Ask its Owner.")
        XCTAssertEqual(SignIn.refusal("No such Account"), "That Account isn't one of yours now. Sign in again")
        let (closed, _, _) = await step([.refused("Account closed")])
        XCTAssertEqual(closed, .problem(AccountClosed.line, error: "Account closed"))
        XCTAssertEqual(SignIn.signedInLine(pat), "Signed in as pat@example.com, in The Barlows")
        XCTAssertEqual(SignIn.emptyLine(pat), "Signed in as pat@example.com. Ask an Admin to give you Channels")
        XCTAssertEqual(SignIn.orSignIn, "Or sign in, if an Admin has added you")
        XCTAssertEqual(SignIn.signOutAsk, "This Radio will leave all your Channels")
    }

    func testADebugBuildsSignInURLIsThisMachineOrTheLiveOne() {
        XCTAssertEqual(SignIn.url(override: "http://127.0.0.1:8843/radio/sign-in"), "http://127.0.0.1:8843/radio/sign-in")
        XCTAssertEqual(SignIn.url(override: "http://localhost:8843/radio/sign-in"), "http://localhost:8843/radio/sign-in")
        XCTAssertEqual(SignIn.url(override: nil), SignIn.liveURL)
        XCTAssertEqual(SignIn.url(override: "https://evil.example/radio/sign-in"), SignIn.liveURL)
        XCTAssertEqual(SignIn.url(override: "http://127.0.0.1:8843/other"), SignIn.liveURL)
        XCTAssertEqual(SignIn.liveURL, "https://popsradio.chrisbarlow.nz/radio/sign-in")
    }

    // MARK: - Signing out

    func testSigningOutGivesUpTheKeyAndMakesANewOne() async throws {
        let service = URL(string: "wss://pops-api.chrisbarlow.nz")!
        for answer in [json(#"{"state":"signed-out"}"#), error(403, "Not paired"), error(410, "Removed")] {
            store = InMemoryRadioKeyStore()
            let keys = RadioKeys(store: store)
            let before = try keys.publicKey()
            let http = FakeHTTP([answer])
            let got = await SignInClient(signer: ServiceSigner(keys: keys, http: http), signInURL: signInURL).signOut(service: service)
            XCTAssertEqual(got, .signedOut)
            XCTAssertNotEqual(try keys.publicKey(), before, "a new key after \(answer.status)")
            let r = try XCTUnwrap(http.sent.first)
            XCTAssertTrue(r.url.hasPrefix("https://pops-api.chrisbarlow.nz/radio/sign-out?key=\(before)&"), r.url)
            XCTAssertEqual(r.body, Data("{}".utf8))
            XCTAssertNil(r.headers["Authorization"])
        }
    }

    func testARadioPairedByCodeCantSignOut() async throws {
        let keys = RadioKeys(store: store)
        let before = try keys.publicKey()
        let got = await SignInClient(signer: ServiceSigner(keys: keys, http: FakeHTTP([error(409, "Not signed in")])), signInURL: signInURL)
            .signOut(service: URL(string: "wss://pops-api.chrisbarlow.nz")!)
        XCTAssertEqual(got, .problem("409 not signed in"))
        XCTAssertEqual(try keys.publicKey(), before)
        // A 200 that isn't `signed-out` gives nothing up either.
        let odd = await SignInClient(signer: ServiceSigner(keys: keys, http: FakeHTTP([json(#"{"state":"paired"}"#)])), signInURL: signInURL)
            .signOut(service: URL(string: "wss://pops-api.chrisbarlow.nz")!)
        XCTAssertEqual(odd, .problem("HTTP 200"))
        XCTAssertEqual(try keys.publicKey(), before)
    }

    // MARK: - The whole sign-in

    final class FakeWeb: WebAuthenticator {
        var opened: [URL] = []
        /// What the provider sends back, given the authorize URL's query.
        var answer: ([String: String]) throws -> String = { q in
            "nz.chrisbarlow.popsradio:/oauth/callback?code=c0de&state=\(q["state"] ?? "")"
        }
        func authenticate(_ url: URL, callbackScheme: String) async throws -> URL {
            opened.append(url)
            XCTAssertEqual(callbackScheme, "nz.chrisbarlow.popsradio")
            let q = Dictionary((URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") },
                               uniquingKeysWith: { a, _ in a })
            return URL(string: try answer(q))!
        }
    }

    final class Clients: OAuthClientStore {
        var kept: [String: String] = [:]
        func clientId(for authorize: String) -> String? { kept[authorize] }
        func keep(_ clientId: String, for authorize: String) { kept[authorize] = clientId }
        func forget(for authorize: String) { kept[authorize] = nil }
    }

    var token: HTTPAnswer { json(#"{"access_token":"oauth:t0ken","token_type":"Bearer"}"#) }
    var registered: HTTPAnswer { json(#"{"client_id":"c1ient"}"#, status: 201) }
    var provider: [HTTPAnswer?] { [OAuth.challenge(), OAuth.resource, OAuth.metadata()] }

    func controller(oauth: FakeHTTP, service: FakeHTTP, web: FakeWeb, clients: Clients = Clients()) -> SignInController {
        SignInController(http: oauth, signer: ServiceSigner(keys: RadioKeys(store: store), http: service), signInURL: signInURL,
                         web: web, clients: clients, now: { [unowned self] in Date(timeIntervalSince1970: self.seconds) }, sleep: { _ in })
    }

    func testTheWholeSignInFromTheButtonToSignedIn() async throws {
        let oauth = FakeHTTP(provider + [registered, token, HTTPAnswer(status: 200)])
        let service = FakeHTTP([signedIn])
        let web = FakeWeb()
        let clients = Clients()
        let c = controller(oauth: oauth, service: service, web: web, clients: clients)
        var told: [SignedInAs] = []
        var lines: [String] = []
        c.onSignedIn = { told.append($0) }
        c.onLog = { lines.append($0) }
        await c.signIn(name: nil)
        XCTAssertEqual(c.state, .signedIn(pat))
        XCTAssertEqual(told, [pat])
        // PKCE: the verifier swapped for the token is the one the challenge was made from.
        let q = Dictionary((URLComponents(url: try XCTUnwrap(web.opened.first), resolvingAgainstBaseURL: false)?.queryItems ?? [])
            .map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
        XCTAssertEqual(q["code_challenge_method"], "S256")
        let swap = OAuth.form(oauth.sent[4].body)
        XCTAssertEqual(swap["code"], "c0de")
        XCTAssertEqual(PKCE.challenge(try XCTUnwrap(swap["code_verifier"])), q["code_challenge"])
        XCTAssertEqual(service.sent.first?.headers["Authorization"], "Bearer oauth:t0ken")
        // Then given back, and the client kept for next time.
        XCTAssertEqual(oauth.sent.last?.url, OAuth.server.revoke)
        XCTAssertEqual(clients.kept, [OAuth.server.authorize: "c1ient"])
        XCTAssertEqual(lines, ["Sign in: to the provider for \(signInURL)", "Sign in: registered the app",
                               "Sign in: the provider gave a token", "Signed in as pat@example.com, in The Barlows, as Pat's iPhone"])
        XCTAssertFalse(lines.joined().contains("t0ken"), "no token in the log")
    }

    func testItRegistersOnceAndKeepsTheClient() async {
        let clients = Clients()
        clients.keep("kept1d", for: OAuth.server.authorize)
        let oauth = FakeHTTP(provider + [token, HTTPAnswer(status: 200)])
        let web = FakeWeb()
        let c = controller(oauth: oauth, service: FakeHTTP([signedIn]), web: web, clients: clients)
        await c.signIn(name: nil)
        XCTAssertEqual(c.state, .signedIn(pat))
        XCTAssertFalse(oauth.sent.contains { $0.url == OAuth.server.register })
        XCTAssertTrue(web.opened.first?.absoluteString.contains("client_id=kept1d") ?? false)
    }

    /// A kept client that Access no longer knows (its registration gone) mustn't stop every
    /// sign-in after it: a sign-in that fails with it forgets it, and the next registers again.
    func testAKeptClientThatFailsIsForgottenAndTheNextSignInRegistersAgain() async {
        let clients = Clients()
        clients.keep("st4le", for: OAuth.server.authorize)
        let refused = FakeWeb()
        refused.answer = { q in "nz.chrisbarlow.popsradio:/oauth/callback?error=invalid_client&state=\(q["state"] ?? "")" }
        let first = controller(oauth: FakeHTTP(provider), service: FakeHTTP([]), web: refused, clients: clients)
        await first.signIn(name: nil)
        XCTAssertEqual(first.state, .problem("Can't sign in: the provider said invalid_client"))
        XCTAssertEqual(clients.kept, [:])

        // Access's error page in the sheet, closed by the person: forgotten too.
        clients.keep("st4le", for: OAuth.server.authorize)
        let closed = FakeWeb()
        closed.answer = { _ in throw WebAuthCancelled() }
        let second = controller(oauth: FakeHTTP(provider), service: FakeHTTP([]), web: closed, clients: clients)
        await second.signIn(name: nil)
        XCTAssertEqual(second.state, .idle)
        XCTAssertEqual(clients.kept, [:])

        let oauth = FakeHTTP(provider + [registered, token, HTTPAnswer(status: 200)])
        let third = controller(oauth: oauth, service: FakeHTTP([signedIn]), web: FakeWeb(), clients: clients)
        await third.signIn(name: nil)
        XCTAssertEqual(third.state, .signedIn(pat))
        XCTAssertTrue(oauth.sent.contains { $0.url == OAuth.server.register })
        XCTAssertEqual(clients.kept, [OAuth.server.authorize: "c1ient"])
    }

    func testChooseHoldsTheTokenForTheChosenAccount() async throws {
        let oauth = FakeHTTP(provider + [registered, token, HTTPAnswer(status: 200)])
        let service = FakeHTTP([choose, signedIn])
        let web = FakeWeb()
        let c = controller(oauth: oauth, service: service, web: web)
        await c.signIn(name: "Pat's phone")
        XCTAssertEqual(c.state, .choose([barlows, club]))
        XCTAssertFalse(oauth.sent.contains { $0.url == OAuth.server.revoke }, "held for the choose")
        seconds += 60
        await c.choose(barlows)
        XCTAssertEqual(c.state, .signedIn(pat))
        XCTAssertEqual(web.opened.count, 1, "no second trip to the browser")
        XCTAssertEqual(body(service.sent[1]), ["alg": "Ed25519", "model": "iPhone", "name": "Pat's phone", "account": barlows.id])
        XCTAssertEqual(service.sent[1].headers["Authorization"], "Bearer oauth:t0ken")
        XCTAssertEqual(oauth.sent.last?.url, OAuth.server.revoke)
    }

    func testAfterTenMinutesAChooseGoesBackToTheProvider() async {
        let oauth = FakeHTTP(provider + [registered, token, HTTPAnswer(status: 200)] + provider + [token, HTTPAnswer(status: 200)])
        let web = FakeWeb()
        let c = controller(oauth: oauth, service: FakeHTTP([choose, signedIn]), web: web)
        await c.signIn(name: nil)
        seconds += SignIn.hold + 1
        await c.choose(barlows)
        XCTAssertEqual(web.opened.count, 2)
        XCTAssertEqual(c.state, .signedIn(pat))
    }

    func testANameTakenKeepsTheTokenForAnotherName() async {
        let oauth = FakeHTTP(provider + [registered, token, HTTPAnswer(status: 200)])
        let service = FakeHTTP([error(409, "Name taken"), signedIn])
        let web = FakeWeb()
        let c = controller(oauth: oauth, service: service, web: web)
        await c.signIn(name: "Pat")
        XCTAssertEqual(c.state, .problem("Another Radio has that name. Choose another"))
        await c.signIn(name: "Pat 2")
        XCTAssertEqual(c.state, .signedIn(pat))
        XCTAssertEqual(web.opened.count, 1)
        XCTAssertEqual(body(service.sent[1])["name"], "Pat 2")
    }

    func testTheProvidersRefusalAfterAFreshTokenIsSaidAndGivenBack() async {
        let oauth = FakeHTTP(provider + [registered, token, HTTPAnswer(status: 200)])
        let c = controller(oauth: oauth, service: FakeHTTP([OAuth.challenge()]), web: FakeWeb())
        await c.signIn(name: nil)
        XCTAssertEqual(c.state, .problem("The sign-in didn't go through. Try again."))
        XCTAssertEqual(oauth.sent.last?.url, OAuth.server.revoke)
    }

    func testAClosedSheetIsQuietAndAWrongStateIsRefused() async {
        let web = FakeWeb()
        web.answer = { _ in throw WebAuthCancelled() }
        let quiet = controller(oauth: FakeHTTP(provider + [registered]), service: FakeHTTP([]), web: web)
        await quiet.signIn(name: nil)
        XCTAssertEqual(quiet.state, .idle)

        let other = FakeWeb()
        other.answer = { _ in "nz.chrisbarlow.popsradio:/oauth/callback?code=c0de&state=someone-else" }
        let oauth = FakeHTTP(provider + [registered])
        let refused = controller(oauth: oauth, service: FakeHTTP([]), web: other)
        await refused.signIn(name: nil)
        XCTAssertEqual(refused.state, .problem("Can't sign in: the provider said state"))
        XCTAssertFalse(oauth.sent.contains { $0.url == OAuth.server.token }, "no code swapped")
    }

    func testAClosedAccountSaysSoAndBindsNothing() async {
        let oauth = FakeHTTP(provider + [registered, token, HTTPAnswer(status: 200)])
        let c = controller(oauth: oauth, service: FakeHTTP([error(423, "Account closed", headers: ["retry-after": "60"])]), web: FakeWeb())
        var told = 0
        c.onSignedIn = { _ in told += 1 }
        await c.signIn(name: nil)
        XCTAssertEqual(c.state, .problem(AccountClosed.line))
        XCTAssertEqual(told, 0)
    }
}
