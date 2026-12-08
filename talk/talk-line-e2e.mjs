// Tapping to line up on talk.html, end to end in headless Chrome (#692, RFC 0013; #725, RFC 0014):
// three Radios on a Channel an Owner sets to Line up. The page shows "Taking turns is now Line up",
// and its settings "Taking turns: Line up". Pop, a test Radio, talks; the page taps the space bar
// and lets go, and stays in the Line: LISTENING, "You're next", the button IN LINE, "Tap to leave".
// Bob, another test Radio, taps and is 2nd. Pop ends: it is the page's turn, two chirps and TALKING
// with "Your turn: hold to talk" and 5 s; it holds the space bar within them and talks, "Bob is
// waiting", its Frames from seq 0. It lets go and Bob is granted, the Floor passing in order. The
// page taps in during Bob's Turn and taps again to leave; then taps in, lets its turn pass when Bob
// ends, and shows "Missed your turn" as the service ends it with `silence`.
//
// Needs the Channel service with the Line (#688, #722) under `wrangler dev`, the site served, and Chrome
// or Chromium:
//   (cd service && npx wrangler dev --local --port 8787 --ip 127.0.0.1 --var ADMIN_PLACEHOLDER:on)
//   python3 -m http.server 8091 --bind 127.0.0.1
//   node talk/talk-line-e2e.mjs           (BASE, SITE_PORT and CDP_PORT for other ports)
// Screenshots go to $SHOTS (default: the system temp folder). Chrome is $CHROME, or chromium.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeChannel, radio, sleep, frame, readFrame, TOKEN, BASE } from "../service/test/radio.mjs";
import { pageTools } from "./e2e-page.mjs";

