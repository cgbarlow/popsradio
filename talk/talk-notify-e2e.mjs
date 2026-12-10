// talk.html's notifications through Web Push (#482), end to end in headless Chromium against
// `wrangler dev`: a paired talk.html turns on "Notify me of: what was said", its service
// worker subscribes with the service's VAPID key and registers with POST /radio/push; a Member
// talks on another of its Channels, the Transcript comes, the service pushes, and the worker
// looks the Turn up (signed /transcripts?ref=&turn=) and shows the notification.
//
// It starts its own `wrangler dev`, on $PUSH_PORT (8797), with VAPID keys made fresh here and
// kept nowhere: Web Push needs both secrets, and the shared one on 8787 has none. With
// ADMIN_PLACEHOLDER and FAKE_TRANSCRIPT, as the CI's. The site must be served, as for the
// other e2e scripts, on $SITE_PORT (8091), and chromium is $CHROME:
//   python3 -m http.server 8091 --bind 127.0.0.1
//   node talk/talk-notify-e2e.mjs
//
// What reaches the worker. The service sends the push to the subscription's endpoint, a push
// service on the internet. The script waits $REAL_WAIT_MS (20 s) for that push to arrive; if
// it does, the whole path is real. If it doesn't (no network, or the push service holds it),
// it hands the worker the payload the service sent, { ref, event, turn }, through DevTools'
// ServiceWorker.deliverPushMessage, with the Turn's id as the service told it to a second
// Radio of the Account's, one with no notify token, in `elsewhere`: everything
// from the worker on is then real, but not the push service's delivery or the browser's
// decryption (service/test/webpush.test.mjs decrypts the service's real messages). It says
// which it was. Chromium without Google's keys subscribes at jmt17.google.com, which isn't on
// the service's list (Chrome's is fcm.googleapis.com, the same FCM web push service), so the
// page's subscription goes with that host in its place, and the script says so.
//
// Screenshots go to $SHOTS (default: the system temp folder).
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, openSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { radio, makeChannel, pcmFrame, sleep, TOKEN } from "../service/test/radio.mjs";
import { testRadio } from "../service/test/pair-radio.mjs";
import { sendTurn } from "./talk-transcript.js";
import { SUBPROTOCOL } from "./talk-wire.js";
import { pageTools } from "./e2e-page.mjs";

const PORT = Number(process.env.PUSH_PORT ?? 8797);
const BASE = `http://127.0.0.1:${PORT}`;
const SITE = `http://127.0.0.1:${process.env.SITE_PORT ?? 8091}`;
const CDP_PORT = Number(process.env.CDP_PORT ?? 9335);
const REAL_WAIT_MS = Number(process.env.REAL_WAIT_MS ?? 20000);
const SUBSCRIBE_WAIT_MS = Number(process.env.SUBSCRIBE_WAIT_MS ?? 15000);
const SHOTS = process.env.SHOTS ?? tmpdir();
const PAGE = `${SITE}/talk.html?base=${BASE}&debug`;
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
// A stand-in path taken (the stand-in subscription, or DevTools delivering the push): said
// plainly, and in CI as a warning on the run, so a real hang behind it still shows (#551).
const fallback = (what) => {
  log(`FALLBACK: ${what}`);
  if (process.env.GITHUB_ACTIONS) console.log(`::warning title=talk-notify-e2e fell back::${what}`);
};
const admin = (path, init = {}) => fetch(`${BASE}/admin/${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(TOKEN)}`, { ...init, headers: { "Content-Type": "application/json" } });

// Throwaway VAPID keys: made here, given to this wrangler dev only, never written down.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
const VAPID_PUBLIC_KEY = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url");
const VAPID_PRIVATE_KEY = (await crypto.subtle.exportKey("jwk", pair.privateKey)).d;

const state = mkdtempSync(join(tmpdir(), "talk-notify-wrangler-"));
const wlog = join(state, "wrangler-dev.log");
const wrangler = spawn("npx", [
  "wrangler", "dev", "--local", "--port", String(PORT), "--ip", "127.0.0.1", "--inspector-port", String(PORT + 1000), "--persist-to", state,
  "--var", "FAKE_TRANSCRIPT:Dinner's at six", "--var", "ADMIN_PLACEHOLDER:on",
  "--var", `VAPID_PUBLIC_KEY:${VAPID_PUBLIC_KEY}`, "--var", `VAPID_PRIVATE_KEY:${VAPID_PRIVATE_KEY}`,
], { cwd: new URL("../service/", import.meta.url), stdio: ["ignore", openSync(wlog, "w"), openSync(wlog, "a")], detached: true });
let chrome = null;
const stop = () => {
  chrome?.kill();
  try { process.kill(-wrangler.pid); } catch {}
};
process.on("exit", stop);
for (let i = 0; ; i++) {
  if (await fetch(`${BASE}/`).then((r) => r.ok, () => false)) break;
  if (i > 120) throw new Error(`wrangler dev did not answer on ${BASE}: see ${wlog}`);
  await sleep(500);
}
log("wrangler dev on", BASE, "with throwaway VAPID keys; its log is", wlog);

