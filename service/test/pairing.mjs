// Smoke checks for pairing a Radio (#206, RFC 0003), end to end against `wrangler dev`:
// a scripted Radio with its own key (pair-radio.mjs) registers and polls, and an Admin
// adds it through the admin API, as the Portal does. Run by `npm test` after smoke.mjs.
//
//   node test/pairing.mjs        # BASE and TOKEN as for smoke.mjs
//
// The Admin side uses /admin/radios, the local-only twin of /portal/api/radios, so it
// needs ADMIN_PLACEHOLDER on, as the smoke checks do. A code's ten minutes and the hourly
// limits are in the unit tests (radios.test.mjs), with a clock they control.

import { existsSync, readFileSync, statSync } from "node:fs";
import { testRadio } from "./pair-radio.mjs";
import { BASE, TOKEN, sleep, frame, radio as testMember } from "./radio.mjs";
import { wav } from "./recorder.mjs";

// The wrangler dev log, as smoke.mjs reads it: $WRANGLER_LOG, or wrangler-dev.log here, where CI writes it.
const WRANGLER_LOG = process.env.WRANGLER_LOG ?? new URL("../wrangler-dev.log", import.meta.url).pathname;

let passed = 0;
let failed = 0;
function check(ok, what) {
  ok ? passed++ : failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}`);
}

const RUN = Math.random().toString(36).slice(2, 8);
// A made-up address for this run, so a rerun within the hour isn't over the new-key limit.
const ip = (n) => `198.51.${Math.floor(Math.random() * 250)}.${n}`;
const IP = ip(1);

const admin = async (path, method = "GET", body) => {
  const res = await fetch(`${BASE}/admin${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(TOKEN ?? "")}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
};
const POLL = 2100; // just over the per-key limit of one /radio/pair every 2 s

console.log("Pairing (#206, RFC 0003)");

// Two Channels for the Radio, made for this run.
const [kitchen, family] = await Promise.all([`pk-${RUN}`, `pf-${RUN}`].map((name) => admin("/channels", "POST", { name }).then((r) => r.body)));
if (!kitchen?.ref || !family?.ref) {
  console.log("  FAIL making this run's Channels through the admin API: it answers only under wrangler dev, with ADMIN_PLACEHOLDER on");
  process.exit(1);
}

const radio = await testRadio({ ip: IP });
const first = await radio.pair("R1");
check(first.status === 200 && first.body?.state === "waiting" && /^[2-9A-HJKMNP-TV-Z]{6}$/.test(first.body.code), `a new key registers and waits with a Pairing code (${first.body?.code})`);
check(first.body?.qr === `https://popsradio.chrisbarlow.nz/portal/add?code=${first.body?.code}`, "the QR carries the Portal's add link with the code");
check(!Number.isNaN(Date.parse(first.headers.get("date") ?? "")), "the answer carries Date, for the Radio's clock");
const code = first.body?.code ?? "";

await sleep(POLL);
const again = await radio.pair("R1");
check(again.body?.code === code && again.body?.expires === first.body?.expires, "polling again gives the same code and expiry");
const quick = await radio.pair("R1");
check(quick.status === 429 && Number(quick.headers.get("retry-after")) >= 1, "polling inside 2 s is 429 with Retry-After");

const peeked = await admin(`/radios/code/${code}`);
check(peeked.status === 200 && peeked.body?.model === "R1" && peeked.body?.name === null, "the Portal can see what a live code belongs to: a new R1");

// Wrong, malformed: refused, and nothing is added.
const wrongCode = (code[0] === "A" ? "B" : "A") + code.slice(1);
check((await admin("/radios", "POST", { code: wrongCode, name: `Kitchen ${RUN}`, channels: [kitchen.ref] })).status === 404, "a wrong code is refused (404)");
check((await admin("/radios", "POST", { code: "K7P2X0", name: `Kitchen ${RUN}`, channels: [kitchen.ref] })).status === 400, "a code with a character outside the alphabet is 400");
check((await admin("/radios", "POST", { code, name: `Kitchen ${RUN}`, channels: [] })).status === 400, "no Channels ticked is 400");

// The Admin adds it, typing the code as a person might: lower case, with a space.
const typed = `${code.slice(0, 3).toLowerCase()} ${code.slice(3).toLowerCase()}`;
const added = await admin("/radios", "POST", { code: typed, name: `Kitchen ${RUN}`, channels: [kitchen.ref, family.ref] });
check(added.status === 201 && added.body?.name === `Kitchen ${RUN}`, `the Admin adds it with the code as typed ("${typed}"): 201`);
check(added.body?.channels?.map((c) => c.name).join() === `${kitchen.name},${family.name}`, "with its Channels, in the order ticked");
check((await admin("/radios", "POST", { code, name: `Again ${RUN}`, channels: [kitchen.ref] })).status === 404, "the code is used once: claiming it again is 404");

