// The notifier (#479, RFC 0009, protocol "Registering a Push Token" and "When the Service
// Pushes"): registering the notify kinds beside `apns-ptt`, one token per family, and the
// `turn` and `transcript` pushes with their rules. The real Worker, registers and Channel
// objects (paired-world.mjs), with the test adapter (PUSH_TEST) standing in for every kind:
// it records each push and answers as the test says, so no Apple or Google is needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world, clock, B, FIRST, TOKEN, WS } from "./paired-world.mjs";
import { frame } from "./radio.mjs";

const { TRANSCRIPT_WAIT_MS, QUIET_MS, WAKE_STARTS_QUIET_TIMER, PUSH_LIMIT } = await import("../src/push-rules.ts");

const OWNER = "chris@example.com";
const STEWARD = "stew@example.com";
const PTT = "a1".repeat(32);
const ALERT = "b2".repeat(32);
const FCM = "dQw4w9WgXcQ:APA91bH-x7_fake";
const P256DH = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
const AUTH = "tBHItJI5svbpez7KI4CCXg";
const SUB = { endpoint: "https://fcm.googleapis.com/fcm/send/eW1Q", keys: { p256dh: P256DH, auth: AUTH } };
const WORDS = "Dinner's ready";

/** The test adapter: every push it was handed, in order. `answer(push)` says what the push service answers; 201 by default. */
function recorder(answer = () => ({ status: 201 })) {
  const sent = [];
  return { sent, send: async (push) => (sent.push(push), answer(push)) };
}

/** A world with the test adapter, a kitchen and a hall, and Kitchen R1 paired on both. */
async function kitchen(push = recorder()) {
  const w = await world();
  w.env.PUSH_TEST = push;
  w.env.STEWARDS = STEWARD;
  const k = await w.make("kitchen");
  const hall = await w.make("hall");
  const radio = await w.pair("Kitchen R1", [k.ref, hall.ref]);
  return { w, push, kitchen: k, hall, radio };
}

/** POST /radio/push from `radio`, with `body` (an object, sent as JSON, or a string as it is). */
async function register(radio, body) {
  const rawBody = typeof body === "string" ? body : JSON.stringify(body);
  return radio.call("/radio/push", { method: "POST", rawBody, headers: { "Content-Type": "application/json" } });
}
const ok = async (radio, body) => assert.equal(await answer(await register(radio, body)), '200 {"state":"registered"}', JSON.stringify(body));
const answer = async (r) => `${r.status} ${JSON.stringify(await r.json())}`;

const ptt = (ref, token = PTT) => ({ kind: "apns-ptt", token, env: "production", ref });
const fcm = (refs, notify, token = FCM) => ({ kind: "fcm", token, refs, ...(notify && { notify }) });
const alert = (refs, notify, token = ALERT) => ({ kind: "apns-alert", token, env: "sandbox", refs, ...(notify && { notify }) });
const webpush = (refs, notify, token = SUB) => ({ kind: "webpush", token, refs, ...(notify && { notify }) });

/** Pop joins `name` by name, as the test token: Pop's socket and member id. */
async function joinByName(w, name = "kitchen", who = "Pop") {
  const joined = await w.call(`/channel/${name}/ws?name=${who}`, { token: TOKEN, headers: WS });
  assert.equal(joined.status, 101, `${who} joins`);
  const ws = w.object(name).sockets.at(-1);
  return { ws, id: ws.sent[0].you };
}

/** `radio` joins the Channel `ref` (named `name`) by reference: its socket and member id. */
async function joinByRef(w, radio, ref, name) {
  assert.equal((await radio.call(`/ref/${ref}/ws`, { headers: WS })).status, 101);
  const ws = w.object(name).sockets.at(-1);
  return { ws, id: ws.sent[0].you };
}

let spurts = 0;
/**
 * A Turn by `talker` on the Channel `name`: the Floor, one Frame, and `end`. Its spurt,
 * for the Transcript. `end: false` leaves it going.
 */
async function turn(w, talker, name = "kitchen", { end = true } = {}) {
  const ch = w.object(name);
  const spurt = ++spurts;
  ch.pastHoldOff(); // a person pressing again a moment later
  await ch.ch.webSocketMessage(talker.ws, JSON.stringify({ t: "floor" }));
  await ch.ch.webSocketMessage(talker.ws, frame(talker.id, spurt, 0, 40).slice().buffer);
  if (end) await ch.ch.webSocketMessage(talker.ws, JSON.stringify({ t: "end" }));
  await ch.settle();
  return spurt;
}

