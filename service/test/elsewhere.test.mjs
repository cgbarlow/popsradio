// `elsewhere` (#505, RFC 0009, protocol "elsewhere"): a Turn on one Channel told, on its own
// connection, to a Radio on another Channel that has the first on its list. The real Worker,
// registers and Channel objects (paired-world.mjs), with the test adapter (PUSH_TEST) for
// the pushes it shares its limits with.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world, clock, FIRST, TOKEN, WS } from "./paired-world.mjs";
import { frame } from "./radio.mjs";

const { TRANSCRIPT_WAIT_MS, QUIET_MS, PUSH_LIMIT } = await import("../src/push-rules.ts");

const STEWARD = "stew@example.com";
const WORDS = "Dinner's ready";

function recorder() {
  const sent = [];
  return { sent, send: async (push) => (sent.push(push), { status: 201 }) };
}

/** A world with a kitchen and a hall, and Kitchen R1 paired on both and on the kitchen by reference. */
async function home() {
  const w = await world();
  w.env.PUSH_TEST = recorder();
  w.env.STEWARDS = STEWARD;
  const kitchen = await w.make("kitchen");
  const hall = await w.make("hall");
  const radio = await w.pair("Kitchen R1", [kitchen.ref, hall.ref]);
  const on = await joinByRef(w, radio, kitchen.ref, "kitchen");
  return { w, push: w.env.PUSH_TEST, kitchen, hall, radio, on };
}

