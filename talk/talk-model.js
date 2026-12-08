// What kind of Radio this browser is (#595): the `model` it gives when it pairs or signs in
// (RFC 0003, RFC 0006), such as "Chrome on Android", so an Admin can tell one browser Radio
// from another in the Portal. Only a coarse label leaves the browser: never the User-Agent
// itself, its versions, or the device's make. Anything it doesn't know is plain "browser".

/** What a browser Radio says it is when it can't tell more. */
export const PLAIN = "browser";

// The first match wins: Edge, Opera and Samsung Internet say "Chrome" too, and Chrome says "Safari".
const BROWSERS = [
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\bOPR\/|\bOPiOS\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\bFirefox\/|\bFxiOS\//, "Firefox"],
  [/\b(Headless)?Chrome\/|\bCriOS\/|\bChromium\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];

const SYSTEMS = [
  [/\biPhone\b|\biPod\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bWindows\b/, "Windows"],
  [/\bMac OS X\b|\bMacintosh\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
];

const first = (list, ua) => list.find(([re]) => re.test(ua))?.[1] ?? null;

/**
 * "Chrome on Android", "Safari on iPhone", "Firefox on Windows": at most 32 characters, as
 * `model` must be. `touchPoints`: navigator.maxTouchPoints, since an iPad's Safari says it is
 * a Mac. Only the browser or only the system when that's all it can tell; else "browser".
 */
export function browserModel(ua = "", touchPoints = 0) {
  const text = String(ua ?? "");
  const browser = first(BROWSERS, text);
  let system = first(SYSTEMS, text);
  if (system === "macOS" && touchPoints > 1) system = "iPad";
  if (browser && system) return `${browser} on ${system}`;
  if (browser) return browser;
  if (system) return `browser on ${system}`;
  return PLAIN;
}