const id = Math.random().toString(36).slice(2, 7);
const kitchen = { name: `kitchen-${id}`, ref: await makeChannel(`kitchen-${id}`, { base: BASE }) };
const family = { name: `family-${id}`, ref: await makeChannel(`family-${id}`, { base: BASE }) };
log("Channels", kitchen.name, kitchen.ref, "and", family.name, family.ref);

const profile = mkdtempSync(join(tmpdir(), "talk-notify-e2e-"));
chrome = spawn(process.env.CHROME ?? "chromium", [
  "--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, "--no-first-run",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--mute-audio",
  "--autoplay-policy=no-user-gesture-required", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "about:blank",
], { stdio: "ignore" });
let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json(); break; } catch { await sleep(200); }
}
const browser = new WebSocket((await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json()).webSocketDebuggerUrl);
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await Promise.all([browser, ws].map((s) => new Promise((r) => (s.onopen = r))));
let n = 0;
const pending = new Map();
const consoleLines = [];
const events = [];
for (const s of [browser, ws]) {
  s.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === "Runtime.consoleAPICalled") consoleLines.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    if (m.method === "Runtime.exceptionThrown") consoleLines.push("EXCEPTION " + JSON.stringify(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
    if (m.method) events.push(m);
  };
}
const send = (s, method, params = {}) => new Promise((r) => { const k = ++n; pending.set(k, r); s.send(JSON.stringify({ id: k, method, params })); });
const cdp = (method, params) => send(ws, method, params);
const { evaluate, until, slowDown } = pageTools(cdp, consoleLines);
const shot = (file) => cdp("Page.captureScreenshot", { format: "png" }).then((r) => writeFileSync(join(SHOTS, file), Buffer.from(r.result.data, "base64")));

