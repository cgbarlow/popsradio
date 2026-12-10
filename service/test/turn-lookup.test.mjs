// Looking up a Turn (#533, protocol "Looking Up a Turn"): GET /transcripts?ref=<ref>&turn=<id>,
// signed, answers who spoke and what they said for the Turn a push named. The real Worker,
// registers and Channel objects (paired-world.mjs), with the test adapter (PUSH_TEST)
// recording each push, so every Turn here is looked up by the id its push carried.
//
// What the Channel keeps to answer it: a stored Transcript keeps its Turn's id, for as long
// as the Transcript is kept; besides that, in memory only, the id, the Talker's name and the
// end time of the last 20 Turns, each for 10 minutes after its `end`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world, TOKEN, WS } from "./paired-world.mjs";
import { frame } from "./radio.mjs";
import { channel, pastHoldOff } from "./fake-channel.mjs";

const { TURNS_REMEMBERED, TURN_REMEMBERED_MS } = await import("../src/channel.ts");

const PTT = "a1".repeat(32);
const WORDS = "Dinner's at six";
const MAX = Number.MAX_SAFE_INTEGER;

/** A world with a kitchen, Kitchen R1 paired on it and off it with a wake token, and Pop on it by name. */
async function kitchen() {
  const w = await world();
  const sent = [];
  w.env.PUSH_TEST = { send: async (p) => (sent.push(p), { status: 200 }) };
  const k = await w.make("kitchen");
  const radio = await w.pair("Kitchen R1", [k.ref]);
  const reg = await radio.call("/radio/push", { method: "POST", rawBody: JSON.stringify({ kind: "apns-ptt", token: PTT, env: "production", ref: k.ref }), headers: { "Content-Type": "application/json" } });
  assert.equal(reg.status, 200);
  assert.equal((await w.call("/channel/kitchen/ws?name=Pop", { token: TOKEN, headers: WS })).status, 101, "Pop joins");
  const ch = w.object("kitchen");
  const pop = ch.sockets.at(-1);
  const lookup = async (id, more = "") => {
    const r = await radio.call(`/transcripts?ref=${k.ref}&turn=${id}${more}`);
    return { status: r.status, body: await r.json() };
  };
  return { w, k, radio, ch, pop, sent, lookup };
}

let spurts = 0;
/** Pop takes a Turn: the Floor and one Frame, and `end` unless told not to. The id its `turn` push carried, and its spurt. */
async function turn({ ch, pop, sent }, { end = true } = {}) {
  const spurt = ++spurts;
  ch.pastHoldOff(); // a person pressing again a moment later
  await ch.ch.webSocketMessage(pop, JSON.stringify({ t: "floor" }));
  await ch.ch.webSocketMessage(pop, frame(1, spurt, 0, 40).slice().buffer);
  await ch.settle();
  const pushed = sent.filter((p) => p.payload.event === "turn").at(-1);
  assert.ok(pushed, "the Turn's push went");
  if (end) await ch.ch.webSocketMessage(pop, JSON.stringify({ t: "end" }));
  await ch.settle();
  return { id: pushed.payload.turn, spurt };
}

const endOf = (pop) => pop.sent.filter((m) => m.t === "end").length;

test("an ended Turn with a Transcript: its name, ended, the Transcript's at and its words", async () => {
  const world = await kitchen();
  const { id, spurt } = await turn(world);
  assert.equal(await world.ch.ch.transcript(1, spurt, WORDS, null), "sent");
  const at = world.pop.sent.find((m) => m.t === "transcript").at;
  assert.deepEqual(await world.lookup(id), { status: 200, body: { turn: { name: "Pop", state: "ended", at, text: WORDS } } });
});

test("a Turn in progress is talking, with no at or words", async () => {
  const world = await kitchen();
  const { id } = await turn(world, { end: false });
  assert.deepEqual(await world.lookup(id), { status: 200, body: { turn: { name: "Pop", state: "talking" } } });
});

test("a Turn in progress is still talking once the Channel wakes from hibernation, from the Floor it kept", async () => {
  const stored = new Map();
  const first = await channel(stored);
  const pop = await first.join("Pop");
  await first.ch.webSocketMessage(pop, JSON.stringify({ t: "floor" }));
  const id = stored.get("floor").turn;
  // A fresh instance over the same storage and sockets: memory is gone, the Floor is not.
  const woken = await channel(stored, {}, [pop]);
  assert.deepEqual(await woken.ch.turn(id), { name: "Pop", state: "talking" });
});

test("an ended Turn not yet transcribed: its name and end time, no words", async (t) => {
  const world = await kitchen();
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const { id } = await turn(world);
  const ended = now;
  now += 5_000;
  assert.deepEqual(await world.ch.ch.turn(id), { name: "Pop", state: "ended", at: ended });
});

test("a Private Turn: a name and a time, never words, even when /transcribe is tried", async () => {
  const world = await kitchen();
  await world.ch.ch.webSocketMessage(world.pop, JSON.stringify({ t: "private", on: true }));
  const { id, spurt } = await turn(world);
  assert.equal(await world.ch.ch.transcript(1, spurt, WORDS, null), "private");
  const { status, body } = await world.lookup(id);
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body.turn).sort(), ["at", "name", "state"]);
  assert.equal(body.turn.state, "ended");
});

test("a Turn with no Transcript is forgotten 10 minutes after its end; one with a Transcript is not", async (t) => {
  const world = await kitchen();
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const plain = await turn(world);
  const said = await turn(world);
  assert.equal(await world.ch.ch.transcript(1, said.spurt, WORDS, null), "sent");
  now += TURN_REMEMBERED_MS - 1;
  assert.equal((await world.ch.ch.turn(plain.id))?.state, "ended", "kept just under 10 minutes");
  now += 1;
  assert.equal(await world.ch.ch.turn(plain.id), null, "forgotten at 10 minutes");
  assert.equal((await world.ch.ch.turn(said.id))?.text, WORDS, "a kept Transcript is found as long as it is kept");
  assert.equal(TURN_REMEMBERED_MS, 10 * 60_000);
});

