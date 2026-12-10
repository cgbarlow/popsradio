// talk.html as a paired Radio, end to end in headless Chromium (#284): it shows its Pairing
// code, an Admin claims it through the admin API, it joins its Channel by reference, sends
// a Turn (with its Transcript) and plays one, follows a rename, and when removed goes back
// to its pairing screen with a new key. Chromium is muted, with a fake microphone: nothing
// is played aloud or recorded.
//
// Needs the Channel service with pairing (#206) and joining by reference (#207), under
// `wrangler dev` with ADMIN_PLACEHOLDER on, the site served on port 8091, and chromium:
//   (cd service && npx wrangler dev --local --port 8787 --ip 127.0.0.1 --var "FAKE_TRANSCRIPT:Dinner's at six" --var ADMIN_PLACEHOLDER:on)
//   python3 -m http.server 8091 --bind 127.0.0.1
//   node talk/talk-pairing-e2e.mjs        (BASE, SITE_PORT and CDP_PORT for other ports)
// It prints each step; screenshots go to $SHOTS (default: the system temp folder). Chrome or
// Chromium is $CHROME, or chromium on the PATH.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { radio, makeChannel, pcmFrame, sleep, TOKEN, BASE } from "../service/test/radio.mjs";
import { pageTools } from "./e2e-page.mjs";

const SHOTS = process.env.SHOTS ?? tmpdir();

const CDP_PORT = Number(process.env.CDP_PORT ?? 9333);
const PAGE = `http://127.0.0.1:${process.env.SITE_PORT ?? 8091}/talk.html?base=${BASE}&debug`;
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const admin = (path, init = {}) => fetch(`${BASE}/admin/${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(TOKEN)}`, { ...init, headers: { "Content-Type": "application/json" } });

const name = `e2e-${Math.random().toString(36).slice(2, 7)}`;
const ref = await makeChannel(name);
log("Channel", name, ref);

const profile = mkdtempSync(join(tmpdir(), "talk-e2e-"));
const chrome = spawn(process.env.CHROME ?? "chromium", [
  "--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, "--no-first-run",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--mute-audio",
  "--autoplay-policy=no-user-gesture-required", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "about:blank",
], { stdio: "ignore" });
process.on("exit", () => chrome.kill());
// The pairing screen stops polling while the page is hidden (RFC 0003), and a headless
// page can count as hidden: the flags above and focus emulation below keep it visible.
let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json(); break; } catch { await sleep(200); }
}
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const consoleLines = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled") consoleLines.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  if (m.method === "Runtime.exceptionThrown") consoleLines.push("EXCEPTION " + JSON.stringify(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
};
const cdp = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const { evaluate, until, slowDown } = pageTools(cdp, consoleLines);
const keyPub = () => evaluate(`new Promise((ok) => { const q = indexedDB.open("popsradio-talk", 1); q.onsuccess = () => { const g = q.result.transaction("keys").objectStore("keys").get("radio"); g.onsuccess = () => ok(g.result?.pub ?? null); }; })`);

const shot = (file) => cdp("Page.captureScreenshot", { format: "png" }).then((r) => writeFileSync(join(SHOTS, file), Buffer.from(r.result.data, "base64")));