// The browser's permission, granted as a person's "Allow" would: the page still asks, on the tap.
await send(browser, "Browser.grantPermissions", { origin: SITE, permissions: ["notifications"] });
await cdp("Runtime.enable");
await cdp("Page.enable");
await slowDown(log);
// A subscription whose host isn't on the service's list (Chromium's jmt17.google.com) goes as Chrome's.
await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const toJSON = PushSubscription.prototype.toJSON;
  PushSubscription.prototype.toJSON = function () {
    const j = toJSON.call(this);
    const u = new URL(j.endpoint);
    if (u.hostname === "jmt17.google.com") { window.__endpointHost = u.hostname; u.hostname = "fcm.googleapis.com"; j.endpoint = u.href; }
    return j;
  };
  // If the browser's own subscribe doesn't answer within SUBSCRIBE_WAIT_MS, or fails (a browser
  // that can't reach its push service), the page gets a stand-in: an fcm.googleapis.com endpoint
  // no browser holds, with keys made here, which the service takes and registers as any other.
  // Its pushes go nowhere, so the DevTools path delivers the payload.
  const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
  let standIn = null;
  const subscribe = PushManager.prototype.subscribe;
  const getSubscription = PushManager.prototype.getSubscription;
  PushManager.prototype.getSubscription = function () { return standIn ? Promise.resolve(standIn) : getSubscription.call(this); };
  PushManager.prototype.subscribe = async function (options) {
    const wait = new Promise((ok) => setTimeout(() => ok("no answer within ${SUBSCRIBE_WAIT_MS / 1000} s"), ${SUBSCRIBE_WAIT_MS}));
    const got = await Promise.race([subscribe.call(this, options).catch((e) => String(e)), wait]);
    if (typeof got !== "string") return got;
    window.__standIn = got;
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const keys = { p256dh: b64(await crypto.subtle.exportKey("raw", pair.publicKey)), auth: b64(crypto.getRandomValues(new Uint8Array(16))) };
    const endpoint = "https://fcm.googleapis.com/fcm/send/e2e-stand-in-" + b64(crypto.getRandomValues(new Uint8Array(12)));
    const key = options.applicationServerKey;
    standIn = { endpoint, options: { applicationServerKey: key.buffer ?? key }, toJSON: () => ({ endpoint, expirationTime: null, keys }), unsubscribe: async () => ((standIn = null), true) };
    return standIn;
  };
})();` });
await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
await cdp("Emulation.setDeviceMetricsOverride", { width: 400, height: 820, deviceScaleFactor: 2, mobile: false });
await cdp("Page.navigate", { url: PAGE });

// 1. Paired by its code, with both Channels; it joins the family Channel.
const code = await until(`!document.getElementById("pairing").hidden && /^[2-9A-Z]{3} [2-9A-Z]{3}$/.test(document.getElementById("code").textContent) && document.getElementById("code").textContent`);
const claim = await admin("radios", { method: "POST", body: JSON.stringify({ code: code.replace(" ", "").toLowerCase(), name: `Notify ${id}`, channels: [kitchen.ref, family.ref] }) });
if (!claim.ok) throw new Error(`claim: ${claim.status} ${await claim.text()}`);
await until(`!document.getElementById("setup").hidden && document.getElementById("pick").options.length === 2`, 12000);
await evaluate(`document.getElementById("pick").value = ${JSON.stringify(family.ref)}; document.getElementById("setup").requestSubmit(); true`);
await until(`document.getElementById("word").textContent === "READY"`);
// Notify me of is in settings, behind the gear (#614).
await evaluate(`document.getElementById("gear").click(); true`);
await until(`document.getElementById("settings").open`, 3000);
const box = await evaluate(`!document.getElementById("notify-box").hidden && document.getElementById("notify-box").textContent.replace(/\\s+/g, " ").trim()`);
if (!box) throw new Error("no Notify me control in a paired Radio's settings");
log("1. paired and on", await evaluate(`document.getElementById("where").textContent`), "| the control:", JSON.stringify(box), "| set to", await evaluate(`document.getElementById("notify").value`));
if ((await evaluate(`navigator.serviceWorker.getRegistrations().then((r) => r.length)`)) !== 0) throw new Error("the worker was registered before the person chose");
await shot("talk-notify-off.png");

// 2. "Notify me of: what was said": permission (asked on the choice), subscribe, register.
await evaluate(`(() => { const s = document.getElementById("notify"); s.value = "words"; s.dispatchEvent(new Event("change")); return true; })()`);
const reg = await until(`new Promise((ok) => { const q = indexedDB.open("popsradio-talk", 1); q.onsuccess = () => { const g = q.result.transaction("keys").objectStore("keys").get("notify"); g.onsuccess = () => ok(g.result?.registered ?? null); }; })`, SUBSCRIBE_WAIT_MS + 20000).catch(async (e) => {
  // Where it stuck: the worker's registration, its state, and the note beside the setting.
  const where = await evaluate(`navigator.serviceWorker.getRegistrations().then((l) => JSON.stringify({ registrations: l.map((r) => ({ scope: r.scope, installing: r.installing?.state, waiting: r.waiting?.state, active: r.active?.state })), note: document.getElementById("notify-note").textContent, permission: Notification.permission, standIn: window.__standIn ?? null }))`).catch((x) => String(x));
  throw new Error(`${e.message}\nstate: ${where}`);
});
const scope = await evaluate(`navigator.serviceWorker.getRegistration("talk.html").then((r) => r && r.scope + " " + (r.active?.scriptURL ?? ""))`);
const host = await evaluate(`window.__endpointHost ?? null`);
const standIn = await evaluate(`window.__standIn ?? null`);
log("2. registered webpush, notify", reg.notify, "for", reg.refs.split(",").length, "Channels | endpoint", new URL(reg.endpoint).hostname + (host ? ` (the browser's was ${host}: sent as Chrome's host, which the service takes)` : ""), "| worker", scope);
if (standIn) fallback(`the browser's own subscribe: ${standIn}. A stand-in subscription was registered in its place, so no push can arrive, and DevTools delivers it`);
if (reg.notify !== "words") throw new Error(`registered ${reg.notify}`);
if ((await evaluate(`Notification.permission`)) !== "granted") throw new Error("no permission");
await shot("talk-notify-on.png");

// 3. A second Radio of the Account's, a Member of both, on the family Channel by reference
// with no notify token: the service tells it of the kitchen's Turns in `elsewhere`, with the
// Turn's id, the one the service pushes to the browser.
const watcher = await (async () => {
  const r = await testRadio({ base: BASE });
  const got = await r.pair("e2e");
  const c = await admin("radios", { method: "POST", body: JSON.stringify({ code: got.body.code.toLowerCase(), name: `Watcher ${id}`, channels: [kitchen.ref, family.ref] }) });
  if (!c.ok) throw new Error(`claim the second Radio: ${c.status}`);
  const w = radio(family.name, "Watcher", { base: BASE, url: await r.signUrl("GET", `${BASE}/ref/${family.ref}/ws`), protocols: [SUBPROTOCOL] });
  await w.opened;
  if (!(await w.waitFor((m) => m.t === "joined"))) throw new Error("the second Radio didn't join");
  return w;
})();

