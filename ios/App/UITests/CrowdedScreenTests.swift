import XCTest

/// The talk button stays on the screen, whole, however many Transcripts and Members there are
/// (#744): the debug build's POPSRADIO_TEST_CROWD fills the screen with 20 Transcripts and 10
/// Members on READY, off any Channel service, and the button must be hittable without scrolling,
/// at PUSH and at OPEN.
final class CrowdedScreenTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchEnvironment = [
            "POPSRADIO_TEST_CROWD": "20:10",
            // A Channel by name, on a service that isn't there: the crowd stands in for it.
            "POPSRADIO_NAME": "Pop",
            "POPSRADIO_CHANNEL": "crowded",
            "POPSRADIO_TOKEN": "not-a-token",
            "POPSRADIO_SERVICE": "http://127.0.0.1:9",
        ]
        app.launch()
    }

    override func tearDown() {
        app.terminate()
    }

    func testTheTalkButtonIsOnScreenAtPush() {
        XCTAssertTrue(app.staticTexts["10 on"].waitForExistence(timeout: 20), "the 10 Members aren't showing")
        XCTAssertTrue(app.descendants(matching: .any)["transcripts"].exists, "the Transcripts aren't showing")
        assertTalkButtonOnScreen(reads: "Hold To Talk")
    }

    func testTheTalkButtonIsOnScreenAtOpen() {
        XCTAssertTrue(app.staticTexts["10 on"].waitForExistence(timeout: 20), "the 10 Members aren't showing")
        let open = app.buttons["OPEN"].firstMatch // the switch's OPEN segment
        XCTAssertTrue(open.waitForExistence(timeout: 5), "no OPEN on the switch")
        open.tap()
        XCTAssertTrue(app.descendants(matching: .any)["open-band"].waitForExistence(timeout: 5), "no OPEN band")
        assertTalkButtonOnScreen(reads: "Hold 3 S To Pause")
    }

    /// The button is there, reads as it should, is hittable, and its whole frame is in the window.
    private func assertTalkButtonOnScreen(reads label: String, file: StaticString = #filePath, line: UInt = #line) {
        let button = app.descendants(matching: .any)["talk-button"].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 5), "no talk button", file: file, line: line)
        XCTAssertEqual(button.label, label, file: file, line: line)
        XCTAssertTrue(button.isHittable, "the talk button can't be pressed", file: file, line: line)
        let window = app.windows.firstMatch.frame
        XCTAssertTrue(window.contains(button.frame),
                      "the talk button \(button.frame) isn't all in the window \(window)", file: file, line: line)
        XCTAssertGreaterThanOrEqual(button.frame.height, 80, "the talk button is squashed", file: file, line: line)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "crowded-\(label)"
        shot.lifetime = .keepAlways
        add(shot)
    }
}
