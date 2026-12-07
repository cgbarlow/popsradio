// /transcribe takes only the caller's own Turn (docs/protocol.md "Sending a Turn for
// Transcription"): `who` must be the caller's own connection on the Channel (by reference,
// the same Radio; by name, a Member that joined by name), and `spurt` one of that Member's
// Turns that has ended and has no Transcript yet. Anything else is answered with the words
// only: nothing is sent or kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { channel } from "./fake-channel.mjs";
import { world, WS } from "./paired-world.mjs";

const said = (ws) => ws.sent.filter((m) => m.t === "transcript");

test("words for the Member's own ended Turn are sent and kept, once", async () => {
  const c = await channel(new Map());
  const pop = await c.join("Pop");
  await c.talk(pop, 3);
  assert.equal(await c.ch.transcript(1, 3, "first", null), "sent");
  assert.equal(await c.ch.transcript(1, 3, "again", null), "absent", "a Turn has one Transcript");
  assert.deepEqual(said(pop).map((t) => t.text), ["first"]);
  assert.deepEqual((await c.ch.transcripts(Number.MAX_SAFE_INTEGER)).map((t) => t.text), ["first"]);
});

test("words for a Turn the Member never ended are neither sent nor kept", async () => {
  const c = await channel(new Map());
  const pop = await c.join("Pop");
  assert.equal(await c.ch.transcript(1, 9, "never said", null), "absent", "no Turn at all");
  await c.talk(pop, 3);
  assert.equal(await c.ch.transcript(1, 4, "another spurt", null), "absent");
  await c.ch.webSocketMessage(pop, '{"t":"floor"}');
  assert.equal(await c.ch.transcript(1, 5, "still talking", null), "absent", "a Turn still going");
  assert.deepEqual(said(pop), []);
  assert.deepEqual(await c.ch.transcripts(Number.MAX_SAFE_INTEGER), []);
});

test("words for another Member's Turn are neither sent nor kept", async () => {
  const c = await channel(new Map());
  const pop = await c.join("Pop");
  const nan = await c.join("Nan", `&radio=${"b".repeat(32)}`);
  await c.talk(nan, 2);
  assert.equal(await c.ch.transcript(2, 2, "from a name", null), "absent", "a join by name for a Radio's Turn");
  assert.equal(await c.ch.transcript(2, 2, "from another Radio", "a".repeat(32)), "absent");
  await c.talk(pop, 6);
  assert.equal(await c.ch.transcript(1, 6, "from a Radio", "b".repeat(32)), "absent", "a Radio for a join by name's Turn");
  assert.deepEqual(said(pop), []);
  assert.equal(await c.ch.transcript(2, 2, "its own", "b".repeat(32)), "sent");
  assert.equal(await c.ch.transcript(1, 6, "its own", null), "sent");
});

test("two Turns that end before the first one's words come each get their own", async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const c = await channel(new Map());
  const pop = await c.join("Pop");
  await c.talk(pop, 1);
  const first = now;
  now += 2000;
  await c.talk(pop, 2);
  const second = now;
  assert.equal(await c.ch.transcript(1, 1, "one", null), "sent");
  assert.equal(await c.ch.transcript(1, 2, "two", null), "sent");
  assert.deepEqual(said(pop).map((m) => [m.text, m.at]), [["one", first], ["two", second]]);
});

function wav() {
  const b = Buffer.alloc(44 + 32000);
  b.write("RIFF", 0);
  b.write("WAVE", 8);
  return b;
}

test("through the Worker: a Radio's words for another Radio's Turn are only answered; for its own, sent", async () => {
  const w = await world();
  const k = await w.make("kitchen");
  const mine = await w.pair("Kitchen R1", [k.ref]);
  const theirs = await w.pair("Hall R1", [k.ref]);
  for (const r of [mine, theirs]) assert.equal((await r.call(`/ref/${k.ref}/ws`, { headers: WS })).status, 101);
  const object = w.object("kitchen");
  const [onMine, onTheirs] = object.sockets;
  await object.talk(onTheirs, 5);
  const post = (radio, who, spurt) => radio.call(`/transcribe?ref=${k.ref}&who=${who}&spurt=${spurt}`, { method: "POST", rawBody: wav(), headers: { "Content-Type": "audio/wav" } });

  const other = await post(mine, onTheirs.attachment.id, 5);
  assert.equal(other.status, 200);
  assert.deepEqual(await other.json(), { text: "Dinner's at six" }, "the words come back");
  assert.deepEqual(said(onMine), [], "nothing is sent");
  assert.deepEqual(await object.ch.transcripts(Number.MAX_SAFE_INTEGER), [], "nothing is kept");

  const own = await post(theirs, onTheirs.attachment.id, 5);
  assert.equal(own.status, 200);
  assert.deepEqual(said(onMine).map((m) => [m.name, m.spurt]), [["Hall R1", 5]]);
});