/** The Turn's words, from /transcribe's side. */
async function words(w, talker, spurt, name = "kitchen") {
  const ch = w.object(name);
  assert.equal(await ch.ch.transcript(talker.id, spurt, WORDS, talker.ws.attachment.radio ?? null), "sent");
  await ch.settle();
}

/** What each push was: [kind, event, quiet?] for each recorded push, in order. */
const what = (push) => push.sent.map((p) => [p.kind, p.payload.event, p.payload.quiet === true]);

// ---- Registering ----

test("each notify kind registers with refs and notify, kept with the Radio; notify is turns when absent", async () => {
  const { w, kitchen: k, hall, radio } = await kitchen();
  await ok(radio, fcm([k.ref, hall.ref]));
  assert.deepEqual(w.register(FIRST).pushTokens(), [{ radio: radio.ref, kind: "fcm", token: FCM, refs: [k.ref, hall.ref], notify: "turns" }]);
  await ok(radio, alert([hall.ref], "words"));
  assert.deepEqual(w.register(FIRST).pushTokens(), [{ radio: radio.ref, kind: "apns-alert", token: ALERT, env: "sandbox", refs: [hall.ref], notify: "words" }]);
  await ok(radio, webpush([k.ref], "off"));
  assert.deepEqual(w.register(FIRST).pushTokens(), [{ radio: radio.ref, kind: "webpush", token: SUB, refs: [k.ref], notify: "off" }]);
});

test("one token per family: a notify token replaces the notify token whatever its kind, and leaves the wake token alone", async () => {
  const { w, kitchen: k, hall, radio } = await kitchen();
  await ok(radio, ptt(k.ref));
  await ok(radio, alert([k.ref, hall.ref]));
  await ok(radio, fcm([hall.ref], "words"));
  assert.deepEqual(
    w.register(FIRST).pushTokens().map((t) => [t.kind, t.token]),
    [
      ["apns-ptt", PTT],
      ["fcm", FCM],
    ],
  );
  // A wake token replaces only the wake token.
  await ok(radio, ptt(hall.ref, "c3".repeat(32)));
  assert.deepEqual(w.register(FIRST).pushTokens().map((t) => t.kind), ["apns-ptt", "fcm"]);
  // Registering again with the same token changes notify.
  await ok(radio, fcm([hall.ref], "off"));
  assert.equal(w.register(FIRST).pushTokens().find((t) => t.kind === "fcm").notify, "off");
});

test("null clears the kind's family, whatever kind holds it; other fields are ignored with null", async () => {
  const { w, kitchen: k, radio } = await kitchen();
  await ok(radio, ptt(k.ref));
  await ok(radio, alert([k.ref]));
  assert.equal(await answer(await register(radio, { kind: "webpush", token: null, ref: 7, refs: "x" })), '200 {"state":"cleared"}');
  assert.deepEqual(w.register(FIRST).pushTokens().map((t) => t.kind), ["apns-ptt"], "the notify token went, the wake token stayed");
  assert.equal(await answer(await register(radio, { kind: "fcm", token: null })), '200 {"state":"cleared"}', "clearing none is fine");
  assert.equal(await answer(await register(radio, { kind: "apns-ptt", token: null })), '200 {"state":"cleared"}');
  assert.deepEqual(w.register(FIRST).pushTokens(), []);
});

