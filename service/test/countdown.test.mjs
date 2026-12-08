// The Turn's countdown (RFC 0013, #686; protocol "The Countdown"): `granted` and `talking`
// carry `limit`, the milliseconds until the Turn ends with `limit` (60000 pressed, 30000 open),
// from the constants the alarm uses; `joined` carries the time left during a Turn, and no
// `limit` when the Floor is free; a Turn granted after a `yield` carries its own full limit.
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { channel } from "./fake-channel.mjs";
import { frame } from "./radio.mjs";

const { LIMIT_MS, OPEN_LIMIT_MS } = await import("../src/channel.ts");

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 }));
afterEach(() => mock.timers.reset());

const said = (ws) => ws.sent.filter((m) => !(m instanceof ArrayBuffer));
const settled = () => new Promise((r) => setImmediate(r));
async function tick(ms) {
  mock.timers.tick(ms);
  await settled();
}
/** `ws`'s Member (sender id `who`) talks on for `ms`, a Frame each second, so silence never ends the Turn. */
async function talkFor(ch, ws, who, ms) {
  for (let seq = 0; seq * 1000 < ms; seq++) {
    await ch.webSocketMessage(ws, frame(who, 7, seq, 40).slice().buffer);
    await tick(Math.min(1000, ms - seq * 1000));
  }
}
const FLOOR = '{"t":"floor"}';
const open = (on) => JSON.stringify({ t: "open", on });
const joinedOf = (ws) => ws.sent.find((m) => m.t === "joined");

async function two() {
  const c = await channel(new Map());
  c.ch.ctx.storage.setAlarm = async () => {};
  const pop = await c.join("Pop");
  const sam = await c.join("Sam");
  const clear = () => (pop.sent.length = sam.sent.length = 0);
  clear();
  return { ...c, pop, sam, clear };
}

test("a pressed Turn: granted and talking carry limit 60000", async () => {
  const { ch, pop, sam } = await two();
  await ch.webSocketMessage(pop, FLOOR);
  assert.deepEqual(said(pop), [{ t: "granted", limit: LIMIT_MS }]);
  assert.deepEqual(said(sam), [{ t: "talking", who: 1, limit: LIMIT_MS }]);
  assert.equal(LIMIT_MS, 60_000);
});

test("an open Turn: granted and talking carry limit 30000", async () => {
  const { ch, pop, sam, clear } = await two();
  await ch.webSocketMessage(pop, open(true));
  clear();
  await ch.webSocketMessage(pop, FLOOR);
  assert.deepEqual(said(pop), [{ t: "granted", limit: OPEN_LIMIT_MS }]);
  assert.deepEqual(said(sam), [{ t: "talking", who: 1, limit: OPEN_LIMIT_MS }]);
  assert.equal(OPEN_LIMIT_MS, 30_000);
});

test("a joiner mid-Turn gets the time left in joined", async () => {
  const { ch, pop, join } = await two();
  await ch.webSocketMessage(pop, FLOOR);
  await talkFor(ch, pop, 1, 38_600);
  const kit = await join("Kit");
  const joined = joinedOf(kit);
  assert.equal(joined.talking, 1);
  assert.equal(joined.limit, LIMIT_MS - 38_600);
});

test("a joiner mid open Turn gets the time left of the open limit", async () => {
  const { ch, pop, join } = await two();
  await ch.webSocketMessage(pop, open(true));
  await ch.webSocketMessage(pop, FLOOR);
  await talkFor(ch, pop, 1, 10_000);
  assert.equal(joinedOf(await join("Kit")).limit, OPEN_LIMIT_MS - 10_000);
});

test("a joiner while the Floor is free gets no limit in joined", async () => {
  const { join } = await two();
  const joined = joinedOf(await join("Kit"));
  assert.equal(joined.talking, null);
  assert.ok(!("limit" in joined));
});

test("a Turn granted after a yield carries its own full limit", async () => {
  const { ch, pop, sam, clear } = await two();
  await ch.webSocketMessage(pop, open(true));
  await ch.webSocketMessage(pop, FLOOR);
  await talkFor(ch, pop, 1, 20_000);
  clear();
  await ch.webSocketMessage(sam, FLOOR);
  assert.deepEqual(said(sam).at(-1), { t: "granted", limit: LIMIT_MS });
  assert.deepEqual(said(pop).at(-1), { t: "talking", who: 2, limit: LIMIT_MS });
});

test("the Talker's floor again is granted with the time left", async () => {
  const { ch, pop, clear } = await two();
  await ch.webSocketMessage(pop, FLOOR);
  await talkFor(ch, pop, 1, 5_000);
  clear();
  await ch.webSocketMessage(pop, FLOOR);
  assert.deepEqual(said(pop), [{ t: "granted", limit: LIMIT_MS - 5_000 }]);
});
