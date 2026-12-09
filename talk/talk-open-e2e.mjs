// Who is open, on talk.html, end to end in headless Chrome (#651, RFC 0012): a test Radio,
// Pop, goes open; a browser that joins after sees "Pop · OPEN" in its list and READY's line
// "Pop is open"; Pop closing shows "Pop closed the Channel", and opening again "Pop opened the
// Channel", each for 5 s. Then the page goes open itself (#726, RFC 0014): a tap shows "Just talk.
// Hold for 3 seconds to pause"; a 3 s hold of the space bar fills a bar and pauses, PAUSED reading
// "Paused. Hold for 3 seconds to carry on"; another carries on. Its open Turns are
// talk-going-open-e2e.mjs's, and the tap into the Line talk-line-e2e.mjs's.
//
// Needs the Channel service with open (#645) under `wrangler dev`, the site served, and Chrome
// or Chromium:
//   (cd service && npx wrangler dev --local --port 8787 --ip 127.0.0.1 --var ADMIN_PLACEHOLDER:on)
//   python3 -m http.server 8091 --bind 127.0.0.1
//   node talk/talk-open-e2e.mjs           (BASE, SITE_PORT and CDP_PORT for other ports)
// Screenshots go to $SHOTS (default: the system temp folder). Chrome is $CHROME, or chromium.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeChannel, radio, sleep, TOKEN, BASE } from "../service/test/radio.mjs";
import { pageTools } from "./e2e-page.mjs";

const SHOTS = process.env.SHOTS ?? tmpdir();
const CDP_PORT = Number(process.env.CDP_PORT ?? 9336);
const SITE = `http://127.0.0.1:${process.env.SITE_PORT ?? 8091}`;
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const fail = (why) => { throw new Error(why); };

const name = `open-${Math.random().toString(36).slice(2, 7)}`;
await makeChannel(name);
log("Channel", name);

// 1. Pop goes open before the browser comes on, so the browser learns it from joined.
const pop = radio(name, "Pop", { protocols: ["overline.v1"] });
if (!(await pop.opened)) fail("Pop couldn't join");
const popJoined = await pop.waitFor((m) => m.t === "joined");
pop.send({ t: "open", on: true });
if (!(await pop.waitFor((m) => m.t === "open" && m.on === true && m.who === popJoined.you))) fail("Pop's open had no receipt: does this service know open (#645)?");
log("1. Pop is open");