test("a body that breaks a notify kind's rules is 400 Bad push, and keeps nothing", async () => {
  const { w, kitchen: k, radio } = await kitchen();
  const refs = [k.ref];
  const bad = [
    { kind: "elsewhere", token: "x", refs },
    { kind: "fcm", refs },
    fcm([]),
    fcm(Array.from({ length: 101 }, (_, i) => i.toString(16).padStart(32, "0"))),
    fcm([k.ref, k.ref]),
    fcm([7]),
    { ...fcm(refs), refs: k.ref },
    fcm(refs, "sometimes"),
    { ...fcm(refs), notify: true },
    { ...fcm(refs), ref: k.ref }, // apns-ptt's field
    { ...fcm(refs), env: "production" }, // apns's field
    { ...ptt(k.ref), refs }, // a notify kind's field
    { ...ptt(k.ref), notify: "words" },
    { ...alert(refs), ref: k.ref },
    { kind: "apns-alert", token: ALERT, refs }, // no env
    alert(refs, undefined, "NOT-HEX"),
    fcm(refs, undefined, ""),
    fcm(refs, undefined, "a".repeat(4097)),
    fcm(refs, undefined, "has space"),
    fcm(refs, undefined, "tab\there"),
    fcm(refs, undefined, "ctl\u0085"),
    fcm(refs, undefined, 12),
    webpush(refs, undefined, "a string"),
    webpush(refs, undefined, { ...SUB, endpoint: "http://fcm.googleapis.com/fcm/send/x" }),
    webpush(refs, undefined, { ...SUB, endpoint: "https://evil.example/push" }),
    webpush(refs, undefined, { ...SUB, endpoint: "https://10.0.0.1/push" }),
    webpush(refs, undefined, { ...SUB, endpoint: "https://fcm.googleapis.com:8443/fcm/send/x" }),
    webpush(refs, undefined, { ...SUB, endpoint: "https://fcm.googleapis.com.evil.example/x" }),
    webpush(refs, undefined, { ...SUB, endpoint: `https://fcm.googleapis.com/${"x".repeat(2048)}` }),
    webpush(refs, undefined, { ...SUB, keys: { p256dh: P256DH } }),
    webpush(refs, undefined, { ...SUB, keys: { p256dh: P256DH.slice(0, -4), auth: AUTH } }),
    webpush(refs, undefined, { ...SUB, keys: { p256dh: P256DH, auth: "tBHItJI5svbpez7KI4CC" } }),
    webpush(refs, undefined, { ...SUB, keys: { p256dh: "not base64url!", auth: AUTH } }),
  ];
  for (const body of bad) assert.equal(await answer(await register(radio, body)), '400 {"error":"Bad push"}', JSON.stringify(body).slice(0, 200));
  assert.deepEqual(w.register(FIRST).pushTokens(), []);
});

test("the push services the service sends to: Chrome's, Firefox's, Safari's and Edge's; and expirationTime is ignored", async () => {
  const { w, kitchen: k, radio } = await kitchen();
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/QGuQ",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ]) {
    await ok(radio, webpush([k.ref], "turns", { ...SUB, endpoint, expirationTime: null }));
    assert.deepEqual(w.register(FIRST).pushTokens()[0].token, { endpoint, keys: SUB.keys }, endpoint);
  }
});

test("a field the spec doesn't name is ignored", async () => {
  const { w, kitchen: k, radio } = await kitchen();
  await ok(radio, { ...fcm([k.ref], "words"), later: { anything: 1 } });
  assert.equal(w.register(FIRST).pushTokens()[0].notify, "words");
});

test("any entry of refs not on the Radio's list is 404 No such Channel, and nothing is registered or replaced", async () => {
  const { w, kitchen: k, radio } = await kitchen();
  const garden = await w.make("garden"); // in the Account, not on the Radio
  const theirs = await w.make("kitchen", B);
  await ok(radio, alert([k.ref]));
  for (const ref of [garden.ref, theirs.ref, "f".repeat(32)]) {
    assert.equal(await answer(await register(radio, fcm([k.ref, ref], "words"))), '404 {"error":"No such Channel"}', ref);
  }
  assert.deepEqual(w.register(FIRST).pushTokens().map((t) => [t.kind, t.refs]), [["apns-alert", [k.ref]]]);
  assert.deepEqual(w.register(B).pushTokens(), []);
});

test("registrations of both families count against one 10 a minute from a key", async () => {
  const { kitchen: k, radio } = await kitchen();
  const time = clock();
  try {
    for (let i = 0; i < 5; i++) {
      assert.equal((await register(radio, ptt(k.ref))).status, 200);
      assert.equal((await register(radio, fcm([k.ref]))).status, 200);
    }
    assert.equal(await answer(await register(radio, fcm([k.ref]))), '429 {"error":"Too many"}');
  } finally {
    time.restore();
  }
});

