// What kind of Radio a browser says it is (#595): a coarse "Chrome on Android", never the
// User-Agent itself. Run: node --test talk/talk-model.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { browserModel, PLAIN } from "./talk-model.js";

const UA = {
  chromeAndroid: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  samsung: "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
  safariIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  chromeIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  safariMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  edgeWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  firefoxWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
  firefoxLinux: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  chromeOS: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  operaWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0",
};

test("the browser and the system, in words, and nothing else of the User-Agent", () => {
  assert.equal(browserModel(UA.chromeAndroid), "Chrome on Android");
  assert.equal(browserModel(UA.samsung), "Samsung Internet on Android");
  assert.equal(browserModel(UA.safariIphone), "Safari on iPhone");
  assert.equal(browserModel(UA.chromeIphone), "Chrome on iPhone");
  assert.equal(browserModel(UA.safariMac), "Safari on macOS");
  assert.equal(browserModel(UA.edgeWindows), "Edge on Windows");
  assert.equal(browserModel(UA.firefoxWindows), "Firefox on Windows");
  assert.equal(browserModel(UA.firefoxLinux), "Firefox on Linux");
  assert.equal(browserModel(UA.chromeOS), "Chrome on ChromeOS");
  assert.equal(browserModel(UA.operaWindows), "Opera on Windows");
  assert.equal(browserModel("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36"), "Chrome on Linux");
});

test("an iPad's Safari says it is a Mac: touch points tell them apart", () => {
  assert.equal(browserModel(UA.safariMac, 5), "Safari on iPad");
  assert.equal(browserModel(UA.safariMac, 0), "Safari on macOS");
});

test("what it can't tell is left out, and nothing known is plain 'browser'", () => {
  assert.equal(browserModel("Mozilla/5.0 (Windows NT 10.0) SomethingNew/1.0"), "browser on Windows");
  assert.equal(browserModel("SomethingNew/1.0"), PLAIN);
  assert.equal(browserModel(""), PLAIN);
  assert.equal(browserModel(undefined), PLAIN);
});

test("every label fits the model's 1 to 32 characters, with no versions or device names", () => {
  for (const ua of Object.values(UA)) {
    for (const touch of [0, 5]) {
      const m = browserModel(ua, touch);
      assert.ok([...m].length >= 1 && [...m].length <= 32, m);
      assert.doesNotMatch(m, /\d|Pixel|SM-/, m);
    }
  }
});
