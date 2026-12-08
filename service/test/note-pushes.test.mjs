// A Note's pushes and `elsewhere` (#603, RFC 0011, protocol "Notes", "When the Service
// Pushes" and "elsewhere"): at once, a `transcript` push with the Note's id as `turn` and
// `"note":true` to every notify token set to `turns` or `words` that holds the Channel, never
// a `wake` token and never a `turn` push; and one `elsewhere` with `note`, and `text` unless
// the Channel is Private. Every rule of a Turn's pushes holds. The real Worker, registers and
// Channel objects (paired-world.mjs), with the test adapter (PUSH_TEST) for every kind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world, clock, FIRST, TOKEN, WS } from "./paired-world.mjs";

const { QUIET_MS, PUSH_LIMIT } = await import("../src/push-rules.ts");

const STEWARD = "stew@example.com";
const P256DH = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
const SUB = { endpoint: "https://fcm.googleapis.com/fcm/send/eW1Q", keys: { p256dh: P256DH, auth: "tBHItJI5svbpez7KI4CCXg" } };

function recorder() {
  const sent = [];
  return { sent, send: async (push) => (sent.push(push), { status: 201 }) };
}

/** A world with the test adapter, a kitchen and a hall, and Kitchen R1 paired on both. */
async function home() {
  const w = await world();
  w.env.PUSH_TEST = recorder();
  w.env.STEWARDS = STEWARD;
  const kitchen = await w.make("kitchen");
  const hall = await w.make("hall");
  const radio = await w.pair("Kitchen R1", [kitchen.ref, hall.ref]);
  return { w, push: w.env.PUSH_TEST, kitchen, hall, radio };
}

