// A Radio reaches only the Channels on its own list (docs/protocol.md "Connecting",
// "Transcripts", "Looking Up a Turn"). By reference, a Channel of its Account that isn't on
// its list answers as one in no Account does: 404 No such Channel, and nothing reaches it.
// By name, while the shared token lasts, the token is the gate: a request signed with a
// Radio's key is 401, as a wrong token is. Through the real Worker, with real Channel objects.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world, FIRST, TOKEN, WS } from "./paired-world.mjs";

function wav() {
  const b = Buffer.alloc(44 + 32000);
  b.write("RIFF", 0);
  b.write("WAVE", 8);
  return b;
}
const AUDIO = { "Content-Type": "audio/wav" };
const MAX = Number.MAX_SAFE_INTEGER;
const answer = async (r) => `${r.status} ${await r.text()}`;

/** Kitchen R1, on the kitchen only; the hall is the Account's too, and Pop is on it by name. */
async function setUp() {
  const w = await world();
  const kitchen = await w.make("kitchen");
  const hall = await w.make("hall");
  const radio = await w.pair("Kitchen R1", [kitchen.ref]);
  const pop = await w.object("hall").join("Pop");
  await w.object("hall").talk(pop, 4);
  await w.object("hall").ch.transcript(1, 4, "on the hall", null);
  return { w, kitchen, hall, radio, pop };
}

test("by reference, a Channel of the Radio's Account that isn't on its list answers 404 No such Channel, as an unknown one does", async () => {
  const { w, hall, radio, pop } = await setUp();
  const unknown = "f".repeat(32);
  const hallObject = w.object("hall");
  const before = { sockets: hallObject.sockets.length, heard: pop.sent.length };
  for (const ref of [hall.ref, unknown]) {
    assert.equal(await answer(await radio.call(`/ref/${ref}/ws`, { headers: WS })), "404 No such Channel\n", "join");
    assert.equal(await answer(await radio.call(`/ref/${ref}/ws?replay=1`, { headers: WS })), "404 No such Channel\n", "join with replay");
    assert.equal(await answer(await radio.call(`/transcripts?ref=${ref}&before=${MAX}`)), '404 {"error":"No such Channel"}', "older Transcripts");
    assert.equal(await answer(await radio.call(`/transcripts?ref=${ref}&turn=0123456789abcdef`)), '404 {"error":"No such Channel"}', "a Turn");
    const said = await radio.call(`/transcribe?ref=${ref}&who=1&spurt=4`, { method: "POST", rawBody: wav(), headers: AUDIO });
    assert.equal(await answer(said), '404 {"error":"No such Channel"}', "/transcribe");
  }
  assert.equal(hallObject.sockets.length, before.sockets, "no connection reached the hall");
  assert.equal(pop.sent.length, before.heard, "the hall heard nothing");
});

test("the Channels on its list it still reaches by reference", async () => {
  const { w, kitchen, radio } = await setUp();
  assert.equal((await radio.call(`/ref/${kitchen.ref}/ws`, { headers: WS })).status, 101);
  assert.equal((await radio.call(`/ref/${kitchen.ref}/ws?replay=1`, { headers: WS })).status, 101);
  assert.equal((await radio.call(`/transcripts?ref=${kitchen.ref}&before=${MAX}`)).status, 200);
  assert.equal((await radio.call(`/transcripts?ref=${kitchen.ref}&turn=0123456789abcdef`)).status, 200);
  assert.equal(w.object("kitchen").sockets.length, 2);
});

test("given a Channel, the Radio reaches it; taken off it, it doesn't", async () => {
  const { w, hall, radio } = await setUp();
  const portal = (method) => w.call(`/portal/api/channels/${hall.ref}/members/${radio.ref}`, { method, as: "chris@example.com" });
  assert.equal((await portal("PUT")).status, 200);
  assert.equal((await radio.call(`/ref/${hall.ref}/ws`, { headers: WS })).status, 101);
  assert.equal((await radio.call(`/transcripts?ref=${hall.ref}&before=${MAX}`)).status, 200);
  assert.equal((await portal("DELETE")).status, 200);
  assert.equal(await answer(await radio.call(`/ref/${hall.ref}/ws`, { headers: WS })), "404 No such Channel\n");
  assert.equal((await radio.call(`/transcripts?ref=${hall.ref}&before=${MAX}`)).status, 404);
});

test("by name, a request signed with a Radio's key is 401, whatever the Channel", async () => {
  const { w, radio } = await setUp();
  const sockets = { kitchen: w.object("kitchen").sockets.length, hall: w.object("hall").sockets.length };
  for (const channel of ["kitchen", "hall"]) {
    assert.equal((await radio.call(`/channel/${channel}/ws?name=Pop`, { headers: WS })).status, 401, `join ${channel}`);
    assert.equal((await radio.call(`/transcripts?channel=${channel}&before=${MAX}`)).status, 401, `/transcripts ${channel}`);
    const said = await radio.call(`/transcribe?channel=${channel}&who=1&spurt=4`, { method: "POST", rawBody: wav(), headers: AUDIO });
    assert.equal(said.status, 401, `/transcribe ${channel}`);
  }
  assert.deepEqual({ kitchen: w.object("kitchen").sockets.length, hall: w.object("hall").sockets.length }, sockets);
});

test("by name, the token is still the gate", async () => {
  const { w } = await setUp();
  assert.equal((await w.call("/channel/hall/ws?name=Nan", { token: TOKEN, headers: WS })).status, 101);
  const list = await w.call(`/transcripts?channel=hall&before=${MAX}`, { token: TOKEN });
  assert.deepEqual((await list.json()).list.map((t) => t.text), ["on the hall"]);
  assert.equal((await w.call("/channel/hall/ws?name=Nan", { headers: WS })).status, 401, "no token");
});

test("a Radio's words without a Channel are still only answered", async () => {
  const { radio } = await setUp();
  const r = await radio.call("/transcribe", { method: "POST", rawBody: wav(), headers: AUDIO });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { text: "Dinner's at six" });
});

test("a Channel of another Account's still answers as one in no Account", async () => {
  const { w, radio } = await setUp();
  const other = await w.make("garden", "id(bea)");
  assert.equal(await answer(await radio.call(`/ref/${other.ref}/ws`, { headers: WS })), "404 No such Channel\n");
  assert.ok(w.register(FIRST).list().length >= 2);
});
