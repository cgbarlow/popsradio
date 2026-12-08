// Writing and sending a Note on talk.html, end to end in headless Chrome (#605, RFC 0011):
// two browsers join one Channel by name; a Note typed in one shows in the other, and in its
// own list once its receipt comes. The space bar types a space in the field, never talks. A
// Note with no receipt reads "Not sent" after 5 s, and a tap sends it again. The countdown
// shows once 50 are left. Chrome is muted, with a fake microphone.
//
// Needs the Channel service with Notes (#602) under `wrangler dev` with ADMIN_PLACEHOLDER on,
// the site served, and Chrome or Chromium:
//   (cd service && npx wrangler dev --local --port 8787 --ip 127.0.0.1 --var ADMIN_PLACEHOLDER:on)
//   python3 -m http.server 8091 --bind 127.0.0.1
//   node talk/talk-notes-e2e.mjs          (BASE, SITE_PORT and CDP_PORT for other ports)
// It prints each step; screenshots go to $SHOTS (default: the system temp folder). Chrome or
// Chromium is $CHROME, or chromium on the PATH.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeChannel, sleep, TOKEN, BASE } from "../service/test/radio.mjs";
import { pageTools } from "./e2e-page.mjs";

const SHOTS = process.env.SHOTS ?? tmpdir();
const CDP_PORT = Number(process.env.CDP_PORT ?? 9335);
const SITE = `http://127.0.0.1:${process.env.SITE_PORT ?? 8091}`;
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);

const name = `notes-${Math.random().toString(36).slice(2, 7)}`;
await makeChannel(name);
log("Channel", name);

const profile = mkdtempSync(join(tmpdir(), "talk-notes-e2e-"));
const chrome = spawn(process.env.CHROME ?? "chromium", [
  "--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, "--no-first-run",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--mute-audio",
  "--autoplay-policy=no-user-gesture-required", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "about:blank",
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
const consoles = new Map(); // sessionId -> its page's console lines
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  const lines = consoles.get(m.sessionId);
  if (lines && m.method === "Runtime.consoleAPICalled") lines.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  if (lines && m.method === "Runtime.exceptionThrown") lines.push("EXCEPTION " + JSON.stringify(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
};
const send = (method, params = {}, sessionId) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });

/** A browser of its own (its own localStorage), joined to the Channel by name as `who`. */
async function browser(who) {
  const { result: { browserContextId } } = await send("Target.createBrowserContext");
  const { result: { targetId } } = await send("Target.createTarget", { url: "about:blank", browserContextId });
  const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
  const lines = [];
  consoles.set(sessionId, lines);
  const cdp = (method, params) => send(method, params, sessionId);
  const tools = pageTools(cdp, lines);
  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 400, height: 820, deviceScaleFactor: 2, mobile: false });
  await cdp("Page.navigate", { url: `${SITE}/talk.html?base=${BASE}&channel=${name}&by-name&debug` });
  await tools.until(`!document.getElementById("setup").hidden`);
  await tools.evaluate(`(() => {
    document.getElementById("name").value = ${JSON.stringify(who)};
    document.getElementById("channel").value = ${JSON.stringify(name)};
    document.getElementById("token").value = ${JSON.stringify(TOKEN)};
    document.getElementById("setup").requestSubmit();
    return true;
  })()`);
  await tools.until(`document.getElementById("word").textContent === "READY"`);
  const shot = (file) => cdp("Page.captureScreenshot", { format: "png" }).then((r) => writeFileSync(join(SHOTS, file), Buffer.from(r.result.data, "base64")));
  const key = (k) => cdp("Input.dispatchKeyEvent", { type: "keyDown", ...k }).then(() => cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k.key, code: k.code, windowsVirtualKeyCode: k.windowsVirtualKeyCode }));
  return { ...tools, cdp, shot, key, type: (text) => cdp("Input.insertText", { text }) };
}

const fail = (why) => { throw new Error(why); };
const rows = `[...document.querySelectorAll("#transcripts li")].map((li) => li.className + " | " + li.innerText.replace(/\\s+/g, " ").trim())`;

const a = await browser("Pat");
const b = await browser("Nana");
await a.until(`document.getElementById("members").children.length === 2`);
log("1. Pat and Nana are on", name);

// 2. The field is under the Transcripts, labelled "Write a note", and on the Channel it's enabled.
const field = await a.evaluate(`(() => { const f = document.getElementById("note"); return { disabled: f.disabled, placeholder: f.placeholder, label: f.labels[0]?.textContent, send: document.getElementById("note-send").textContent, sendDisabled: document.getElementById("note-send").disabled }; })()`);
if (field.disabled || field.label !== "Write a note" || field.placeholder !== "Write a note" || field.send !== "Send") fail(`the field: ${JSON.stringify(field)}`);
if (!field.sendDisabled) fail("Send is enabled with nothing written");
log("2. field:", JSON.stringify(field));