test("a Channel leaving the Radio's list leaves refs; a notify token with no refs left is forgotten", async () => {
  const { w, kitchen: k, hall, radio } = await kitchen();
  await ok(radio, fcm([k.ref, hall.ref], "words"));
  const off = await w.call(`/portal/api/radios/${radio.ref}`, { method: "PATCH", as: OWNER, body: { channels: [hall.ref] } });
  assert.equal(off.status, 200);
  assert.deepEqual(w.register(FIRST).pushTokens().map((t) => t.refs), [[hall.ref]]);
  // Back on the list, the kitchen doesn't come back into refs: the Radio registers again.
  assert.equal((await w.call(`/portal/api/radios/${radio.ref}`, { method: "PATCH", as: OWNER, body: { channels: [k.ref, hall.ref] } })).status, 200);
  assert.deepEqual(w.register(FIRST).pushTokens().map((t) => t.refs), [[hall.ref]]);
  // Archiving the hall leaves none: the token is forgotten.
  assert.equal((await w.call(`/portal/api/channels/${hall.ref}`, { method: "PATCH", as: OWNER, body: { archived: true } })).status, 200);
  assert.deepEqual(w.register(FIRST).pushTokens(), []);
});

test("a removed Radio's tokens of both families are gone", async () => {
  const { w, kitchen: k, radio } = await kitchen();
  await ok(radio, ptt(k.ref));
  await ok(radio, fcm([k.ref]));
  assert.equal((await w.call(`/portal/api/radios/${radio.ref}`, { method: "DELETE", as: OWNER })).status, 204);
  assert.deepEqual(w.register(FIRST).pushTokens(), []);
});

test("GET /radio/push lists the kinds this deployment sends to", async () => {
  const { w, radio } = await kitchen();
  const ask = async () => answer(await radio.call("/radio/push"));
  assert.equal(await ask(), '200 {"kinds":["apns-ptt","apns-alert","fcm","webpush"]}', "the test adapter stands in for every kind");
  delete w.env.PUSH_TEST;
  assert.equal(await ask(), '200 {"kinds":[]}', "no credentials: none");
  w.env.APNS = recorder();
  assert.equal(await ask(), '200 {"kinds":["apns-ptt"]}');
  w.env.APNS_ALERT = recorder();
  assert.equal(await ask(), '200 {"kinds":["apns-ptt","apns-alert"]}', "fcm and webpush wait for their adapters (#481, #480)");
});

test("GET /radio/push has no limit of its own and doesn't use up the POSTs' 10 a minute (#526, open question 1)", async () => {
  const { kitchen: k, radio } = await kitchen();
  const time = clock();
  try {
    for (let i = 0; i < 15; i++) assert.equal((await radio.call("/radio/push")).status, 200, `GET ${i + 1}`);
    for (let i = 0; i < 10; i++) assert.equal((await register(radio, fcm([k.ref]))).status, 200, `POST ${i + 1}`);
  } finally {
    time.restore();
  }
});

test("while the Account is closed, GET and POST /radio/push are 423 Account closed", async () => {
  const { w, kitchen: k, radio } = await kitchen();
  assert.equal((await w.call(`/portal/api/beta/accounts/${encodeURIComponent(FIRST)}/suspend`, { method: "POST", as: STEWARD })).status, 200);
  assert.equal((await radio.call("/radio/push")).status, 423);
  assert.equal((await register(radio, fcm([k.ref]))).status, 423);
});

// ---- Turn pushes ----

test("a turn push goes to every wake token for the Channel and every turns notify token holding it; not to words, off, or another Channel's", async () => {
  const { w, push, kitchen: k, hall, radio } = await kitchen();
  const radios = {};
  for (const name of ["Wake", "Alert", "Fcm", "Web", "Words", "Off", "Hall"]) radios[name] = await w.pair(`${name} R1`, [k.ref, hall.ref]);
  await ok(radios.Wake, ptt(k.ref));
  await ok(radios.Alert, alert([k.ref]));
  await ok(radios.Fcm, fcm([hall.ref, k.ref], "turns"));
  await ok(radios.Web, webpush([k.ref]));
  await ok(radios.Words, fcm([k.ref], "words"));
  await ok(radios.Off, fcm([k.ref], "off"));
  await ok(radios.Hall, alert([hall.ref]));
  const pop = await joinByName(w);
  await turn(w, pop, "kitchen", { end: false });
  assert.deepEqual(pop.ws.sent.at(-1), { t: "granted", limit: 60000 });
  const byRadio = Object.fromEntries(Object.entries(radios).map(([n, r]) => [r.ref, n]));
  assert.deepEqual(push.sent.map((p) => [byRadio[p.radio], p.kind, p.payload.event]).sort(), [
    ["Alert", "apns-alert", "turn"],
    ["Fcm", "fcm", "turn"],
    ["Wake", "apns-ptt", "turn"],
    ["Web", "webpush", "turn"],
  ]);
  const ids = new Set(push.sent.map((p) => p.payload.turn));
  assert.equal(ids.size, 1, "one Turn, one id");
  assert.match([...ids][0], /^[0-9a-f]{16}$/);
  assert.ok(push.sent.every((p) => p.payload.ref === k.ref));
});

