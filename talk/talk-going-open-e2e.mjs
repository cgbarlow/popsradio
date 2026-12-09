// talk.html going open, end to end in headless Chrome (#653, RFC 0012): a browser Radio, Nana,
// hears core/vectors/vad/speech.wav as its microphone (Chrome's fake capture, looped). Switched
// to OPEN it shows the red band and sends `open`; a test Radio, Pop, sees it open, then hears an
// open Turn from it with no button pressed: `talking`, Frames, `end`. Then Pop presses during
// Nana's next open Turn: the open Turn yields (`end` reason `yield`), Pop is granted, and Nana
// shows LISTENING with Pop's name. Back at PUSH, Nana sends `open` off and nothing more.
//
// Needs the Channel service with open (#645, #646) under `wrangler dev`, the site served, and
// Chrome or Chromium:
//   (cd service && npx wrangler dev --local --port 8787 --ip 127.0.0.1 --var ADMIN_PLACEHOLDER:on)
//   python3 -m http.server 8091 --bind 127.0.0.1
//   node talk/talk-going-open-e2e.mjs      (BASE, SITE_PORT and CDP_PORT for other ports)
// Screenshots go to $SHOTS (default: the system temp folder). Chrome is $CHROME, or chromium.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { makeChannel, radio, sleep, readFrame, frame, TOKEN, BASE } from "../service/test/radio.mjs";
import { pageTools } from "./e2e-page.mjs";

const SHOTS = process.env.SHOTS ?? tmpdir();
const CDP_PORT = Number(process.env.CDP_PORT ?? 9337);
const SITE = `http://127.0.0.1:${process.env.SITE_PORT ?? 8091}`;
const WAV = join(dirname(fileURLToPath(import.meta.url)), "..", "core", "vectors", "vad", "speech.wav");
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const fail = (why) => { throw new Error(why); };

const name = `going-open-${Math.random().toString(36).slice(2, 7)}`;
await makeChannel(name);
log("Channel", name);

const pop = radio(name, "Pop", { protocols: ["overline.v1"] });
if (!(await pop.opened)) fail("Pop couldn't join");
const popJoined = await pop.waitFor((m) => m.t === "joined");
log("Pop joined as", popJoined.you);