await cdp("Runtime.enable");
await cdp("Page.enable");
await slowDown(log);
// The microphone's permission, not yet answered (#527): while localStorage e2e-mic-held is
// "1", getUserMedia waits for __mic.answer(), as a browser's prompt does. And every WebSocket
// the page makes is counted, so a second connection for one Radio shows.
await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.__mic = { calls: 0, waiting: false, answer: () => {} };
  navigator.mediaDevices.getUserMedia = (c) => {
    __mic.calls++;
    if (localStorage.getItem("e2e-mic-held") !== "1") return real(c);
    __mic.waiting = true;
    return new Promise((ok, no) => { __mic.answer = () => { __mic.waiting = false; real(c).then(ok, no); }; });
  };
  const WS = window.WebSocket;
  window.__sockets = 0;
  window.WebSocket = class extends WS { constructor(...a) { super(...a); window.__sockets++; } };
})();` });
await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
await cdp("Emulation.setDeviceMetricsOverride", { width: 400, height: 820, deviceScaleFactor: 2, mobile: false });
await cdp("Page.navigate", { url: PAGE });

// 1. Unpaired: the pairing screen, with a code and a QR code.
const code = await until(`!document.getElementById("pairing").hidden && /^[2-9A-Z]{3} [2-9A-Z]{3}$/.test(document.getElementById("code").textContent) && document.getElementById("code").textContent`);
const qr = await evaluate(`document.querySelector("#qr svg") ? document.querySelector("#qr svg").outerHTML.length : 0`);
const note = await evaluate(`document.getElementById("pair-note").textContent`);
const firstKey = await keyPub();
log("1. pairing screen shows code", code, "| QR svg bytes", qr, "|", note, "| key", firstKey.slice(0, 8) + "…");
await shot("talk-e2e-pairing.png");

// 2. The Admin adds it (the admin API's claim, as the Portal does).
const claim = await admin("radios", { method: "POST", body: JSON.stringify({ code: code.replace(" ", "").toLowerCase(), name: `E2E browser ${name.slice(4)}`, channels: [ref] }) });
const added = await claim.json();
log("2. Admin claims the code:", claim.status, added.name, added.ref);

// 3. Within a poll (5 s), the page hears it was added, gets its list and offers the Channel.
const options = await until(`!document.getElementById("setup").hidden && [...document.getElementById("pick").options].map((o) => o.text + "=" + o.value).join(",")`, 12000);
const intro = await evaluate(`document.getElementById("intro").textContent`);
log("3. list offered:", options, "|", intro);
await shot("talk-e2e-list.png");

// 4. Join by reference (the Join tap), with no test token: the signature is enough (#503).
if (!(await evaluate(`document.getElementById("token-label").hidden`))) throw new Error("the paired setup asks for the test token");
await evaluate(`document.getElementById("token").value = ""; document.getElementById("setup").requestSubmit(); true`);
await until(`document.getElementById("word").textContent === "READY"`);
log("4. joined:", await evaluate(`document.getElementById("where").textContent`));
// READY sits in the middle of the face (#595): no empty lines under it push it up.
const face = await evaluate(`(() => { const f = document.getElementById("face").getBoundingClientRect(), w = document.getElementById("word").getBoundingClientRect(); return Math.round((w.top + w.bottom) / 2 - (f.top + f.bottom) / 2) + 0; })()`); // + 0: never -0, which comes back as no value
if (typeof face !== "number" || Math.abs(face) > 2) throw new Error(`READY is ${face} px off the face's middle`);
log("   READY is", face, "px off the face's middle");
await shot("talk-e2e-ready.png");
// Names in <bdi> (#559): the Channel's name and the Radio's, each isolated from the line.
const isolated = await evaluate(`[...document.querySelectorAll("#where bdi, #members bdi")].map((b) => b.textContent)`);
if (!isolated.includes(name)) throw new Error(`the Channel's name isn't in a <bdi>: ${JSON.stringify(isolated)}`);
log("   names in <bdi>:", isolated.join(" | "));
const joinLine = (await evaluate(`talkDebug.radio().ws.url`)).replace(/token=[^&]*/, "token=…");
log("   join URL:", joinLine.replace(/sig=.*/, "sig=…"));

// 4b. A Channel link a paired browser is a Member of joins it at once, with no Join tap (#521),
// and before the microphone: its permission isn't answered yet, and the page doesn't ask for
// it on the link (#527). One connection, and a Join tap meanwhile makes no second one.
await evaluate(`localStorage.setItem("e2e-mic-held", "1"); true`);
await cdp("Page.navigate", { url: `${PAGE}&channel=${name}` });
await until(`document.getElementById("word").textContent === "READY"`, 12000);
const linkJoined = await evaluate(`document.getElementById("where").textContent`);
if (!linkJoined.includes(`#${name}`)) throw new Error(`the Channel link did not join: ${linkJoined}`);
const asked = await evaluate(`__mic.calls`);
if (asked !== 0) throw new Error(`the Channel link asked for the microphone ${asked} times before a press`);
await evaluate(`document.getElementById("setup").requestSubmit(); true`);
await sleep(1000);
const sockets = await evaluate(`__sockets`);
if (sockets !== 1) throw new Error(`the Channel link made ${sockets} connections`);
log("4b. Channel link joined at once, microphone not asked for:", linkJoined, "| connections:", sockets, "(a Join tap meanwhile made none)");
await shot("talk-e2e-link-joined.png");

