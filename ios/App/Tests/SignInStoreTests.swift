import XCTest
import PopsRadioKit
@testable import PopsRadio

/// Runs inside the app on the simulator (#325): who the iPhone follows is kept with no token,
/// and forgotten on signing out; the app's client_id is kept by authorization server.
final class SignInStoreTests: XCTestCase {
    override func tearDown() {
        SignedInStore.save(nil)
    }

    func testWhoItFollowsRoundTripsAndIsForgotten() {
        let pat = SignedInAs(person: "pat@example.com", account: SignInAccount(id: "a7c41f0e", name: "The Barlows"), radio: "Pat's iPhone")
        SignedInStore.save(pat)
        XCTAssertEqual(SignedInStore.load(), pat)
        SignedInStore.save(nil)
        XCTAssertNil(SignedInStore.load())
    }

    func testTheClientIdIsKeptByAuthorizationServer() {
        let clients = OAuthClients()
        let a = "https://test-\(UUID().uuidString).example/authorize"
        XCTAssertNil(clients.clientId(for: a))
        clients.keep("c1ient", for: a)
        XCTAssertEqual(clients.clientId(for: a), "c1ient")
        XCTAssertNil(clients.clientId(for: a + "/other"))
    }
}