test("the 21st Turn pushes the first out of memory", async () => {
  // A Channel on its own, as 21 wake pushes in a minute would pass a Radio's limit.
  const stored = new Map();
  const { ch, join } = await channel(stored);
  const pop = await join("Pop");
  assert.equal(TURNS_REMEMBERED, 20);
  const ids = [];
  for (let i = 0; i < 21; i++) {
    pastHoldOff(ch);
    await ch.webSocketMessage(pop, JSON.stringify({ t: "floor" }));
    ids.push(stored.get("floor").turn);
    await ch.webSocketMessage(pop, JSON.stringify({ t: "end" }));
  }
  assert.equal(new Set(ids).size, 21, "every Turn has its own id");
  assert.equal(await ch.turn(ids[0]), null);
  assert.equal((await ch.turn(ids[1]))?.state, "ended");
  assert.deepEqual(await ch.turn(ids[20]), { name: "Pop", state: "ended", at: (await ch.turn(ids[20])).at });
});

test("an unknown id is {turn: null}, and so is every Turn after a restart, unless its Transcript is kept", async () => {
  const world = await kitchen();
  assert.deepEqual(await world.lookup("0123456789abcdef"), { status: 200, body: { turn: null } });
  const stored = new Map();
  const first = await channel(stored);
  const pop = await first.join("Pop");
  await first.ch.webSocketMessage(pop, JSON.stringify({ t: "floor" }));
  const id = stored.get("floor").turn;
  await first.ch.webSocketMessage(pop, frame(1, 4, 0, 40).slice().buffer);
  await first.ch.webSocketMessage(pop, JSON.stringify({ t: "end" }));
  first.pastHoldOff();
  await first.ch.webSocketMessage(pop, JSON.stringify({ t: "floor" }));
  const second = stored.get("floor").turn;
  await first.ch.webSocketMessage(pop, JSON.stringify({ t: "end" }));
  await first.ch.transcript(1, 4, WORDS, null);
  const restarted = await channel(stored);
  assert.equal(await restarted.ch.turn(second), null, "the memory is gone");
  assert.equal((await restarted.ch.turn(id))?.text, WORDS, "the stored Transcript kept its Turn's id");
});

test("the Turn's id is never on the wire: transcript and transcripts are as before", async () => {
  const world = await kitchen();
  const { spurt } = await turn(world);
  await world.ch.ch.transcript(1, spurt, WORDS, null);
  const live = world.pop.sent.find((m) => m.t === "transcript");
  assert.deepEqual(Object.keys(live).sort(), ["at", "name", "spurt", "t", "text", "who"]);
  const list = await world.radio.call(`/transcripts?ref=${world.k.ref}&before=${MAX}`);
  assert.deepEqual(Object.keys((await list.json()).list[0]).sort(), ["at", "name", "spurt", "text", "who"]);
});

test("a move to another region carries each Transcript's Turn id", async () => {
  const world = await kitchen();
  const { id, spurt } = await turn(world);
  await world.ch.ch.transcript(1, spurt, WORDS, null);
  const there = await channel(new Map());
  await there.ch.takeOver(await world.ch.ch.keptForMove(), "weur");
  assert.equal((await there.ch.turn(id))?.text, WORDS);
});

test("turn with channel, or with before, or without ref, or not 16 lowercase hex characters, is 400", async () => {
  const world = await kitchen();
  const { id } = await turn(world);
  const BAD = { error: "Bad channel, ref, before or turn" };
  assert.deepEqual(await world.lookup(id, `&before=${MAX}`), { status: 400, body: BAD }, "with before");
  for (const query of [`channel=kitchen&turn=${id}`, `ref=${world.k.ref}&channel=kitchen&turn=${id}`, `turn=${id}`]) {
    const r = await world.radio.call(`/transcripts?${query}`);
    assert.deepEqual({ status: r.status, body: await r.json() }, { status: 400, body: BAD }, query);
  }
  for (const bad of ["", "0123456789abcde", "0123456789abcdef0", "0123456789ABCDEF", "0123456789abcdeg"]) {
    assert.deepEqual(await world.lookup(bad), { status: 400, body: BAD }, `turn=${bad}`);
  }
  const byName = await world.w.call(`/transcripts?channel=kitchen&turn=${id}`, { token: TOKEN });
  assert.equal(byName.status, 400, "by name with the token is 400 too");
});

test("unsigned is refused, as by reference always is: the token alone, no credential, or a wrong token", async () => {
  const world = await kitchen();
  const { id } = await turn(world);
  for (const token of [TOKEN, undefined, "not-the-token"]) {
    const r = await world.w.call(`/transcripts?ref=${world.k.ref}&turn=${id}`, { token });
    assert.ok([400, 401].includes(r.status), `${token}: ${r.status}`);
    assert.equal("turn" in (await r.json()), false);
  }
});

test("a Turn of another Channel of the Account is {turn: null} on this one", async () => {
  const world = await kitchen();
  const { id } = await turn(world);
  const hall = await world.w.make("hall");
  const other = await world.w.pair("Hall R1", [hall.ref]);
  const r = await other.call(`/transcripts?ref=${hall.ref}&turn=${id}`);
  assert.deepEqual({ status: r.status, body: await r.json() }, { status: 200, body: { turn: null } });
  assert.equal(endOf(world.pop), 1);
});