// A second Member, by name, on the same Channel.
const other = radio(name, "Laptop");
await other.opened;
const joined = await other.waitFor((m) => m.t === "joined");
log("   second Member by name sees:", joined.members.map((m) => m.name).join(", "));

// 5. The browser talks: hold the space bar for 1.5 s. The first press asks for the
// microphone (#521, #527); once answered, it opens and the Turn goes.
await cdp("Input.dispatchKeyEvent", { type: "keyDown", code: "Space", key: " ", windowsVirtualKeyCode: 32 });
const asking = await until(`__mic.waiting && document.getElementById("detail").textContent`, 5000);
await cdp("Input.dispatchKeyEvent", { type: "keyDown", code: "Space", key: " ", windowsVirtualKeyCode: 32 }); // a second press meanwhile
await sleep(300);
log("5. the first press:", JSON.stringify(asking), "| asked", await evaluate(`__mic.calls`), "time(s), with two presses");
await shot("talk-e2e-asking.png");
await evaluate(`localStorage.removeItem("e2e-mic-held"); __mic.answer(); true`);
await until(`document.getElementById("word").textContent === "TALKING"`, 5000);
if ((await evaluate(`__mic.calls`)) !== 1) throw new Error("the microphone was asked for more than once");
await sleep(1500);
await cdp("Input.dispatchKeyEvent", { type: "keyUp", code: "Space", key: " ", windowsVirtualKeyCode: 32 });
const heardTalking = await other.waitFor((m) => m.t === "talking", 3000);
await other.waitFor((m) => m.t === "end", 5000);
const browserFrames = other.frames.length;
const tr = await other.waitFor((m) => m.t === "transcript", 10000);
log("   browser's Turn: second Member heard", browserFrames, "Frames from", heardTalking && joined.members.find((m) => m.id === heardTalking.who)?.name, "| transcript:", tr && JSON.stringify(tr.text));
const pageTranscript = await until(`document.querySelector("#transcripts li .said")?.textContent`, 8000);
log("   the page shows its own Transcript:", JSON.stringify(pageTranscript));
await shot("talk-e2e-joined.png");

// 6. The other Member talks: the browser plays it.
other.send({ t: "floor" });
await other.waitFor((m) => m.t === "granted", 3000);
for (let seq = 0; seq < 50; seq++) {
  const s = new Int16Array(320).map((_, i) => Math.round(3000 * Math.sin((2 * Math.PI * 440 * (seq * 320 + i)) / 16000)));
  other.ws.send(pcmFrame(joined.you, 0, seq, s));
  await sleep(20);
}
const listening = await evaluate(`document.getElementById("word").textContent + " " + document.getElementById("who").textContent + " " + document.getElementById("detail").textContent`);
other.send({ t: "end" });
await sleep(500);
const stats = await evaluate(`JSON.stringify(talkDebug.stats())`);
log("6. browser while the other talked:", listening, "| player stats:", stats);