const SHOTS = process.env.SHOTS ?? tmpdir();
const CDP_PORT = Number(process.env.CDP_PORT ?? 9337);
const SITE = `http://127.0.0.1:${process.env.SITE_PORT ?? 8091}`;
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const fail = (why) => { throw new Error(why); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const name = `line-${Math.random().toString(36).slice(2, 7)}`;
const ref = await makeChannel(name);
log("Channel", name, ref);

/** A test Radio on the Channel, with its sender id. */
async function member(who) {
  const r = radio(name, who, { protocols: ["overline.v1"] });
  if (!(await r.opened)) fail(`${who} couldn't join`);
  r.id = (await r.waitFor((m) => m.t === "joined")).you;
  return r;
}
/** Sends Frames every 20 ms, so the silence rule doesn't end the Turn; returns the stop. */
function talking(r) {
  let seq = 0;
  const t = setInterval(() => r.ws.readyState === 1 && r.ws.send(frame(r.id, 0, seq++)), 20);
  return () => clearInterval(t);
}
const lineOf = (r) => [...r.got].reverse().find((m) => m.t === "line")?.order;

const pop = await member("Pop");
const bob = await member("Bob");

const profile = mkdtempSync(join(tmpdir(), "talk-line-e2e-"));
const chrome = spawn(process.env.CHROME ?? "chromium", [
  "--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, "--no-first-run",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--mute-audio", "--autoplay-policy=no-user-gesture-required",
  "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "about:blank",
], { stdio: "ignore" });
process.on("exit", () => chrome.kill());

let version;
for (let i = 0; i < 50 && !version; i++) {
  try { version = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json(); } catch { await sleep(200); }
}
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const waiting = new Map();
const lines = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled") lines.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
};
const send = (method, params = {}, sessionId) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });
const { result: { targetId } } = await send("Target.createTarget", { url: "about:blank" });
const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
const cdp = (method, params) => send(method, params, sessionId);
const { evaluate, until } = pageTools(cdp, lines);
const shot = (file) => cdp("Page.captureScreenshot", { format: "png" }).then((r) => writeFileSync(join(SHOTS, file), Buffer.from(r.result.data, "base64")));
const space = (type) => cdp("Input.dispatchKeyEvent", { type, code: "Space", key: " ", windowsVirtualKeyCode: 32 });
await cdp("Runtime.enable");
await cdp("Page.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 400, height: 820, deviceScaleFactor: 2, mobile: false });
// Headless Chrome can blur the window (a screenshot, say), and a blur lets go of the talk button.
await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
await cdp("Page.navigate", { url: `${SITE}/talk.html?base=${BASE}&channel=${name}&by-name` });
await until(`!document.getElementById("setup").hidden`);
await evaluate(`(() => {
  document.getElementById("name").value = "Nana";
  document.getElementById("channel").value = ${JSON.stringify(name)};
  document.getElementById("token").value = ${JSON.stringify(TOKEN)};
  document.getElementById("setup").requestSubmit();
  return true;
})()`);
await until(`document.getElementById("word").textContent === "READY"`);
await evaluate(`document.activeElement?.blur(), true`); // the space bar is the talk button

const seen = `({
  word: document.getElementById("word").textContent,
  who: document.getElementById("who").innerText,
  detail: document.getElementById("detail").innerText,
  button: document.getElementById("talk").firstChild?.textContent,
  small: document.getElementById("talk").querySelector("small")?.textContent ?? null,
  count: document.getElementById("count").hidden ? null : document.getElementById("count").textContent,
})`;

// 1. An Owner sets the Channel to Line up: the notice, with no sound, and settings say so.
const set = await fetch(`${BASE}/admin/channels/${ref}?token=${encodeURIComponent(TOKEN)}`, {
  method: "PATCH", body: JSON.stringify({ turns: "line-up" }), headers: { "Content-Type": "application/json" },
});
if (!set.ok) fail(`couldn't set Line up: HTTP ${set.status}`);
const notice = await until(`(() => { const s = ${seen}; return s.detail === "Taking turns is now Line up" && s; })()`);
log("1. set to Line up:", JSON.stringify(notice));
await shot("talk-line-notice.png");
await evaluate(`document.getElementById("gear").click(), true`);
const settings = await until(`(() => {
  const p = document.getElementById("turns-line");
  return !p.hidden && document.getElementById("settings").open && { text: p.innerText, href: document.getElementById("turns-portal").getAttribute("href") };
})()`);
log("   settings:", JSON.stringify(settings));
if (!settings.text.startsWith("Taking turns: Line up") || !settings.text.includes("An Owner or Admin can change this in the Portal") || settings.href !== "portal/#channels") fail(`settings: ${JSON.stringify(settings)}`);
await shot("talk-line-settings.png");
await evaluate(`document.getElementById("settings-close").click(), true`);
await until(`!document.getElementById("settings").open`);
await evaluate(`document.activeElement?.blur(), true`);
const gone = await until(`(() => { const s = ${seen}; return s.detail !== "Taking turns is now Line up" && s; })()`, 7000);
log("   5 s on, the notice has gone:", JSON.stringify(gone));

// 2. Pop talks.
pop.send({ t: "floor" });
if (!(await pop.waitFor((m) => m.t === "granted"))) fail("Pop wasn't granted");
let popStops = talking(pop);
await until(`(() => { const s = ${seen}; return s.word === "LISTENING" && s.who.startsWith("Pop") && s; })()`);
log("2. Pop talks");

// 3. The page taps the space bar: in the Line, next. No WAIT, no busy tone; letting go sends nothing.
await space("keyDown");
const next = await until(`(() => { const s = ${seen}; return s.detail === "You're next" && s; })()`);
const nana = await pop.waitFor((m) => m.t === "line" && m.order.length === 1);
if (!nana) fail("Pop never heard the Line");
const nanaId = nana.order[0];
await space("keyUp");
await sleep(500);
const tapped = await evaluate(seen);
log("3. tapped:", JSON.stringify(next), "let go:", JSON.stringify(tapped));
if (tapped.word !== "LISTENING" || tapped.button !== "IN LINE" || tapped.small !== "Tap to leave" || tapped.detail !== "You're next" || !tapped.who.startsWith("Pop")) fail(`in the Line, let go: ${JSON.stringify(tapped)}`);
if (!same(lineOf(pop), [nanaId])) fail(`letting go left the Line: ${JSON.stringify(lineOf(pop))}`);
await shot("talk-line-next.png");

// 4. Bob taps too: 2nd in line. Everyone hears the Line in order.
bob.send({ t: "floor", line: true });
if (!(await pop.waitFor((m) => m.t === "line" && same(m.order, [nanaId, bob.id])))) fail(`Bob isn't 2nd: ${JSON.stringify(lineOf(pop))}`);
if (bob.got.some((m) => m.t === "denied")) fail("Bob was denied");
const still = await evaluate(seen);
log("4. Bob is 2nd; the page:", JSON.stringify(still));
if (still.detail !== "You're next" || still.button !== "IN LINE") fail(`after Bob: ${JSON.stringify(still)}`);

// 5. Pop ends: the page's turn, with its button up. Two chirps, TALKING, "Your turn: hold to talk" and 5 s.
const chirps = lines.length;
popStops();
pop.send({ t: "end" });
const yours = await until(`(() => { const s = ${seen}; return s.detail === "Your turn: hold to talk" && s; })()`);
const yoursAt = Date.now();
log("5. Pop ended; the page:", JSON.stringify(yours));
if (yours.word !== "TALKING" || !["5", "4"].includes(yours.count) || yours.button === "IN LINE") fail(`your turn: ${JSON.stringify(yours)}`);
if (!lines.slice(chirps).includes("talk: tone chirp-twice")) fail(`no two chirps: ${JSON.stringify(lines.slice(chirps))}`);
log("   tones:", JSON.stringify(lines.slice(chirps).filter((l) => l.startsWith("talk: tone"))));
if (!(await pop.waitFor((m) => m.t === "talking" && m.who === nanaId))) fail("Pop didn't hear the page talking");

// 6. The page holds the space bar within the 5 s: it talks, its Frames from seq 0; the hint goes.
await sleep(1000); // a second to reach the button
const pressedAt = Date.now();
await space("keyDown");
const granted = await until(`(() => { const s = ${seen}; return s.word === "TALKING" && s.detail === "Bob is waiting" && s; })()`).catch((e) => fail(`${e.message}\nPop heard: ${JSON.stringify(pop.got.filter((m) => m.t !== "transcript"))}`));
log(`6. held ${((pressedAt - yoursAt) / 1000).toFixed(1)} s into the window; the page:`, JSON.stringify(granted));
await sleep(400);
const heard = pop.frames.map((b) => readFrame(new Uint8Array(b))).filter((f) => f.sender === nanaId);
log(`   Pop heard ${heard.length} Frames from the page, first seq ${heard[0]?.seq}`);
if (!heard.length || heard[0].seq !== 0) fail("the page's Frames didn't come from seq 0");
if (pop.got.some((m) => m.t === "end" && m.who === nanaId)) fail("the page's turn ended before it talked");
await shot("talk-line-granted.png");

// 7. The page lets go: Bob is granted, the Floor passing in order.
await space("keyUp");
if (!(await bob.waitFor((m) => m.t === "granted", 3000))) fail("Bob wasn't granted after the page");
const bobStops = talking(bob);
if (!(await pop.waitFor((m) => m.t === "line" && m.order.length === 0))) fail("the Line didn't empty");
await until(`(() => { const s = ${seen}; return s.word === "LISTENING" && s.who.startsWith("Bob") && s; })()`);
log("7. let go: Bob talks");

// 8. The page taps during Bob's Turn and lets go: in the Line. Another tap leaves it, quietly.
pop.got.length = 0;
await space("keyDown");
await space("keyUp");
await until(`(() => { const s = ${seen}; return s.detail === "You're next" && s; })()`);
if (!(await pop.waitFor((m) => m.t === "line" && same(m.order, [nanaId])))) fail("the tap didn't join the Line");
await space("keyDown");
await space("keyUp");
if (!(await pop.waitFor((m) => m.t === "line" && m.order.length === 0))) fail("another tap didn't leave the Line");
const after = await until(`(() => { const s = ${seen}; return s.word === "LISTENING" && s.button !== "IN LINE" && s; })()`);
log("8. tapped in, and tapped out:", JSON.stringify(after));
if (after.detail === "You're next") fail(`still shows its place: ${JSON.stringify(after)}`);

// 9. It taps in again, Bob ends, and the page lets its turn pass: "Missed your turn", for 5 s.
pop.got.length = 0;
const framesBefore = pop.frames.length;
await space("keyDown");
await space("keyUp");
if (!(await pop.waitFor((m) => m.t === "line" && same(m.order, [nanaId])))) fail("the tap didn't join the Line again");
bobStops();
bob.send({ t: "end" });
const yours2 = await until(`(() => { const s = ${seen}; return s.detail === "Your turn: hold to talk" && s; })()`);
await shot("talk-line-your-turn.png"); // its person is away: no hurry
log("9. its turn again, button up:", JSON.stringify(yours2));
const missed = await until(`(() => { const s = ${seen}; return s.detail === "Missed your turn" && s; })()`, 8000);
const silence = await pop.waitFor((m) => m.t === "end" && m.who === nanaId, 3000);
log("   let its turn pass:", JSON.stringify(missed), "Pop heard", JSON.stringify(silence));
if (missed.word !== "READY" || silence?.reason !== "silence") fail(`missed: ${JSON.stringify(missed)} ${JSON.stringify(silence)}`);
if (pop.frames.slice(framesBefore).map((b) => readFrame(new Uint8Array(b))).some((f) => f.sender === nanaId)) fail("a missed turn sent Frames");
await shot("talk-line-missed.png");
await until(`(() => { const s = ${seen}; return s.detail !== "Missed your turn" && s; })()`, 7000);
log("   5 s on, it has gone");

await pop.close();
await bob.close();
log(`all good; screenshots in ${SHOTS}`);
process.exit(0);