const listed = await admin("/radios");
const mine = listed.body?.list?.find((r) => r.ref === added.body?.ref);
check(listed.status === 200 && mine?.channels?.length === 2 && mine.addedBy === "local" && mine.model === "R1", "the Portal lists the Radio with its Channels, model and who added it");

await sleep(POLL);
const paired = await radio.pair("R1");
check(paired.status === 200 && paired.body?.state === "paired" && paired.body?.name === `Kitchen ${RUN}`, "the Radio's next poll hears it is paired, with its name");

// Signed-request refusals.
const bad = await fetch((await radio.signUrl("POST", `${BASE}/radio/pair`, "{}")).replace(/sig=./, (m) => (m.endsWith("A") ? "sig=B" : "sig=A")), { method: "POST", body: "{}" });
check(bad.status === 401 && (await bad.json()).error === "Bad signature", "a bad signature is 401 Bad signature");
const notLast = (await radio.signUrl("POST", `${BASE}/radio/pair`, "{}")) + "&x=1";
check((await fetch(notLast, { method: "POST", body: "{}" })).status === 400, "sig not last is 400");
const late = await radio.request("POST", "/radio/pair", { alg: "Ed25519" }, { ts: Date.now() - 6 * 60_000 });
check(late.status === 401 && late.body?.error === "Clock" && !!late.headers.get("date"), "ts 6 minutes off is 401 Clock, with Date");
await sleep(POLL);
const once = await radio.signUrl("POST", `${BASE}/radio/pair`, JSON.stringify({ alg: "Ed25519" }));
const send = () => fetch(once, { method: "POST", body: JSON.stringify({ alg: "Ed25519" }), headers: { "CF-Connecting-IP": IP } });
const sent = await send();
const replayed = await send();
check(sent.status === 200 && replayed.status === 401 && (await replayed.json()).error === "Replayed", "the same signed request twice is 401 Replayed");

// A Push token (#312, RFC 0005): registered for one of its Channels, and a Turn there still granted at once.
const PTT = "ab".repeat(32);
const reg = await radio.request("POST", "/radio/push", { kind: "apns-ptt", token: PTT, env: "sandbox", ref: kitchen.ref });
check(reg.status === 200 && reg.body?.state === "registered", "the paired Radio registers a Push token for its kitchen: 200 registered");
const offList = await radio.request("POST", "/radio/push", { kind: "apns-ptt", token: PTT, env: "sandbox", ref: "f".repeat(32) });
check(offList.status === 404 && offList.body?.error === "No such Channel", "a ref not on its list is 404 No such Channel");
const badPush = await radio.request("POST", "/radio/push", { kind: "apns-ptt", token: "NOT HEX", env: "sandbox", ref: kitchen.ref });
check(badPush.status === 400 && badPush.body?.error === "Bad push", "a token that isn't lowercase hex is 400 Bad push");
const talker = testMember(kitchen.name, `Talker ${RUN}`);
if (await talker.opened) {
  await talker.waitFor((m) => m.t === "joined");
  talker.send({ t: "floor" });
  check(!!(await talker.waitFor((m) => m.t === "granted")), "a Turn on the kitchen is granted while the off-Channel Radio is woken (no APNs key here: skipped, logged)");
  talker.send({ t: "end" });
  await talker.close();
} else check(false, "a Member joins the kitchen to take a Turn");
const cleared = await radio.request("POST", "/radio/push", { kind: "apns-ptt", token: null });
check(cleared.status === 200 && cleared.body?.state === "cleared", "null clears it: 200 cleared");
await radio.request("POST", "/radio/push", { kind: "apns-ptt", token: PTT, env: "sandbox", ref: kitchen.ref });