// Pat talks on the kitchen Channel, by name, and sends the Turn for its Transcript.
const pat = radio(kitchen.name, "Pat", { base: BASE });
await pat.opened;
const joined = await pat.waitFor((m) => m.t === "joined");
pat.send({ t: "floor" });
const granted = await pat.waitFor((m) => m.t === "granted", 3000);
const pcm = [];
for (let seq = 0; seq < 50; seq++) {
  const s = new Int16Array(320).map((_, i) => Math.round(3000 * Math.sin((2 * Math.PI * 440 * (seq * 320 + i)) / 16000)));
  pat.ws.send(pcmFrame(joined.you, granted.spurt ?? 0, seq, s));
  pcm.push(new Uint8Array(s.buffer));
  await sleep(20);
}
pat.send({ t: "end" });
const text = await sendTurn(BASE, TOKEN, kitchen.name, { who: joined.you, spurt: granted.spurt ?? 0, frames: pcm });
log("3. Pat talked on", kitchen.name, "| Transcript:", JSON.stringify(text));
const elsewhere = await watcher.waitFor((m) => m.t === "elsewhere" && m.event === "transcript", 10000);
if (!elsewhere) throw new Error("the second Radio heard no elsewhere");
log("   the second Radio, with no notify token, heard:", JSON.stringify(elsewhere));

// 4. The service's push: wait for the real one, else hand the worker the payload it sent.
const shown = `navigator.serviceWorker.getRegistration("talk.html").then((r) => r.getNotifications()).then((l) => l.length && l.map((x) => ({ title: x.title, body: x.body, tag: x.tag, renotify: x.renotify, silent: x.silent, url: x.data?.url })))`;
let how = "the push service, for real";
let notes = null;
for (const end = Date.now() + (standIn ? 0 : REAL_WAIT_MS); Date.now() < end && !notes; await sleep(500)) notes = await evaluate(shown);
if (!notes) {
  how = "DevTools' ServiceWorker.deliverPushMessage, with the payload the service sent";
  await cdp("ServiceWorker.enable");
  await sleep(500);
  const regEvent = events.filter((e) => e.method === "ServiceWorker.workerRegistrationUpdated").flatMap((e) => e.params.registrations).find((r) => r.scopeURL.startsWith(SITE) && !r.isDeleted);
  if (!regEvent) throw new Error("no worker registration seen");
  // `quiet` is each Radio's own, so the second Radio's isn't the browser's: this is its first push.
  const payload = { ref: elsewhere.ref, event: elsewhere.event, turn: elsewhere.turn };
  // A real push that came meanwhile is closed, so the one checked below is this one's.
  await evaluate(`navigator.serviceWorker.getRegistration("talk.html").then((r) => r.getNotifications()).then((l) => (l.forEach((x) => x.close()), true))`);
  log("4. delivering", JSON.stringify(payload), "to", regEvent.scopeURL);
  fallback(`${standIn ? "a stand-in subscription" : `no push came through the push service within ${REAL_WAIT_MS / 1000} s`}: DevTools' ServiceWorker.deliverPushMessage delivers the service's payload instead`);
  await cdp("ServiceWorker.deliverPushMessage", { origin: SITE, registrationId: regEvent.registrationId, data: JSON.stringify(payload) });
  notes = await until(shown, 10000);
}
const [note] = notes;
log("5. shown, by", how + ":", JSON.stringify(note));
if (note.title !== kitchen.name) throw new Error(`title ${note.title}`);
if (note.body !== `Pat: ${text}`) throw new Error(`body ${note.body}`);
if (note.tag !== kitchen.ref) throw new Error(`tag ${note.tag}`);

// A picture of it: headless Chromium has no notification tray, so the page draws the one the
// browser holds, from getNotifications(), as a card.
await evaluate(`(() => {
  const n = ${JSON.stringify(note)};
  const d = document.createElement("div");
  d.style.cssText = "position:fixed;left:12px;right:12px;top:12px;z-index:9;background:#f1f3f4;color:#202124;border-radius:14px;padding:14px 16px;font:15px system-ui;box-shadow:0 4px 18px rgb(0 0 0 / .5)";
  d.innerHTML = '<div style="font-size:12px;opacity:.7;margin-bottom:4px">${new URL(SITE).host} · the notification the browser holds</div><b></b><div></div>';
  d.querySelector("b").textContent = n.title;
  d.querySelector("div:last-child").textContent = n.body;
  document.body.append(d);
  return true;
})()`);
await shot("talk-notify-shown.png");

// 6. Off: the token is cleared and the subscription goes.
await evaluate(`(() => { const s = document.getElementById("notify"); s.value = "off"; s.dispatchEvent(new Event("change")); return true; })()`);
await until(`navigator.serviceWorker.getRegistration("talk.html").then((r) => r.pushManager.getSubscription()).then((s) => s === null)`, 10000);
log("6. off: unsubscribed, the token cleared");

console.log("--- page console ---\n" + consoleLines.join("\n"));
await pat.close();
await watcher.close();
stop();
process.exit(0);