// 3. Typing, with the space bar: a space in the field, and no Turn asked for.
await a.evaluate(`document.getElementById("note").focus(), true`);
await a.type("On");
await a.key({ key: " ", code: "Space", text: " ", windowsVirtualKeyCode: 32 });
await a.type("my");
await a.key({ key: " ", code: "Space", text: " ", windowsVirtualKeyCode: 32 });
await a.type("way");
const typed = await a.evaluate(`({ value: document.getElementById("note").value, word: document.getElementById("word").textContent, down: document.getElementById("talk").classList.contains("down") })`);
if (typed.value !== "On my way" || typed.word !== "READY" || typed.down) fail(`the space bar in the field: ${JSON.stringify(typed)}`);
log("3. typed with the space bar:", JSON.stringify(typed));

// 4. Return sends it: Pat's shows at once, then Nana sees "✎ Pat: On my way".
await a.key({ key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 });
const right = await a.evaluate(`({ value: document.getElementById("note").value, rows: ${rows} })`);
log("4. Return sent it; Pat's list straight after:", JSON.stringify(right));
if (right.value !== "") fail("the field didn't empty");
const seen = await b.until(`(${rows}).find((r) => r.includes("note") && r.includes("On my way"))`);
log("   Nana sees:", seen);
if (!/✎ Pat/.test(seen)) fail(`no pencil and name on Nana's row: ${seen}`);
const mine = await a.until(`(() => { const r = ${rows}; return !r.some((x) => x.includes("pending")) && r.find((x) => x.includes("note") && x.includes("On my way")); })()`);
log("   Pat's receipt came: his row is", mine);
await a.shot("talk-notes-sent.png");
await b.shot("talk-notes-received.png");

// 5. The countdown from 50 left, and Send off over 500.
await a.evaluate(`document.getElementById("note").focus(), true`);
await a.type("x".repeat(460));
const at460 = await a.evaluate(`({ left: document.getElementById("note-left").textContent, send: !document.getElementById("note-send").disabled })`);
await a.shot("talk-notes-countdown.png");
await a.type("x".repeat(45));
const at505 = await a.evaluate(`({ left: document.getElementById("note-left").textContent, send: !document.getElementById("note-send").disabled })`);
if (at460.left !== "40" || !at460.send || at505.left !== "-5" || at505.send) fail(`the countdown: ${JSON.stringify({ at460, at505 })}`);
await a.key({ key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 });
if ((await a.evaluate(`document.getElementById("note").value.length`)) !== 505) fail("a Note over 500 went");
await a.evaluate(`document.getElementById("note").value = ""; document.getElementById("note").dispatchEvent(new Event("input")); true`);
log("5. countdown at 460:", JSON.stringify(at460), "| at 505:", JSON.stringify(at505), "and Return sends nothing");

// 6. No receipt: the connection eats it, as a service that predates Notes would. "Not sent"
// after 5 s; a tap sends it again, and this time it comes back.
await a.evaluate(`(() => { const r = talkDebug.radio(); r.sendNote = () => true; return true; })()`);
await a.evaluate(`document.getElementById("note").value = "Back by six"; document.getElementById("note-box").requestSubmit(); true`);
const sending = await a.until(`(${rows}).find((r) => r.includes("pending") && r.includes("Sending…"))`, 2000);
log("6. no receipt:", sending);
await a.shot("talk-notes-sending.png");
const notSent = await a.until(`(${rows}).find((r) => r.includes("not-sent") && r.includes("Not sent · tap to send again"))`, 7000);
log("   after 5 s:", notSent);
await a.shot("talk-notes-not-sent.png");
await a.evaluate(`delete talkDebug.radio().sendNote; document.querySelector("#transcripts li.not-sent").click(); true`);
await b.until(`(${rows}).find((r) => r.includes("note") && r.includes("Back by six"))`);
await a.until(`(() => { const r = ${rows}; return !r.some((x) => x.includes("pending")) && r.find((x) => x.includes("Back by six")); })()`);
log("   tapped: sent again, Nana has it, and Pat's receipt came");

// 7. Private doesn't disable the field.
await a.evaluate(`document.getElementById("private").click(), true`);
await a.until(`document.getElementById("radio").classList.contains("private")`);
if (await a.evaluate(`document.getElementById("note").disabled`)) fail("Private disabled the field");
log("7. Private on: the field is still enabled");
await a.evaluate(`document.getElementById("private").click(), true`);

log("PASS");
process.exit(0);