// A notify token beside it (#479, RFC 0009): one per family, for its whole Channel list.
const kinds = await radio.request("GET", "/radio/push");
check(kinds.status === 200 && Array.isArray(kinds.body?.kinds) && !kinds.body.kinds.includes("fcm"), "GET /radio/push lists the kinds it sends to: 200, and no fcm without its adapter");
const notifyReg = await radio.request("POST", "/radio/push", { kind: "fcm", token: `fcm-${RUN}`, refs: [kitchen.ref], notify: "words" });
check(notifyReg.status === 200 && notifyReg.body?.state === "registered", "the Radio registers a notify token for its Channels beside its wake token: 200 registered");
const wrongField = await radio.request("POST", "/radio/push", { kind: "fcm", token: `fcm-${RUN}`, refs: [kitchen.ref], ref: kitchen.ref });
check(wrongField.status === 400 && wrongField.body?.error === "Bad push", "apns-ptt's ref with fcm is 400 Bad push");
const notifyTalker = testMember(kitchen.name, `Talker ${RUN}`);
if (await notifyTalker.opened) {
  await notifyTalker.waitFor((m) => m.t === "joined");
  notifyTalker.send({ t: "floor" });
  check(!!(await notifyTalker.waitFor((m) => m.t === "granted")), "a Turn is still granted at once with both tokens registered");
  notifyTalker.send({ t: "end" });
  check(!!(await notifyTalker.waitFor((m) => m.t === "end")), "and ends at once, its transcript push waiting on the words");
  await notifyTalker.close();
} else check(false, "a Member joins the kitchen to take a second Turn");

// Looking up a Turn by the id its push carried (#533, protocol "Looking Up a Turn"). No push
// kind is configured under `wrangler dev`, so the id is read from the service's log line for
// the push it skipped: `push: skipped 1, apns-ptt not configured (...): turn <id>`.
const lookup = (turn, more = "") => radio.request("GET", "/transcripts", undefined, { query: `ref=${kitchen.ref}&turn=${turn}${more}` });
if (existsSync(WRANGLER_LOG)) {
  const from = statSync(WRANGLER_LOG).size;
  const looked = testMember(kitchen.name, `Pat ${RUN}`);
  if (await looked.opened) {
    const me = (await looked.waitFor((m) => m.t === "joined"))?.you;
    looked.send({ t: "floor" });
    await looked.waitFor((m) => m.t === "granted");
    looked.ws.send(frame(me, 5, 0));
    let id = null;
    for (let i = 0; i < 50 && !id; i++, await sleep(100)) id = readFileSync(WRANGLER_LOG).subarray(from).toString().match(/push: skipped \d+, apns-ptt [^\n]*: turn ([0-9a-f]{16})/)?.[1] ?? null;
    check(!!id, `the Turn's push carries its id (${id}), logged as skipped here`);
    const talking = await lookup(id);
    check(talking.status === 200 && JSON.stringify(talking.body) === JSON.stringify({ turn: { name: `Pat ${RUN}`, state: "talking" } }), `the paired Radio looks it up while it goes on: ${JSON.stringify(talking.body)}`);
    looked.send({ t: "end" });
    await looked.waitFor((m) => m.t === "end");
    const ended = await lookup(id);
    check(ended.status === 200 && ended.body?.turn?.state === "ended" && Number.isInteger(ended.body.turn.at) && !("text" in ended.body.turn), `and once it ends, before its words: ${JSON.stringify(ended.body)}`);
    const said = await fetch(`${BASE}/transcribe?token=${encodeURIComponent(TOKEN ?? "")}&channel=${kitchen.name}&who=${me}&spurt=5`, { method: "POST", body: wav(new Int16Array(16000)), headers: { "Content-Type": "audio/wav" } });
    const words = said.status === 200 ? (await said.json()).text : null;
    const transcript = await looked.waitFor((m) => m.t === "transcript");
    const found = await lookup(id);
    check(
      !!words && JSON.stringify(found.body) === JSON.stringify({ turn: { name: `Pat ${RUN}`, state: "ended", at: transcript?.at, text: words } }),
      `and with its Transcript, its words and the Transcript's at: ${JSON.stringify(found.body)}`,
    );
    if (said.status === 502) console.log("        (502: no Workers AI here. Start wrangler dev with --var FAKE_TRANSCRIPT:<words>)");
    await looked.close();
  } else check(false, "a Member joins the kitchen to take a Turn to look up");
} else console.log("  (skipped the Turn lookup by a push's id: no wrangler dev log to read; set WRANGLER_LOG)");
const unknown = await lookup("0123456789abcdef");
check(unknown.status === 200 && JSON.stringify(unknown.body) === '{"turn":null}', "an id the Channel doesn't know is {turn: null}");
const badTurn = await lookup("NOT-A-TURN-ID-16");
check(badTurn.status === 400 && badTurn.body?.error === "Bad channel, ref, before or turn", "a turn that isn't 16 lowercase hex characters is 400");
check((await lookup("0123456789abcdef", "&before=1")).status === 400, "turn with before is 400");

const notifyCleared = await radio.request("POST", "/radio/push", { kind: "webpush", token: null });
check(notifyCleared.status === 200 && notifyCleared.body?.state === "cleared", "null with any notify kind clears the notify token: 200 cleared");