const profile = mkdtempSync(join(tmpdir(), "talk-going-open-e2e-"));
const chrome = spawn(process.env.CHROME ?? "chromium", [
  "--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, "--no-first-run",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${WAV}`,
  "--autoplay-policy=no-user-gesture-required", "--mute-audio",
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
const nana = (await pop.waitFor((m) => m.t === "member" && m.present && m.name === "Nana", 5000))?.id ?? fail("Nana never came on");
log("Nana is", nana);

const seen = `({
  word: document.getElementById("word").textContent,
  who: document.getElementById("who").innerText,
  detail: document.getElementById("detail").innerText,
  band: document.getElementById("open-band").hidden ? "" : document.getElementById("open-band").innerText,
  switch: document.getElementById("open-switch").getAttribute("aria-checked"),
  talk: document.getElementById("talk").textContent,
})`;

// 1. At PUSH, the microphone hears speech and nothing is sent.
await sleep(4000);
if (pop.got.some((m) => m.t === "talking" && m.who === nana) || pop.frames.length) fail("Nana sent a Turn at PUSH");
const push = await evaluate(seen);
log("1. at PUSH:", JSON.stringify(push));
if (push.switch !== "false" || push.band || push.talk !== "HOLD TO TALK") fail(`at PUSH: ${JSON.stringify(push)}`);

// 2. The switch to OPEN: the band, the words, and `open` to Pop.
await evaluate(`document.getElementById("open-switch").click(), true`);
const opened = await until(`(() => { const s = ${seen}; return s.band && s; })()`);
log("2. OPEN:", JSON.stringify(opened));
if (opened.band !== `OPEN · #${name}` || opened.switch !== "true" || opened.talk !== "HOLD 3 S TO PAUSE") fail(`at OPEN: ${JSON.stringify(opened)}`);
if (!(await pop.waitFor((m) => m.t === "open" && m.who === nana && m.on === true, 5000))) fail("Pop never saw Nana open");
const words = await until(`(() => { const s = ${seen}; return s.detail.startsWith("Channel open to") && s; })()`);
if (words.detail !== `Channel open to ${name}. Everyone on this channel can hear you`) fail(`the words: ${words.detail}`);
log("2. Pop sees Nana open; Nana says:", words.detail);
await shot("talk-going-open-band.png");

// 3. An open Turn, with no button: talking, Frames from seq 0, end.
const talking = await pop.waitFor((m) => m.t === "talking" && m.who === nana, 20000) ?? fail("no open Turn from Nana");
const talkingAt = pop.got.indexOf(talking);
const onAir = await until(`(() => { const s = ${seen}; return s.word === "TALKING" && s; })()`, 5000);
log("3. Nana TALKING:", JSON.stringify(onAir));
await shot("talk-going-open-talking.png");
const ended = await pop.waitFor((m, i) => m.t === "end" && m.who === nana && pop.got.indexOf(m) > talkingAt, 35000) ?? fail("the open Turn never ended");
const heard = pop.frames.map(readFrame).filter((f) => f.sender === nana);
const spurt = heard[0]?.spurt;
const first = heard.filter((f) => f.spurt === spurt);
log(`3. Pop heard ${first.length} Frames of Nana's open Turn (spurt ${spurt}), seq ${first[0]?.seq}..${first.at(-1)?.seq}, then end (${ended.reason})`);
if (first.length < 50 || first[0].seq !== 0) fail(`the open Turn's Frames: ${first.length}, first seq ${first[0]?.seq}`);
if (ended.reason !== "end") fail(`ended with ${ended.reason}, not end`);
if (!first.some((f) => f.samples.some((s) => Math.abs(s) > 1000))) fail("the open Turn was silent");

// 4. Pop presses during Nana's next open Turn: it yields, and Pop has the Floor.
const before = pop.got.length;
const next = await pop.waitFor((m) => m.t === "talking" && m.who === nana && pop.got.indexOf(m) >= before, 20000) ?? fail("no second open Turn");
log("4. Nana's next open Turn; Pop presses");
pop.send({ t: "floor" });
const answer = await pop.waitFor((m) => (m.t === "granted" || m.t === "denied") && pop.got.indexOf(m) > pop.got.indexOf(next), 3000);
if (answer?.t !== "granted") fail(`Pop's press got ${JSON.stringify(answer)}`);
let seq = 0; // Pop talks: a Frame every 20 ms, so the Turn lasts until Pop lets go
const popTalks = setInterval(() => pop.ws.send(frame(popJoined.you, 0, seq++)), 20);
const yielded = pop.got.slice(before).find((m) => m.t === "end" && m.who === nana);
if (yielded?.reason !== "yield") fail(`Nana's open Turn ended with ${JSON.stringify(yielded)}, not yield`);
const listening = await until(`(() => { const s = ${seen}; return s.word === "LISTENING" && s; })()`, 5000);
log("4. yielded; Nana shows:", JSON.stringify(listening));
if (listening.who !== "Pop") fail(`LISTENING to ${listening.who}`);
await shot("talk-going-open-yielded.png");
const nanaAfter = pop.frames.length;
await sleep(500);
const late = pop.frames.slice(nanaAfter).map(readFrame).filter((f) => f.sender === nana);
if (late.length) fail(`${late.length} Frames from Nana after the yield`);
clearInterval(popTalks);
pop.send({ t: "end" });
await pop.waitFor((m) => m.t === "end" && m.who === popJoined.you, 3000);

// 5. Back to PUSH: `open` off, "Channel closed", the band gone, and no more Turns.
await evaluate(`document.getElementById("open-switch").click(), true`);
if (!(await pop.waitFor((m) => m.t === "open" && m.who === nana && m.on === false, 5000))) fail("Pop never saw Nana close");
const closed = await until(`(() => { const s = ${seen}; return !s.band && s.switch === "false" && s; })()`);
log("5. PUSH:", JSON.stringify(closed));
if (closed.detail !== "Channel closed" || closed.talk !== "HOLD TO TALK") fail(`back at PUSH: ${JSON.stringify(closed)}`);
const quietFrom = pop.frames.length;
await sleep(4000);
if (pop.frames.slice(quietFrom).map(readFrame).some((f) => f.sender === nana)) fail("Nana sent Frames at PUSH");

log(`all good; screenshots in ${SHOTS}`);
await pop.close();
process.exit(0);