test("a Radio woken for this Channel gets no turns notify push as well; one woken for another Channel does", async () => {
  const { w, push, kitchen: k, hall, radio } = await kitchen();
  const den = await w.pair("Den R1", [k.ref, hall.ref]);
  await ok(radio, ptt(k.ref));
  await ok(radio, alert([k.ref, hall.ref]));
  await ok(den, ptt(hall.ref));
  await ok(den, alert([k.ref, hall.ref]));
  await turn(w, await joinByName(w));
  assert.deepEqual(push.sent.map((p) => [p.radio === radio.ref ? "Kitchen" : "Den", p.kind]).sort(), [
    ["Den", "apns-alert"],
    ["Kitchen", "apns-ptt"],
  ]);
});

test("a new Turn makes a new id; asking for the Floor again while holding it pushes nothing more", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, fcm([k.ref]));
  const pop = await joinByName(w);
  await turn(w, pop, "kitchen", { end: false });
  await w.object("kitchen").ch.webSocketMessage(pop.ws, JSON.stringify({ t: "floor" }));
  await w.object("kitchen").settle();
  assert.equal(push.sent.length, 1);
  await w.object("kitchen").ch.webSocketMessage(pop.ws, JSON.stringify({ t: "end" }));
  await turn(w, pop);
  assert.equal(push.sent.length, 2);
  assert.notEqual(push.sent[0].payload.turn, push.sent[1].payload.turn);
});

test("never to the Talker's Radio, nor to a Radio on the Channel now", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  const den = await w.pair("Den R1", [k.ref]);
  const loft = await w.pair("Loft R1", [k.ref]);
  await ok(radio, fcm([k.ref], "turns"));
  await ok(den, alert([k.ref], "turns"));
  await ok(loft, webpush([k.ref], "turns"));
  const talker = await joinByRef(w, radio, k.ref, "kitchen");
  await joinByRef(w, den, k.ref, "kitchen");
  await turn(w, talker);
  assert.deepEqual(push.sent.map((p) => p.radio), [loft.ref]);
});

// ---- Transcript pushes ----

test("a transcript push goes to words tokens once the Transcript is sent, after it, and with the Turn's id", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  const den = await w.pair("Den R1", [k.ref]);
  await ok(radio, fcm([k.ref], "words"));
  await ok(den, alert([k.ref], "turns"));
  const pop = await joinByName(w);
  const spurt = await turn(w, pop);
  assert.deepEqual(what(push), [["apns-alert", "turn", false]], "words gets no turn push");
  await words(w, pop, spurt);
  assert.deepEqual(pop.ws.sent.at(-1).t, "transcript", "the Transcript went first");
  assert.deepEqual(what(push), [
    ["apns-alert", "turn", false],
    ["fcm", "transcript", false],
  ]);
  assert.equal(push.sent[1].payload.turn, push.sent[0].payload.turn, "the same Turn's id");
  assert.equal(push.sent[1].radio, radio.ref);
});

test("a transcript push goes once per Turn: 30 s after end with no Transcript, and a Transcript after that sends nothing more", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, fcm([k.ref], "words"));
  const pop = await joinByName(w);
  const time = clock();
  try {
    const spurt = await turn(w, pop);
    const ch = w.object("kitchen");
    time.tick(TRANSCRIPT_WAIT_MS - 1000);
    await ch.ch.alarm();
    await ch.settle();
    assert.deepEqual(push.sent, [], "not yet");
    time.tick(1000);
    await ch.ch.alarm();
    await ch.settle();
    assert.deepEqual(what(push), [["fcm", "transcript", false]]);
    await words(w, pop, spurt);
    await ch.ch.alarm();
    await ch.settle();
    assert.equal(push.sent.length, 1, "the late Transcript sends nothing more");
  } finally {
    time.restore();
  }
});

test("a Transcript first, then the 30 s: one push", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, fcm([k.ref], "words"));
  const pop = await joinByName(w);
  const time = clock();
  try {
    await words(w, pop, await turn(w, pop));
    time.tick(TRANSCRIPT_WAIT_MS + 1);
    await w.object("kitchen").ch.alarm();
    await w.object("kitchen").settle();
    assert.equal(push.sent.length, 1);
  } finally {
    time.restore();
  }
});