const profile = mkdtempSync(join(tmpdir(), "talk-open-e2e-"));
const chrome = spawn(process.env.CHROME ?? "chromium", [
  "--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, "--no-first-run",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--mute-audio",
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
  if (m.method === "Page.screencastFrame") onFrame?.(m.params);
};
let onFrame = null; // the screencast's frames, while the hold is filmed
const send = (method, params = {}, sessionId) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });
const { result: { targetId } } = await send("Target.createTarget", { url: "about:blank" });
const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
const cdp = (method, params) => send(method, params, sessionId);
const { evaluate, until } = pageTools(cdp, lines);
const shot = (file) => cdp("Page.captureScreenshot", { format: "png" }).then((r) => writeFileSync(join(SHOTS, file), Buffer.from(r.result.data, "base64")));
await cdp("Runtime.enable");
await cdp("Page.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 400, height: 820, deviceScaleFactor: 2, mobile: false });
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

const seen = `({
  word: document.getElementById("word").textContent,
  line: document.getElementById("who").innerText,
  notice: document.getElementById("mode").hidden ? "" : document.getElementById("opened").innerText,
  members: [...document.querySelectorAll("#members li")].map((li) => li.innerText),
  bdi: document.querySelector("#who bdi")?.textContent ?? null,
})`;

// 2. Joined with Pop open: the list and READY's line say so; no notice, since nothing changed.
const joined = await until(`(() => { const s = ${seen}; return s.members.includes("Pop · OPEN") && s; })()`);
log("2. joined:", JSON.stringify(joined));
if (joined.line !== "Pop is open" || joined.bdi !== "Pop" || joined.notice) fail(`after joined: ${JSON.stringify(joined)}`);
await shot("talk-open-joined.png");

// 3. Pop closes: the notice, and no OPEN.
pop.send({ t: "open", on: false });
const closed = await until(`(() => { const s = ${seen}; return s.notice === "Pop closed the Channel" && s; })()`);
log("3. Pop closed:", JSON.stringify(closed));
if (closed.line !== "" || !closed.members.includes("Pop")) fail(`after closing: ${JSON.stringify(closed)}`);

// 4. Pop opens again: the notice, OPEN, and READY's line.
pop.send({ t: "open", on: true });
const opened = await until(`(() => { const s = ${seen}; return s.notice === "Pop opened the Channel" && s; })()`);
log("4. Pop opened:", JSON.stringify(opened));
if (opened.line !== "Pop is open" || !opened.members.includes("Pop · OPEN")) fail(`after opening: ${JSON.stringify(opened)}`);
await shot("talk-open-opened.png");

// 5. The notice goes after 5 s; Pop is still shown open.
await sleep(4500);
const still = await evaluate(seen);
if (still.notice !== "Pop opened the Channel") fail(`the notice went before 5 s: ${JSON.stringify(still)}`);
const later = await until(`(() => { const s = ${seen}; return !s.notice && s; })()`, 2000);
log("5. 5 s on:", JSON.stringify(later));
if (later.notice || later.line !== "Pop is open") fail(`5 s on: ${JSON.stringify(later)}`);

// 6. The page goes open itself (#726, RFC 0014): a tap only shows "Just talk. Hold for 3 seconds to
// pause", with no sound; a 3 s hold of the space bar fills a bar along the button and pauses at 3 s;
// paused, a tap shows "Paused. Hold for 3 seconds to carry on"; another 3 s hold carries on.
await cdp("Emulation.setFocusEmulationEnabled", { enabled: true }); // a blur would let go of the button
await evaluate(`document.activeElement?.blur(), true`);
const space = (type) => cdp("Input.dispatchKeyEvent", { type, code: "Space", key: " ", windowsVirtualKeyCode: 32 });
const nanaId = (await pop.waitFor((m) => m.t === "member" && m.present && m.name === "Nana", 5000))?.id ?? fail("Pop never saw Nana");
const mine = `({
  word: document.getElementById("word").textContent,
  detail: document.getElementById("detail").innerText,
  talk: document.getElementById("talk").textContent,
  holding: document.getElementById("talk").classList.contains("holding"),
  fill: Number(document.getElementById("talk").style.getPropertyValue("--fill") || 0),
})`;
await evaluate(`document.getElementById("open-switch").click(), true`);
if (!(await pop.waitFor((m) => m.t === "open" && m.who === nanaId && m.on === true, 5000))) fail("Pop never saw the page open");
const atOpen = await until(`(() => { const s = ${mine}; return s.talk === "HOLD 3 S TO PAUSE" && s; })()`);
log("6. the page is open:", JSON.stringify(atOpen));
await sleep(1500); // the words said on going open: speech can hold up the page while it talks
const sends = pop.got.length;
await space("keyDown");
await sleep(300);
await space("keyUp");
const hinted = await until(`(() => { const s = ${mine}; return s.detail === "Just talk. Hold for 3 seconds to pause" && s; })()`);
log("   a tap:", JSON.stringify(hinted));
if (pop.got.slice(sends).some((m) => m.t === "open" && m.who === nanaId)) fail("a tap paused it");
await sleep(4000); // the rest of the words, so the screenshot mid-hold isn't held up
// A screenshot waits until the hold is over here, so the bar is taken from a screencast's frames.
let lastFrame = null;
onFrame = (f) => { lastFrame = f.data; cdp("Page.screencastFrameAck", { sessionId: f.sessionId }); };
await cdp("Page.startScreencast", { format: "png", everyNthFrame: 1 });
await space("keyDown");
await sleep(1500);
const filling = await evaluate(mine);
const filmed = lastFrame;
log("   held 1.5 s:", JSON.stringify(filling));
if (!filling.holding || filling.word === "PAUSED" || !(filling.fill > 0.3 && filling.fill < 0.9)) fail(`the hold, filling: ${JSON.stringify(filling)}`);
if (!filmed) fail("no screencast frame of the hold");
writeFileSync(join(SHOTS, "talk-open-hold-filling.png"), Buffer.from(filmed, "base64"));
await cdp("Page.stopScreencast");
onFrame = null;
const paused = await pop.waitFor((m) => m.t === "open" && m.who === nanaId && m.on === false, 3000) ?? fail("3 s held: no open off");
const pausedSeen = await until(`(() => { const s = ${mine}; return s.word === "PAUSED" && s; })()`);
await space("keyUp");
log("   held 3 s: Pop heard", JSON.stringify(paused), "the page:", JSON.stringify(pausedSeen));
if (pausedSeen.detail !== "Paused. Hold for 3 seconds to carry on" || pausedSeen.talk !== "HOLD 3 S TO CARRY ON") fail(`PAUSED: ${JSON.stringify(pausedSeen)}`);
await shot("talk-open-paused.png");
await space("keyDown");
await sleep(300);
await space("keyUp");
await sleep(300);
const pausedTap = await evaluate(mine);
log("   a tap while paused:", JSON.stringify(pausedTap));
if (pausedTap.word !== "PAUSED" || pausedTap.detail !== "Paused. Hold for 3 seconds to carry on") fail(`a tap while paused: ${JSON.stringify(pausedTap)}`);
await space("keyDown");
const resumed = await pop.waitFor((m) => m.t === "open" && m.who === nanaId && m.on === true && pop.got.indexOf(m) > pop.got.indexOf(paused), 4000) ?? fail("3 s held again: no open on");
await space("keyUp");
const carried = await until(`(() => { const s = ${mine}; return s.talk === "HOLD 3 S TO PAUSE" && s; })()`);
log("   held 3 s again: carried on;", JSON.stringify(resumed), JSON.stringify(carried));
await evaluate(`document.getElementById("open-switch").click(), true`); // back to PUSH
await pop.waitFor((m) => m.t === "open" && m.who === nanaId && m.on === false && pop.got.indexOf(m) > pop.got.indexOf(resumed), 5000);

// 7. Pop leaves: no longer listed, so no longer open.
await pop.close();
const left = await until(`(() => { const s = ${seen}; return s.members.length === 1 && s; })()`);
log("7. Pop left:", JSON.stringify(left));
if (left.line !== "") fail(`after Pop left: ${JSON.stringify(left)}`);

log(`all good; screenshots in ${SHOTS}`);
process.exit(0);