// 6a. "change" opens the Channel picker at once, still on the Channel (#623): no confirm, the
// current Channel selected, a Turn from the other Member still heard, and the space bar
// starts no Turn. Back (or Escape) goes back to the Channel; another Channel and Join moves to it.
const name2 = `e2e-${Math.random().toString(36).slice(2, 7)}`;
const ref2 = await makeChannel(name2);
await admin(`radios/${added.ref}`, { method: "PATCH", body: JSON.stringify({ channels: [ref, ref2] }) });
await sleep(2000); // the channels message, and the page's list fetched again
await evaluate(`window.confirm = () => { window.__confirmed = true; return false; }; true`);
await evaluate(`document.getElementById("change").click(); true`);
const picked = await until(`!document.getElementById("setup").hidden && !document.getElementById("back").hidden && document.getElementById("pick").value`, 5000);
if (await evaluate(`!!window.__confirmed`)) throw new Error("change asked to confirm");
if (picked !== ref) throw new Error(`the picker has ${picked} selected, not the Channel it's on (${ref})`);
if (!(await evaluate(`!!talkDebug.radio()`))) throw new Error("change left the Channel before Join");
const offered = await evaluate(`[...document.getElementById("pick").options].map((o) => o.text).join(", ")`);
log(`6a. change: the picker at once, no confirm, #${name} selected, still joined | offers`, offered);
await shot("talk-e2e-change-picker.png");
// The space bar while the picker shows: no Turn.
const count = (t) => other.got.filter((m) => m.t === t).length;
const talkingBefore = count("talking");
await cdp("Input.dispatchKeyEvent", { type: "keyDown", code: "Space", key: " ", windowsVirtualKeyCode: 32 });
await sleep(800);
const stateHeld = await evaluate(`talkDebug.radio().view().state`);
await cdp("Input.dispatchKeyEvent", { type: "keyUp", code: "Space", key: " ", windowsVirtualKeyCode: 32 });
if (stateHeld === "TALKING" || count("talking") !== talkingBefore) throw new Error("the space bar started a Turn from the picker");
// A Turn from the other Member is still heard while the picker shows.
const grantedBefore = count("granted");
other.send({ t: "floor" });
for (let i = 0; i < 50 && count("granted") === grantedBefore; i++) await sleep(50);
if (count("granted") === grantedBefore) throw new Error("the other Member wasn't granted the Floor");
for (let seq = 0; seq < 25; seq++) {
  other.ws.send(pcmFrame(joined.you, 0, seq, new Int16Array(320).fill(1000)));
  await sleep(20);
}
const heardInPicker = await evaluate(`talkDebug.radio().view().state`);
other.send({ t: "end" });
await sleep(500);
if (heardInPicker !== "LISTENING") throw new Error(`a Turn while the picker showed wasn't heard: ${heardInPicker}`);
log("   space bar held in the picker:", stateHeld, "(no Turn) | the other Member's Turn meanwhile:", heardInPicker);
// Back: on the Channel, still joined, with no new connection.
const socketsBefore = await evaluate(`__sockets`);
await evaluate(`document.getElementById("back").click(); true`);
await until(`!document.getElementById("radio").hidden && document.getElementById("word").textContent === "READY"`, 3000);
if ((await evaluate(`__sockets`)) !== socketsBefore) throw new Error("Back made a new connection");
log("   Back: on", await evaluate(`document.getElementById("where").textContent`), "| no new connection");
// Escape closes it too.
await evaluate(`document.getElementById("change").click(); true`);
await until(`!document.getElementById("setup").hidden`, 3000);
await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await until(`!document.getElementById("radio").hidden && !!talkDebug.radio()`, 3000);
if ((await evaluate(`__sockets`)) !== socketsBefore) throw new Error("Escape made a new connection");
log("   Escape: back on the Channel");
// Another Channel picked, and Join: leaves this one and joins that one.
await evaluate(`document.getElementById("change").click(); true`);
await until(`!document.getElementById("setup").hidden`, 3000);
await evaluate(`document.getElementById("pick").value = ${JSON.stringify(ref2)}; document.getElementById("setup").requestSubmit(); true`);
await until(`document.getElementById("word").textContent === "READY" && document.getElementById("where").textContent.includes(${JSON.stringify(`#${name2}`)})`, 10000);
const left = await other.waitFor((m) => m.t === "member" && m.present === false, 5000);
if (!left) throw new Error("Join on another Channel didn't leave the first");
log("   picked", name2, "and Join:", await evaluate(`document.getElementById("where").textContent`), "| the other Member saw it leave");
// And back to the first Channel, for the steps that follow.
await evaluate(`document.getElementById("change").click(); true`);
await until(`!document.getElementById("setup").hidden`, 3000);
await evaluate(`document.getElementById("pick").value = ${JSON.stringify(ref)}; document.getElementById("setup").requestSubmit(); true`);
await until(`document.getElementById("word").textContent === "READY" && document.getElementById("where").textContent.includes(${JSON.stringify(`#${name} `)})`, 10000);
log("   and back on", await evaluate(`document.getElementById("where").textContent`));

// 6c. Settings behind the gear (#614): the Channel, the Radio's name and the version stamp,
// open over the Channel, still joined. The space bar on a settings control starts no Turn,
// closing them is back on the same Channel with no new connection, and a Turn coming in
// closes them and shows LISTENING.
const socketsSettings = await evaluate(`__sockets`);
await evaluate(`document.getElementById("gear").click(); true`);
await until(`document.getElementById("settings").open`, 3000);
const shownIn = await evaluate(`({ where: document.getElementById("settings-where").textContent, version: document.getElementById("version").textContent, logOut: !document.getElementById("log-out-line").hidden, signOut: !document.getElementById("signed-in").hidden, notify: !document.getElementById("notify-box").hidden })`);
if (!shownIn.where.includes(`#${name}`) || !shownIn.where.includes(`E2E browser ${name.slice(4)}`)) throw new Error(`settings show the wrong Channel or name: ${shownIn.where}`);
if (!/^Version \d+/.test(shownIn.version)) throw new Error(`settings show no version stamp: ${shownIn.version}`);
if (!shownIn.logOut || shownIn.signOut) throw new Error(`a Radio paired by code should offer Log out, not Sign out: ${JSON.stringify(shownIn)}`);
log("6c. settings:", JSON.stringify(shownIn));
await shot("talk-e2e-settings.png");
// The space bar on a settings control: the control's own (Done closes them), never a Turn.
const talkingBeforeSettings = count("talking");
await evaluate(`document.getElementById("settings-close").focus(); true`);
await cdp("Input.dispatchKeyEvent", { type: "keyDown", code: "Space", key: " ", windowsVirtualKeyCode: 32 });
await sleep(800);
const heldInSettings = await evaluate(`talkDebug.radio().view().state`);
await cdp("Input.dispatchKeyEvent", { type: "keyUp", code: "Space", key: " ", windowsVirtualKeyCode: 32 });
await sleep(300);
if (heldInSettings === "TALKING" || count("talking") !== talkingBeforeSettings) throw new Error("the space bar on a settings control started a Turn");
await until(`!document.getElementById("settings").open && document.getElementById("word").textContent === "READY"`, 3000);
if ((await evaluate(`__sockets`)) !== socketsSettings) throw new Error("closing settings made a new connection");
log("   space bar on Done:", heldInSettings, "(no Turn), and Done closed them: on", await evaluate(`document.getElementById("where").textContent`), "| no new connection");
// Escape closes them too.
await evaluate(`document.getElementById("gear").click(); true`);
await until(`document.getElementById("settings").open`, 3000);
await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await until(`!document.getElementById("settings").open && !!talkDebug.radio()`, 3000);
log("   Escape: closed, still on the Channel");
// A Turn coming in while settings are open closes them and shows LISTENING.
await evaluate(`document.getElementById("gear").click(); true`);
await until(`document.getElementById("settings").open`, 3000);
const grantedBeforeSettings = count("granted");
other.send({ t: "floor" });
for (let i = 0; i < 50 && count("granted") === grantedBeforeSettings; i++) await sleep(50);
for (let seq = 0; seq < 25; seq++) {
  other.ws.send(pcmFrame(joined.you, 0, seq, new Int16Array(320).fill(1000)));
  await sleep(20);
}
const turnIn = await evaluate(`({ open: document.getElementById("settings").open, word: document.getElementById("word").textContent })`);
await shot("talk-e2e-settings-closed-by-turn.png");
other.send({ t: "end" });
await sleep(500);
if (turnIn.open || turnIn.word !== "LISTENING") throw new Error(`a Turn coming in left settings open: ${JSON.stringify(turnIn)}`);
if ((await evaluate(`__sockets`)) !== socketsSettings) throw new Error("settings made a new connection");
log("   a Turn came in with settings open:", JSON.stringify(turnIn));
// The way to another Channel from settings: the picker, still on the Channel; Back returns.
await evaluate(`document.getElementById("gear").click(); true`);
await until(`document.getElementById("settings").open`, 3000);
await evaluate(`document.getElementById("settings-change").click(); true`);
await until(`!document.getElementById("setup").hidden && !document.getElementById("back").hidden && !document.getElementById("settings").open`, 3000);
await evaluate(`document.getElementById("back").click(); true`);
await until(`!document.getElementById("radio").hidden && !!talkDebug.radio()`, 3000);
log("   Change Channel in settings: the picker, and Back to the Channel");

// 6b. A paired Radio on the Portal's link to a Channel it isn't a Member of (#527): the
// picker, and Join joins the Channel picked, with no sign-in. Two Join taps make one connection.
const other2 = `e2e-${Math.random().toString(36).slice(2, 7)}`;
await makeChannel(other2);
await cdp("Page.navigate", { url: `${PAGE}&channel=${other2}&from=portal` });
const picker = await until(`!document.getElementById("setup").hidden && !document.getElementById("pick-label").hidden && [...document.getElementById("pick").options].map((o) => o.text).join(",")`, 10000);
if ((await evaluate(`document.getElementById("join").textContent`)) !== "Join") throw new Error("a paired Radio got the Portal's Radio setup");
log("6b. paired, the Portal's link to", other2, "(not a Member): the picker,", picker);
await shot("talk-e2e-link-picker.png");
await evaluate(`const f = document.getElementById("setup"); f.requestSubmit(); f.requestSubmit(); true`);
await until(`document.getElementById("word").textContent === "READY"`, 10000);
await sleep(1000);
const at = await evaluate(`location.pathname`);
if (at !== "/talk.html") throw new Error(`Join went to ${at}, not the Channel`);
const joins2 = await evaluate(`__sockets`);
if (joins2 !== 1) throw new Error(`two Join taps made ${joins2} connections`);
if (!(await evaluate(`document.getElementById("where").textContent`)).includes(`#${name} `)) throw new Error("Join didn't join the Channel picked");
log("   Join: on", await evaluate(`document.getElementById("where").textContent`), "with no sign-in | connections:", joins2);

// 7. A rename only relabels; the channels message reaches the page.
await admin(`channels/${ref}`, { method: "PATCH", body: JSON.stringify({ name: `${name}-x` }) });
await until(`document.getElementById("where").textContent.includes(${JSON.stringify(`#${name}-x`)})`, 8000);
log("7. renamed in the Portal; the page now says:", await evaluate(`document.getElementById("where").textContent`));

// Two changes within a second: the second list is refused (429, one a second), and the
// page asks again when it may, so it ends on the last name.
await admin(`channels/${ref}`, { method: "PATCH", body: JSON.stringify({ name: `${name}-y` }) });
await admin(`channels/${ref}`, { method: "PATCH", body: JSON.stringify({ name: `${name}-z` }) });
await until(`document.getElementById("where").textContent.includes(${JSON.stringify(`#${name}-z`)})`, 8000);
log("   renamed twice within a second; the page now says:", await evaluate(`document.getElementById("where").textContent`));

// Older Transcripts by reference: reloaded, the page joins again (a tap), the joined
// message brings the last Transcripts, and the end of the list asks /transcripts?ref= for
// older ones, signed. None are older, so "more" ends.
await cdp("Page.reload");
await until(`!document.getElementById("setup").hidden && document.getElementById("pick").options.length > 0`, 10000);
await evaluate(`document.getElementById("setup").requestSubmit(); true`);
await until(`document.getElementById("word").textContent === "READY"`);
const shown = await until(`document.querySelector("#transcripts li .said")?.textContent`, 8000);
await until(`!document.getElementById("older")?.isConnected`, 8000);
log("   reloaded and joined again: Transcripts shown", JSON.stringify(shown), "| older ones asked for by ref=, and none left");

// 8. The Admin removes it: back to the pairing screen with a new key.
const del = await admin(`radios/${added.ref}`, { method: "DELETE" });
const code2 = await until(`!document.getElementById("pairing").hidden && /^[2-9A-Z]{3} [2-9A-Z]{3}$/.test(document.getElementById("code").textContent) && document.getElementById("code").textContent`, 15000);
const secondKey = await keyPub();
log("8. removed:", del.status, "→ pairing screen, code", code2, "| new key:", secondKey !== firstKey, secondKey.slice(0, 8) + "…");
await shot("talk-e2e-repairing.png");

// 9. Unpaired again, a Channel's link from the Portal (?channel=) shows the pairing screen and
// its sign-in, naming the Channel (#503). It has no "by name" link any more; ?by-name still joins by name, with the token.
await cdp("Page.navigate", { url: `${PAGE}&channel=${name}` });
const forChannel = await until(`!document.getElementById("pairing").hidden && !document.getElementById("for-channel").hidden && document.getElementById("for-channel").textContent`, 10000);
if (!forChannel.includes(`#${name}`)) throw new Error(`the pairing screen names the wrong Channel: ${forChannel}`);
log("9. unpaired, ?channel=:", forChannel);
await shot("talk-e2e-from-portal.png");

// 9b. A Channel's link from the Portal (?from=portal) shows the Radio setup for that Channel
// instead, with one button that signs in and joins (#522). The sign-in itself is the other
// e2e (talk-sign-in-e2e.mjs), which has the Access stand-in; here it's the screen.
await cdp("Page.navigate", { url: `${PAGE}&channel=${name}&from=portal` });
const portalSetup = await until(`!document.getElementById("setup").hidden && document.getElementById("intro").textContent`, 10000);
const portalButton = await evaluate(`document.getElementById("join").textContent`);
if (!portalSetup.includes(`#${name}`)) throw new Error(`the Radio setup names the wrong Channel: ${portalSetup}`);
if (portalButton !== "Set up this Radio and join") throw new Error(`the Radio setup's button says ${JSON.stringify(portalButton)}`);
if (!(await evaluate(`document.getElementById("pairing").hidden`))) throw new Error("the Portal's link fell back to the pairing screen");
log("9b. unpaired, ?channel=&from=portal:", portalSetup, "|", portalButton);
await shot("talk-e2e-portal-setup.png");

await cdp("Page.navigate", { url: `${PAGE}&channel=${name}` });
await until(`!document.getElementById("pairing").hidden`, 10000);
if (await evaluate(`!!document.getElementById("by-name")`)) throw new Error("the pairing screen still offers to join by name");
await cdp("Page.navigate", { url: `${PAGE}&channel=${name}&by-name` });
await until(`!document.getElementById("setup").hidden && !document.getElementById("token-label").hidden && document.getElementById("channel").value === ${JSON.stringify(name)}`, 10000);
log("   by name:", await evaluate(`document.getElementById("intro").textContent`));
await shot("talk-e2e-by-name.png");

// 10. Paired by code again, it told the Admin what kind of browser it is (#595), coarsely, and
// logging out of it forgets the key here: a new key's pairing screen. Paired by code, only an
// Admin removes it, so it stays in the Account.
await cdp("Page.navigate", { url: PAGE });
const code3 = await until(`!document.getElementById("pairing").hidden && /^[2-9A-Z]{3} [2-9A-Z]{3}$/.test(document.getElementById("code").textContent) && document.getElementById("code").textContent`, 15000);
const again = await (await admin("radios", { method: "POST", body: JSON.stringify({ code: code3.replace(" ", ""), name: `E2E logout ${name.slice(4)}`, channels: [ref] }) })).json();
await until(`!document.getElementById("setup").hidden && document.getElementById("pick").options.length > 0`, 12000);
const model = (await (await admin("radios")).json()).list.find((r) => r.ref === again.ref)?.model;
if (!/^[A-Za-z ]+ on [A-Za-z]+$/.test(model ?? "")) throw new Error(`the Radio said it is ${JSON.stringify(model)}, not a browser on a system`);
// Logging out is in settings (#614): join, then the gear.
await evaluate(`document.getElementById("setup").requestSubmit(); true`);
await until(`document.getElementById("word").textContent === "READY"`, 10000);
await evaluate(`document.getElementById("gear").click(); true`);
await until(`document.getElementById("settings").open && !document.getElementById("log-out-line").hidden`, 3000);
log("10. paired again, as", JSON.stringify(model), "| settings offer", JSON.stringify(await evaluate(`document.getElementById("log-out").textContent`)));
await shot("talk-e2e-log-out.png");
const keyBefore = await keyPub();
await evaluate(`window.confirm = () => true; document.getElementById("log-out").click(); true`);
log("   Log out tapped, and confirmed");
await until(`!document.getElementById("pairing").hidden && /^[2-9A-Z]{3} [2-9A-Z]{3}$/.test(document.getElementById("code").textContent)`, 15000);
const keyAfter = await keyPub();
if (keyAfter === keyBefore) throw new Error("logged out, but the key is the same");
const still = (await (await admin("radios")).json()).list.some((r) => r.ref === again.ref);
if (!still) throw new Error("a Radio paired by code left the Account by itself");
log("   logged out: the pairing screen, a new key", keyAfter.slice(0, 8) + "…", "| still in the Account for an Admin to remove:", still);
await shot("talk-e2e-logged-out.png");
await admin(`radios/${again.ref}`, { method: "DELETE" });

console.log("--- page console ---\n" + consoleLines.join("\n"));
await other.close();
chrome.kill();
process.exit(0);