test("the 30 s outlives the Channel's object: a fresh one finds the Turn waiting and pushes it from its alarm", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, fcm([k.ref], "words"));
  const pop = await joinByName(w);
  const time = clock();
  try {
    await turn(w, pop);
    const { channel } = await import("./fake-channel.mjs");
    // A new instance over a copy of the same storage, as after hibernation: the Turn's due time was kept there.
    const after = await channel(new Map(await w.object("kitchen").ch.ctx.storage.list()), w.env);
    time.tick(TRANSCRIPT_WAIT_MS + 1);
    await after.ch.alarm();
    await after.settle();
    assert.deepEqual(what(push), [["fcm", "transcript", false]]);
  } finally {
    time.restore();
  }
});

test("on a Private Channel, the transcript push goes at end, with no Transcript", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, alert([k.ref], "words"));
  const pop = await joinByName(w);
  await w.object("kitchen").ch.webSocketMessage(pop.ws, JSON.stringify({ t: "private", on: true }));
  await turn(w, pop);
  assert.deepEqual(what(push), [["apns-alert", "transcript", false]]);
});

test("while the Account's Transcripts are paused, the transcript push goes at end", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, alert([k.ref], "words"));
  const quota = await w.call(`/portal/api/beta/accounts/${encodeURIComponent(FIRST)}/quota`, { method: "PUT", as: STEWARD, body: { minutes: 0 } });
  assert.equal(quota.status, 200);
  await turn(w, await joinByName(w));
  assert.deepEqual(what(push), [["apns-alert", "transcript", false]]);
});

test("a Radio woken for the Channel and set to words gets both the wake push and the transcript push", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, ptt(k.ref));
  await ok(radio, alert([k.ref], "words"));
  const pop = await joinByName(w);
  await words(w, pop, await turn(w, pop));
  // #526, open question 3: the wake push starts the quiet timer, so the words come quietly.
  assert.deepEqual(what(push), [
    ["apns-ptt", "turn", false],
    ["apns-alert", "transcript", WAKE_STARTS_QUIET_TIMER],
  ]);
});

test("on the Channel is judged when the push goes: a Radio that has left by then gets the transcript push; the Talker's Radio never", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  const den = await w.pair("Den R1", [k.ref]);
  await ok(radio, fcm([k.ref], "words"));
  await ok(den, fcm([k.ref], "words", "den-token"));
  const talker = await joinByRef(w, radio, k.ref, "kitchen");
  const listener = await joinByRef(w, den, k.ref, "kitchen");
  const spurt = await turn(w, talker);
  const ch = w.object("kitchen");
  await ch.ch.webSocketClose(listener.ws, 1000, "");
  await words(w, talker, spurt);
  assert.deepEqual(push.sent.map((p) => p.radio), [den.ref]);
  // The Talker gone too before the 30 s: still never pushed for its own Turn.
  const time = clock();
  try {
    const spurt2 = await turn(w, talker);
    await ch.ch.webSocketClose(talker.ws, 1000, "");
    time.tick(TRANSCRIPT_WAIT_MS + 1);
    await ch.ch.alarm();
    await ch.settle();
    assert.ok(spurt2);
    assert.deepEqual(push.sent.map((p) => p.radio), [den.ref, den.ref]);
  } finally {
    time.restore();
  }
});

// ---- The limits ----

test("quiet by default: within 60 s of an alerting push for the same Radio and Channel, a push is a quiet update", async () => {
  const { w, push, kitchen: k, hall, radio } = await kitchen();
  await ok(radio, fcm([k.ref, hall.ref], "turns"));
  const pop = await joinByName(w);
  const sam = await joinByName(w, "hall", "Sam");
  const time = clock();
  try {
    await turn(w, pop);
    time.tick(QUIET_MS - 1000);
    await turn(w, pop);
    await turn(w, sam, "hall"); // another Channel: its own minute
    time.tick(1001); // a minute since the last alert, though only 1 s since the quiet one
    await turn(w, pop);
  } finally {
    time.restore();
  }
  assert.deepEqual(
    push.sent.map((p) => [p.payload.ref === k.ref ? "kitchen" : "hall", p.payload.quiet === true]),
    [
      ["kitchen", false],
      ["kitchen", true],
      ["hall", false],
      ["kitchen", false],
    ],
  );
  assert.ok(push.sent.every((p) => p.payload.quiet === undefined || p.payload.quiet === true), "quiet is present only as true");
});