const ok = async (radio, body) => {
  const r = await radio.call("/radio/push", { method: "POST", rawBody: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
  assert.equal(r.status, 200, JSON.stringify(body));
};
const ptt = (ref) => ({ kind: "apns-ptt", token: "a1".repeat(32), env: "production", ref });
const fcm = (refs, notify) => ({ kind: "fcm", token: "dQw4w9WgXcQ:APA91bH-x7_fake", refs, ...(notify && { notify }) });
const alert = (refs, notify) => ({ kind: "apns-alert", token: "b2".repeat(32), env: "sandbox", refs, ...(notify && { notify }) });
const webpush = (refs, notify) => ({ kind: "webpush", token: SUB, refs, ...(notify && { notify }) });

async function joinByName(w, name, who) {
  assert.equal((await w.call(`/channel/${name}/ws?name=${encodeURIComponent(who)}`, { token: TOKEN, headers: WS })).status, 101);
  const ws = w.object(name).sockets.at(-1);
  return { ws, id: ws.sent[0].you };
}

async function joinByRef(w, radio, ref, name) {
  assert.equal((await radio.call(`/ref/${ref}/ws`, { headers: WS })).status, 101);
  const ws = w.object(name).sockets.at(-1);
  return { ws, id: ws.sent[0].you };
}

/** `who` sends the Note `text` on the Channel `name`, and the pushes it makes are done. */
async function note(w, who, text, name = "kitchen") {
  await w.object(name).ch.webSocketMessage(who.ws, JSON.stringify({ t: "note", text }));
  await w.object(name).settle();
}

const told = (socket) => socket.ws.sent.filter((m) => m.t === "elsewhere");

test("a Note pushes transcript with note at once to turns and words tokens; not off, not wake, not the sender's Radio, not one on the Channel", async () => {
  const { w, push, kitchen: k, hall, radio } = await home();
  const radios = {};
  for (const name of ["Wake", "Alert", "Fcm", "Web", "Off", "Hall", "On"]) radios[name] = await w.pair(`${name} R1`, [k.ref, hall.ref]);
  await ok(radios.Wake, ptt(k.ref));
  await ok(radios.Alert, alert([k.ref])); // turns, when absent
  await ok(radios.Fcm, fcm([hall.ref, k.ref], "words"));
  await ok(radios.Web, webpush([k.ref], "turns"));
  await ok(radios.Off, fcm([k.ref], "off"));
  await ok(radios.Hall, alert([hall.ref], "words"));
  await ok(radios.On, alert([k.ref], "words"));
  await ok(radio, alert([k.ref], "words"));
  await joinByRef(w, radios.On, k.ref, "kitchen");
  const sender = await joinByRef(w, radio, k.ref, "kitchen");
  await note(w, sender, "On my way");
  const byRadio = Object.fromEntries(Object.entries(radios).map(([n, r]) => [r.ref, n]));
  assert.deepEqual(push.sent.map((p) => [byRadio[p.radio], p.kind, p.payload.event]).sort(), [
    ["Alert", "apns-alert", "transcript"],
    ["Fcm", "fcm", "transcript"],
    ["Web", "webpush", "transcript"],
  ]);
  const ids = new Set(push.sent.map((p) => p.payload.turn));
  assert.equal(ids.size, 1, "one Note, one id");
  const [id] = ids;
  assert.equal((await w.object("kitchen").ch.turn(id)).note, true, "the Note's own id");
  for (const p of push.sent) assert.deepEqual(p.payload, { ref: k.ref, event: "transcript", turn: id, note: true });
});

test("a Radio woken for the Channel and set to turns still gets a Note's push: there is no wake for a Note", async () => {
  const { w, push, kitchen: k, radio } = await home();
  await ok(radio, ptt(k.ref));
  await ok(radio, fcm([k.ref], "turns"));
  await note(w, await joinByName(w, "kitchen", "Pop"), "Tea's up");
  assert.deepEqual(push.sent.map((p) => [p.kind, p.payload.event, p.payload.note]), [["fcm", "transcript", true]]);
});

test("a second Note within 60 s is a quiet update; a minute on it alerts; the payload never carries words or a name", async () => {
  const { w, push, kitchen: k, radio } = await home();
  await ok(radio, alert([k.ref], "words"));
  const pat = await joinByName(w, "kitchen", "Pat");
  const time = clock();
  try {
    await note(w, pat, "On my way");
    time.tick(QUIET_MS - 1000);
    await note(w, pat, "Nearly there");
    time.tick(1001);
    await note(w, pat, "Here");
  } finally {
    time.restore();
  }
  assert.deepEqual(push.sent.map((p) => p.payload.quiet === true), [false, true, false]);
  assert.equal(new Set(push.sent.map((p) => p.payload.turn)).size, 3, "each Note its own id");
  for (const p of push.sent) {
    assert.deepEqual(Object.keys(p.payload).filter((f) => !["ref", "event", "turn", "quiet", "note"].includes(f)), []);
    for (const never of ["Pat", "On my way", "Nearly", "Here", "name", "text"]) assert.ok(!JSON.stringify(p.payload).includes(never), never);
  }
});

test("Notes count against the 20 a minute to one Radio; past it, dropped", async () => {
  const { w, push, kitchen: k, radio } = await home();
  await ok(radio, fcm([k.ref], "words"));
  const pop = await joinByName(w, "kitchen", "Pop");
  const sam = await joinByName(w, "kitchen", "Sam");
  for (let i = 0; i < PUSH_LIMIT; i++) await note(w, pop, `Note ${i}`);
  await note(w, sam, "One more");
  assert.equal(push.sent.length, PUSH_LIMIT);
});

test("no Note push or elsewhere while the Account is closed", async () => {
  const { w, push, kitchen: k, hall, radio } = await home();
  const den = await w.pair("Den R1", [k.ref, hall.ref]);
  await ok(den, fcm([hall.ref], "words"));
  const on = await joinByRef(w, radio, k.ref, "kitchen");
  const sam = await joinByName(w, "hall", "Sam");
  assert.equal((await w.call(`/portal/api/beta/accounts/${encodeURIComponent(FIRST)}/suspend`, { method: "POST", as: STEWARD })).status, 200);
  await note(w, sam, "Anyone?", "hall").catch(() => {}); // Sam may be closed off by now
  assert.deepEqual(push.sent, []);
  assert.deepEqual(told(on), []);
});

test("a Note on the hall tells a Radio on the kitchen with the hall on its list: one elsewhere, transcript, with note and text", async () => {
  const { w, hall, radio, kitchen: k } = await home();
  const on = await joinByRef(w, radio, k.ref, "kitchen");
  const bob = await joinByName(w, "hall", "Bob");
  await note(w, bob, "  On   my way ", "hall");
  const sent = bob.ws.sent.findLast((m) => m.t === "note");
  const [m] = told(on);
  assert.deepEqual(told(on), [{ t: "elsewhere", ref: hall.ref, event: "transcript", turn: m.turn, name: "Bob", at: sent.at, text: "On my way", note: true }]);
  assert.deepEqual(Object.keys(m), ["t", "ref", "event", "turn", "name", "at", "text", "note"], "in the spec's order");
  assert.equal((await w.object("hall").ch.turn(m.turn)).note, true);
});

test("on a Private Channel a Note's elsewhere carries no text", async () => {
  const { w, radio, kitchen: k } = await home();
  const on = await joinByRef(w, radio, k.ref, "kitchen");
  const bob = await joinByName(w, "hall", "Bob");
  await w.object("hall").ch.webSocketMessage(bob.ws, JSON.stringify({ t: "private", on: true }));
  await note(w, bob, "Psst", "hall");
  const [m] = told(on);
  assert.equal(m.event, "transcript");
  assert.equal(m.note, true);
  assert.equal(m.name, "Bob");
  assert.equal(typeof m.at, "number");
  assert.equal("text" in m, false);
  assert.ok(!JSON.stringify(m).includes("Psst"));
});

test("a Note's elsewhere within 60 s of an alerting one is quiet", async () => {
  const { w, radio, kitchen: k } = await home();
  const on = await joinByRef(w, radio, k.ref, "kitchen");
  const bob = await joinByName(w, "hall", "Bob");
  await note(w, bob, "One", "hall");
  await note(w, bob, "Two", "hall");
  assert.deepEqual(told(on).map((m) => m.quiet === true), [false, true]);
});

test("never elsewhere to the sender's Radio", async () => {
  const { w, hall, radio, kitchen: k } = await home();
  const onKitchen = await joinByRef(w, radio, k.ref, "kitchen");
  const onHall = await joinByRef(w, radio, hall.ref, "hall");
  await note(w, onHall, "Me", "hall");
  assert.deepEqual(told(onKitchen), []);
});