// Removed: refused for good.
check((await admin(`/radios/${added.body?.ref}`, "DELETE")).status === 204, "the Admin removes the Radio: 204");
const pushGone = await radio.request("POST", "/radio/push", { kind: "apns-ptt", token: null });
check(pushGone.status === 410 && pushGone.body?.error === "Removed", "a removed Radio's /radio/push is 410 Removed");
await sleep(POLL);
const gone = await radio.pair("R1");
check(gone.status === 410 && gone.body?.error === "Removed", "the removed Radio's key is refused: 410 Removed");
check(!(await admin("/radios")).body?.list?.some((r) => r.ref === added.body?.ref), "and it is no longer listed");
check((await admin(`/radios/${added.body?.ref}`, "DELETE")).status === 404, "removing it again is 404");

const changes = (await admin("/changes?limit=50")).body?.list ?? [];
check(
  ["added Radio", "removed Radio"].every((a) => changes.some((e) => e.action === a && e.name === `Kitchen ${RUN}` && e.admin === "local")),
  "the record of changes has the Radio added and removed, by the Admin",
);

// The limit on new keys from one address.
const crowd = ip(2);
const answers = [];
for (let i = 0; i < 11; i++) answers.push(await (await testRadio({ ip: crowd })).pair("R1"));
check(answers.slice(0, 10).every((a) => a.status === 200) && answers[10].status === 429 && Number(answers[10].headers.get("retry-after")) > 0, "the 11th new key in an hour from one address is 429, with Retry-After");

// talk.html pairs from the site (#284): a preflight, and CORS on every answer, refusals included.
const SITE = "https://popsradio.chrisbarlow.nz";
const pre = await fetch(`${BASE}/radio/pair`, { method: "OPTIONS", headers: { Origin: SITE, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" } });
check(
  pre.status === 204 && pre.headers.get("access-control-allow-origin") === SITE && /POST/.test(pre.headers.get("access-control-allow-methods") ?? "") && /content-type/i.test(pre.headers.get("access-control-allow-headers") ?? ""),
  "the preflight from the site is 204 with Allow-Origin, -Methods and -Headers",
);
const fromSite = await fetch(await (await testRadio({ ip: ip(3) })).signUrl("POST", `${BASE}/radio/pair`, JSON.stringify({ alg: "Ed25519" })), {
  method: "POST", body: JSON.stringify({ alg: "Ed25519" }), headers: { Origin: SITE, "Content-Type": "application/json", "CF-Connecting-IP": ip(3) },
});
check(fromSite.status === 200 && fromSite.headers.get("access-control-allow-origin") === SITE && /Date/.test(fromSite.headers.get("access-control-expose-headers") ?? ""), "an answer to the site carries Allow-Origin and exposes Date");
const refusedFromSite = await fetch(`${BASE}/radio/pair?key=x`, { method: "POST", body: "{}", headers: { Origin: SITE } });
check(refusedFromSite.status === 400 && refusedFromSite.headers.get("access-control-allow-origin") === SITE, "a refusal carries Allow-Origin too, so the page can read it");
// And its Channel list (#207), which a page fetches with If-None-Match: a preflight too.
const listPre = await fetch(`${BASE}/radio/channels`, { method: "OPTIONS", headers: { Origin: SITE, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "if-none-match" } });
check(
  listPre.status === 204 && listPre.headers.get("access-control-allow-origin") === SITE && /if-none-match/i.test(listPre.headers.get("access-control-allow-headers") ?? ""),
  "the preflight for /radio/channels from the site is 204, allowing If-None-Match",
);
const listFromSite = await fetch(`${BASE}/radio/channels`, { headers: { Origin: SITE } });
check(listFromSite.status === 400 && listFromSite.headers.get("access-control-allow-origin") === SITE && /ETag/i.test(listFromSite.headers.get("access-control-expose-headers") ?? ""), "a list answer to the site carries Allow-Origin and exposes ETag");
check(!(await fetch(`${BASE}/radio/pair`, { method: "OPTIONS", headers: { Origin: "https://example.com" } })).headers.get("access-control-allow-origin"), "another site gets no Allow-Origin");
const tokenOnly = await fetch(`${BASE}/radio/pair?token=${encodeURIComponent(TOKEN ?? "")}`, { method: "POST", body: JSON.stringify({ alg: "Ed25519" }) });
check(tokenOnly.status === 400, "the shared token alone can't pair: 400, a Radio signs with its own key");

check((await fetch(`${BASE}/portal/api/radios`)).status === 401, "/portal/api/radios without the Portal's sign-in is 401");
check((await fetch(`${BASE}/radio/pair`)).status === 405, "GET /radio/pair is 405");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