test("the quiet timer survives the Account object being evicted (#591)", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, fcm([k.ref], "turns"));
  const pop = await joinByName(w);
  const time = clock();
  try {
    await turn(w, pop);
    w.evict(FIRST);
    time.tick(34_000);
    await turn(w, pop);
    w.evict(FIRST);
    time.tick(QUIET_MS - 34_000); // a minute since the one alert
    await turn(w, pop);
  } finally {
    time.restore();
  }
  assert.deepEqual(what(push), [
    ["fcm", "turn", false],
    ["fcm", "turn", true],
    ["fcm", "turn", false],
  ]);
});

test("a wake push is never quiet", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, ptt(k.ref));
  const pop = await joinByName(w);
  await turn(w, pop);
  await turn(w, pop);
  assert.deepEqual(what(push), [
    ["apns-ptt", "turn", false],
    ["apns-ptt", "turn", false],
  ]);
});

test("no more than 20 pushes a minute to one Radio, across both families; past that they are dropped", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, ptt(k.ref));
  await ok(radio, alert([k.ref], "words"));
  const pop = await joinByName(w);
  const time = clock();
  try {
    for (let i = 0; i < 15; i++) await words(w, pop, await turn(w, pop)); // a wake and a transcript push each
    assert.equal(push.sent.length, PUSH_LIMIT);
    assert.equal(push.sent.filter((p) => p.kind === "apns-ptt").length, 10);
    time.tick(60_001);
    await turn(w, pop);
    assert.equal(push.sent.length, PUSH_LIMIT + 1, "a minute on");
  } finally {
    time.restore();
  }
});

test("the 20 a minute survives the Account object being evicted (#593)", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, ptt(k.ref));
  const pop = await joinByName(w);
  const time = clock();
  try {
    for (let i = 0; i < PUSH_LIMIT; i++) {
      await turn(w, pop); // a wake push each
      time.tick(1000);
    }
    assert.equal(push.sent.length, PUSH_LIMIT);
    w.evict(FIRST);
    await turn(w, pop); // the 21st in the minute, on a new instance
    assert.equal(push.sent.length, PUSH_LIMIT, "the 21st is dropped across an eviction");
    time.tick(60_001 - PUSH_LIMIT * 1000 + 1000); // the first is a minute old
    w.evict(FIRST);
    await turn(w, pop);
    assert.equal(push.sent.length, PUSH_LIMIT + 1, "a minute on");
  } finally {
    time.restore();
  }
});

test("no push while the Account is closed", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, ptt(k.ref));
  await ok(radio, alert([k.ref], "words"));
  const pop = await joinByName(w);
  const ch = w.object("kitchen");
  await turn(w, pop);
  assert.equal(push.sent.length, 1);
  assert.equal((await w.call(`/portal/api/beta/accounts/${encodeURIComponent(FIRST)}/suspend`, { method: "POST", as: STEWARD })).status, 200);
  // Pop is closed off the Channel by the suspension; the words' 30 s still comes, and pushes nothing.
  const time = clock();
  try {
    time.tick(TRANSCRIPT_WAIT_MS + 1);
    await ch.ch.alarm();
    await ch.settle();
  } finally {
    time.restore();
  }
  assert.equal(push.sent.length, 1);
});

// ---- Forgetting tokens ----

test("each kind's gone answer forgets its token; other failures keep it, and the other family's token stays", async () => {
  const gone = {
    "apns-alert": { status: 410, reason: "Unregistered" },
    fcm: { status: 404, reason: "UNREGISTERED" },
    webpush: { status: 410 },
  };
  for (const [kind, refusal] of Object.entries(gone)) {
    const push = recorder((p) => (p.kind === kind ? refusal : { status: 200 }));
    const { w, kitchen: k, radio } = await kitchen(push);
    await ok(radio, ptt(k.ref));
    const body = { "apns-alert": alert, fcm, webpush }[kind]([k.ref], "words");
    await ok(radio, body);
    const pop = await joinByName(w);
    await words(w, pop, await turn(w, pop));
    assert.deepEqual(w.register(FIRST).pushTokens().map((t) => t.kind), ["apns-ptt"], `${kind} ${JSON.stringify(refusal)}`);
  }
});