/** `who` joins the Channel `name` by name, as the test token: its socket and member id. */
async function joinByName(w, name, who) {
  assert.equal((await w.call(`/channel/${name}/ws?name=${encodeURIComponent(who)}`, { token: TOKEN, headers: WS })).status, 101);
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
/** A Turn by `talker` on the Channel `name`: the Floor, one Frame, and `end`. Its spurt. */
async function turn(w, talker, name) {
  const ch = w.object(name);
  const spurt = ++spurts;
  ch.pastHoldOff(); // a person pressing again a moment later
  await ch.ch.webSocketMessage(talker.ws, JSON.stringify({ t: "floor" }));
  await ch.ch.webSocketMessage(talker.ws, frame(talker.id, spurt, 0, 40).slice().buffer);
  await ch.ch.webSocketMessage(talker.ws, JSON.stringify({ t: "end" }));
  await ch.settle();
  return spurt;
}

/** The Turn's words, from /transcribe's side. */
async function words(w, talker, spurt, name) {
  assert.equal(await w.object(name).ch.transcript(talker.id, spurt, WORDS, talker.ws.attachment.radio ?? null), "sent");
  await w.object(name).settle();
}

const told = (socket) => socket.ws.sent.filter((m) => m.t === "elsewhere");

test("a Turn on the hall sends turn, then transcript with the words, to a Radio on the kitchen with the hall on its list", async () => {
  const { w, hall, on } = await home();
  const sam = await joinByName(w, "hall", "Sam");
  const spurt = await turn(w, sam, "hall");
  const [started] = told(on);
  assert.match(started.turn, /^[0-9a-f]{16}$/);
  assert.deepEqual(started, { t: "elsewhere", ref: hall.ref, event: "turn", turn: started.turn, name: "Sam" });
  assert.equal(told(on).length, 1, "nothing more until the words");
  await words(w, sam, spurt, "hall");
  const transcript = sam.ws.sent.findLast((m) => m.t === "transcript");
  assert.deepEqual(told(on), [started, { t: "elsewhere", ref: hall.ref, event: "transcript", turn: started.turn, name: "Sam", at: transcript.at, text: WORDS, quiet: true }]);
  assert.deepEqual(Object.keys(told(on)[1]), ["t", "ref", "event", "turn", "name", "at", "text", "quiet"], "in the spec's order");
});

test("30 s after end with no Transcript, transcript goes with the Turn's end as at and no text; a late Transcript sends nothing more", async () => {
  const { w, on } = await home();
  const sam = await joinByName(w, "hall", "Sam");
  const time = clock();
  try {
    const spurt = await turn(w, sam, "hall");
    const ended = sam.ws.sent.findLast((m) => m.t === "end");
    assert.ok(ended);
    const endAt = Date.now();
    time.tick(TRANSCRIPT_WAIT_MS + 1);
    await w.object("hall").ch.alarm();
    await w.object("hall").settle();
    const [, late] = told(on);
    assert.equal(late.event, "transcript");
    assert.equal(late.text, undefined);
    assert.ok(Math.abs(late.at - endAt) < 1000, "at is when the Turn ended");
    await words(w, sam, spurt, "hall");
    assert.equal(told(on).length, 2);
  } finally {
    time.restore();
  }
});

test("never on a by-name connection, to a Radio with a notify token, to the Talker's Radio, for the Channel the connection is on, or off the Radio's list", async () => {
  const { w, kitchen, hall, radio, on } = await home();
  const pop = await joinByName(w, "kitchen", "Pop"); // by name
  const notified = await w.pair("Notified R1", [kitchen.ref, hall.ref]);
  const notifiedOn = await joinByRef(w, notified, kitchen.ref, "kitchen");
  const reg = await notified.call("/radio/push", { method: "POST", rawBody: JSON.stringify({ kind: "fcm", token: "t", refs: [kitchen.ref], notify: "off" }), headers: { "Content-Type": "application/json" } });
  assert.equal(reg.status, 200);
  const kitchenOnly = await w.pair("Kitchen only", [kitchen.ref]);
  const kitchenOnlyOn = await joinByRef(w, kitchenOnly, kitchen.ref, "kitchen");
  const both = await w.pair("Both R1", [kitchen.ref, hall.ref]);
  const bothOnKitchen = await joinByRef(w, both, kitchen.ref, "kitchen");
  await joinByRef(w, both, hall.ref, "hall"); // on the hall now
  const talker = await w.pair("Talker R1", [kitchen.ref, hall.ref]);
  const talkerOnKitchen = await joinByRef(w, talker, kitchen.ref, "kitchen");
  const talkerOnHall = await joinByRef(w, talker, hall.ref, "hall");

  await turn(w, talkerOnHall, "hall");
  assert.equal(told(on).length, 1, "Kitchen R1 is told");
  for (const [who, socket] of Object.entries({ pop, notifiedOn, kitchenOnlyOn, bothOnKitchen, talkerOnKitchen, talkerOnHall })) assert.deepEqual(told(socket), [], who);

  // A Turn on the kitchen: the Channel Kitchen R1's connection is on, so not elsewhere.
  await turn(w, pop, "kitchen");
  assert.equal(told(on).length, 1);
  assert.ok(radio.ref);
});

test("on a Private Channel, transcript goes at end and never carries text", async () => {
  const { w, on } = await home();
  const sam = await joinByName(w, "hall", "Sam");
  await w.object("hall").ch.webSocketMessage(sam.ws, JSON.stringify({ t: "private", on: true }));
  await turn(w, sam, "hall");
  assert.deepEqual(told(on).map((m) => [m.event, "text" in m, typeof m.at]), [
    ["turn", false, "undefined"],
    ["transcript", false, "number"],
  ]);
});

test("quiet within 60 s of the last alerting one for the same Radio and Channel; another Channel has its own minute", async () => {
  const w = await world();
  w.env.PUSH_TEST = recorder();
  const [kitchen, hall, den] = [await w.make("kitchen"), await w.make("hall"), await w.make("den")];
  const radio = await w.pair("Kitchen R1", [kitchen.ref, hall.ref, den.ref]);
  const on = await joinByRef(w, radio, kitchen.ref, "kitchen");
  const sam = await joinByName(w, "hall", "Sam");
  const dot = await joinByName(w, "den", "Dot");
  const time = clock();
  try {
    await words(w, sam, await turn(w, sam, "hall"), "hall"); // turn alerts; its transcript is quiet
    time.tick(QUIET_MS - 1000);
    await turn(w, sam, "hall");
    await turn(w, dot, "den");
    time.tick(1001);
    await turn(w, sam, "hall");
  } finally {
    time.restore();
  }
  const name = { [hall.ref]: "hall", [den.ref]: "den" };
  assert.deepEqual(
    told(on).filter((m) => m.event === "turn" || "text" in m).map((m) => [name[m.ref], m.event, m.quiet === true]),
    [
      ["hall", "turn", false],
      ["hall", "transcript", true],
      ["hall", "turn", true],
      ["den", "turn", false],
      ["hall", "turn", false],
    ],
  );
  assert.ok(told(on).every((m) => m.quiet === undefined || m.quiet === true), "quiet is present only as true");
});

// #591: under `wrangler dev --local`, a `transcript` 34 s after its alerting `turn` wasn't
// quiet. The Account object had been evicted in between, and the quiet timer was only in
// its memory. The spec's "the service remembers" holds across eviction.
test("the quiet window survives the Account object being evicted: 34 s on is quiet, 62 s on alerts", async () => {
  const { w, hall, on } = await home();
  const sam = await joinByName(w, "hall", "Sam");
  const time = clock();
  try {
    await turn(w, sam, "hall"); // alerts, at 0 s
    w.evict(FIRST);
    time.tick(4000 + TRANSCRIPT_WAIT_MS); // no Transcript: it goes 30 s after end, 34 s on
    await w.object("hall").ch.alarm();
    await w.object("hall").settle();
    w.evict(FIRST);
    time.tick(28_000); // 62 s since the one alert: past the minute, so it alerts
    await turn(w, sam, "hall");
    w.evict(FIRST);
    time.tick(1000); // and that one starts a new minute
    await turn(w, sam, "hall");
  } finally {
    time.restore();
  }
  assert.ok(told(on).every((m) => m.ref === hall.ref));
  assert.deepEqual(
    told(on).map((m) => [m.event, m.quiet === true]),
    [
      ["turn", false],
      ["transcript", true],
      ["turn", false],
      ["turn", true],
    ],
  );
});

test("the 20 a minute is counted with the Radio's pushes, and dropped past it, not queued", async () => {
  const { w, push, hall, radio, on } = await home();
  // A wake token for the hall is no notify token, so the Radio is pushed and told.
  const reg = await radio.call("/radio/push", { method: "POST", rawBody: JSON.stringify({ kind: "apns-ptt", token: "a1".repeat(32), env: "production", ref: hall.ref }), headers: { "Content-Type": "application/json" } });
  assert.equal(reg.status, 200);
  const sam = await joinByName(w, "hall", "Sam");
  const time = clock();
  try {
    for (let i = 0; i < 8; i++) await words(w, sam, await turn(w, sam, "hall"), "hall"); // a wake push and two elsewhere each
    assert.equal(push.sent.length + told(on).length, PUSH_LIMIT);
    time.tick(60_001);
    await turn(w, sam, "hall");
    assert.equal(push.sent.length + told(on).length, PUSH_LIMIT + 2, "a minute on: a wake push and the turn");
  } finally {
    time.restore();
  }
});

test("a Radio with connections on two other Channels hears it on each, counted once", async () => {
  const w = await world();
  w.env.PUSH_TEST = recorder();
  const [kitchen, hall, den] = [await w.make("kitchen"), await w.make("hall"), await w.make("den")];
  const radio = await w.pair("Kitchen R1", [kitchen.ref, hall.ref, den.ref]);
  const onKitchen = await joinByRef(w, radio, kitchen.ref, "kitchen");
  const onDen = await joinByRef(w, radio, den.ref, "den");
  const sam = await joinByName(w, "hall", "Sam");
  for (let i = 0; i <= PUSH_LIMIT; i++) await turn(w, sam, "hall"); // turns only: each one's transcript waits its 30 s
  assert.equal(told(onKitchen).length, PUSH_LIMIT, "20, not 10: one count for both connections");
  assert.deepEqual(told(onKitchen), told(onDen), "the same messages on both");
});

test("nothing while the Account is closed", async () => {
  const { w, hall } = await home();
  const reg = w.register(FIRST);
  assert.equal(reg.elsewhereCandidates(hall.ref, [], null).length, 1);
  assert.equal((await w.call(`/portal/api/beta/accounts/${encodeURIComponent(FIRST)}/suspend`, { method: "POST", as: STEWARD })).status, 200);
  assert.deepEqual(reg.elsewhereCandidates(hall.ref, [], null), []);
});

test("a connection that ignores elsewhere hears its own Channel as before", async () => {
  const { w, on } = await home();
  const sam = await joinByName(w, "hall", "Sam");
  const pop = await joinByName(w, "kitchen", "Pop");
  await turn(w, sam, "hall");
  await turn(w, pop, "kitchen");
  const own = on.ws.sent.filter((m) => !(m instanceof ArrayBuffer) && m.t !== "elsewhere" && m.t !== "member");
  assert.deepEqual(own.map((m) => m.t), ["joined", "transcripts", "talking", "end"]);
  assert.equal(on.ws.sent.filter((m) => m instanceof ArrayBuffer).length, 1, "and the kitchen's Frame");
});