test("the gone answers are each kind's own: fcm's 400 INVALID_ARGUMENT, a 500, and an unreachable service keep the token", async () => {
  const keeps = [
    ["fcm", { status: 400, reason: "INVALID_ARGUMENT" }],
    ["fcm", { status: 403, reason: "PERMISSION_DENIED" }],
    ["webpush", { status: 500 }],
    ["webpush", { status: 0, reason: "unreachable" }],
    ["apns-alert", { status: 400, reason: "BadCollapseId" }],
  ];
  const forgets = [
    ["fcm", { status: 403, reason: "SENDER_ID_MISMATCH" }],
    ["webpush", { status: 404 }],
    ["apns-alert", { status: 400, reason: "BadDeviceToken" }],
    ["apns-alert", { status: 400, reason: "DeviceTokenNotForTopic" }],
  ];
  for (const [list, kept] of [
    [keeps, true],
    [forgets, false],
  ]) {
    for (const [kind, refusal] of list) {
      const { w, kitchen: k, radio } = await kitchen(recorder(() => refusal));
      await ok(radio, { "apns-alert": alert, fcm, webpush }[kind]([k.ref], "turns"));
      await turn(w, await joinByName(w));
      assert.equal(w.register(FIRST).pushTokens().length, kept ? 1 : 0, `${kind} ${JSON.stringify(refusal)}`);
    }
  }
});

test("a token refused is forgotten only if the Radio hasn't registered a new one since", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const { w, kitchen: k, radio } = await kitchen(recorder(async () => (await gate, { status: 404, reason: "UNREGISTERED" })));
  await ok(radio, fcm([k.ref]));
  const pop = await joinByName(w);
  const ch = w.object("kitchen");
  await ch.ch.webSocketMessage(pop.ws, JSON.stringify({ t: "floor" }));
  await ok(radio, fcm([k.ref], "turns", "a-new-token"));
  release();
  await ch.settle();
  assert.deepEqual(w.register(FIRST).pushTokens().map((t) => t.token), ["a-new-token"]);
});

// ---- The payload ----

test("the payload carries ref, event, turn and quiet, and never a name, words or audio", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  const den = await w.pair("Den R1", [k.ref]);
  await ok(radio, ptt(k.ref));
  await ok(radio, alert([k.ref], "words"));
  await ok(den, webpush([k.ref], "turns"));
  const pop = await joinByName(w, "kitchen", "Pat");
  const time = clock();
  try {
    await words(w, pop, await turn(w, pop));
    await words(w, pop, await turn(w, pop)); // a quiet one too
    time.tick(TRANSCRIPT_WAIT_MS + 1);
    await w.object("kitchen").ch.alarm();
    await w.object("kitchen").settle();
  } finally {
    time.restore();
  }
  assert.ok(push.sent.length >= 5);
  assert.ok(push.sent.some((p) => p.payload.quiet));
  for (const p of push.sent) {
    assert.deepEqual(Object.keys(p.payload).filter((f) => !["ref", "event", "turn", "quiet"].includes(f)), [], JSON.stringify(p.payload));
    const text = JSON.stringify(p.payload);
    for (const never of ["Pat", "Dinner", "kitchen", "Kitchen R1", "spurt", "who", "name", "text"]) assert.ok(!text.includes(never), `${never} in ${text}`);
  }
});

// ---- Without credentials ----

test("a notify kind with no adapter yet is kept, never sent to, and logged without its token", async () => {
  const { w, push, kitchen: k, radio } = await kitchen();
  await ok(radio, fcm([k.ref]));
  delete w.env.PUSH_TEST;
  const logged = [];
  const [log, error] = [console.log, console.error];
  console.log = console.error = (...a) => logged.push(a.join(" "));
  try {
    const pop = await joinByName(w);
    await turn(w, pop);
    assert.deepEqual(pop.ws.sent.find((m) => m.t === "granted"), { t: "granted", limit: 60000 });
  } finally {
    [console.log, console.error] = [log, error];
  }
  assert.deepEqual(push.sent, []);
  assert.deepEqual(w.register(FIRST).pushTokens().map((t) => t.kind), ["fcm"], "kept");
  const lines = logged.filter((l) => l.includes("push"));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^push: skipped 1, fcm not configured: turn [0-9a-f]{16}$/, "with the event and Turn id it would have carried (#533)");
  assert.ok(!lines[0].includes(FCM), "never the token");
});
