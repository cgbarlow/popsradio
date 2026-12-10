// The open Floor rule (RFC 0012, #646; protocol "Open Turns" and "Open Mode"): a Turn is an
// open Turn when its `floor` came from an open Member, fixed at the `floor`. A `floor` from a
// Member that is not open ends an open Turn with `end` reason `yield` and is granted; an open
// Turn lasts at most 30 s; after its own open Turn an open Member's `floor` waits 2 s; and
// `open` `on:false` from the Talker of an open Turn ends it with `end`, then sends the `open`.
// The open state itself is #645's, in open.test.mjs.
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { channel } from "./fake-channel.mjs";
import { frame, readHeader } from "./radio.mjs";

const { LIMIT_MS, OPEN_LIMIT_MS, RETAKE_HOLD_MS, OPEN_RETAKE_HOLD_MS, SILENCE_MS } = await import("../src/channel.ts");

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 }));
afterEach(() => mock.timers.reset());

const f = (sender, spurt, seq) => frame(sender, spurt, seq, 40).slice().buffer;
const framesOf = (ws) => ws.sent.filter((m) => m instanceof ArrayBuffer).map((b) => readHeader(b).seq);
const said = (ws) => ws.sent.filter((m) => !(m instanceof ArrayBuffer));
const settled = () => new Promise((r) => setImmediate(r));
async function tick(ms) {
  mock.timers.tick(ms);
  await settled();
}
const FLOOR = '{"t":"floor"}';
const END = '{"t":"end"}';
const open = (on) => JSON.stringify({ t: "open", on });

/** Pop (open), Sam and Kit (not open) on a Channel; the alarms it sets are kept in `alarms`. */
async function three(stored = new Map()) {
  const c = await channel(stored);
  const alarms = [];
  c.ch.ctx.storage.setAlarm = async (at) => void alarms.push(at);
  const pop = await c.join("Pop");
  const sam = await c.join("Sam");
  const kit = await c.join("Kit");
  await c.ch.webSocketMessage(pop, open(true));
  const clear = () => (pop.sent.length = sam.sent.length = kit.sent.length = 0);
  clear();
  return { ...c, stored, alarms, pop, sam, kit, clear };
}

test("the open Turn's limit and hold are RFC 0012's; the others are unchanged", () => {
  assert.equal(OPEN_LIMIT_MS, 30_000);
  assert.equal(OPEN_RETAKE_HOLD_MS, 2_000);
  assert.equal(LIMIT_MS, 60_000);
  assert.equal(RETAKE_HOLD_MS, 500);
});

// Pre-emption.

test("a floor from a Member not open, during an open Turn: end yield to everyone, then granted and talking", async () => {
  const { ch, pop, sam, kit, clear } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(pop, f(1, 5, 0));
  clear();
  await ch.webSocketMessage(sam, FLOOR);
  const yielded = { t: "end", who: 1, reason: "yield" };
  assert.deepEqual(said(sam), [yielded, { t: "granted", limit: 60000 }]);
  assert.deepEqual(said(pop), [yielded, { t: "talking", who: 2, limit: 60000 }]);
  assert.deepEqual(said(kit), [yielded, { t: "talking", who: 2, limit: 60000 }]);
});

test("the yielded Turn's late Frames are dropped; the pressed Turn's are forwarded", async () => {
  const { ch, pop, sam, kit } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(pop, f(1, 5, 0));
  await ch.webSocketMessage(sam, FLOOR);
  await ch.webSocketMessage(pop, f(1, 5, 1));
  await ch.webSocketMessage(pop, f(1, 5, 2));
  assert.deepEqual(framesOf(kit), [0], "only the one before the yield");
  await ch.webSocketMessage(sam, f(2, 9, 0));
  assert.deepEqual(framesOf(kit), [0, 0]);
  assert.deepEqual(framesOf(pop), [0], "Pop hears Sam");
});

test("the yielded Member's floor is denied during the pressed Turn, and waits 2 s after it ends", async () => {
  const { ch, pop, sam, kit, clear } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(sam, FLOOR);
  await ch.webSocketMessage(sam, f(2, 9, 0));
  clear();
  await ch.webSocketMessage(pop, FLOOR);
  assert.deepEqual(said(pop), [{ t: "denied", who: 2 }]);
  await tick(500);
  await ch.webSocketMessage(sam, END);
  clear();
  await tick(100);
  await ch.webSocketMessage(pop, FLOOR);
  assert.deepEqual(said(pop), [], "it waits");
  await tick(OPEN_RETAKE_HOLD_MS - 100 - 1);
  assert.deepEqual(said(pop), [], "still waiting at 1,999 ms after the pressed Turn's end");
  await tick(1);
  assert.deepEqual(said(pop), [{ t: "granted", limit: 30000 }]);
  assert.deepEqual(said(kit), [{ t: "talking", who: 1, limit: 30000 }]);
});

test("after the pressed Turn, the presser waits its own 500 ms and beats the yielded Member", async () => {
  const { ch, pop, sam, clear } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(sam, FLOOR);
  await ch.webSocketMessage(sam, END);
  clear();
  await tick(100);
  await ch.webSocketMessage(pop, FLOOR);
  await tick(100);
  await ch.webSocketMessage(sam, FLOOR);
  assert.deepEqual(said(sam), [], "the presser waits too");
  await tick(RETAKE_HOLD_MS - 200);
  assert.deepEqual(said(sam), [{ t: "granted", limit: 60000 }]);
  assert.deepEqual(said(pop), [{ t: "talking", who: 2, limit: 60000 }, { t: "denied", who: 2 }]);
  await tick(OPEN_RETAKE_HOLD_MS);
  assert.ok(!said(pop).some((m) => m.t === "granted"), "no granted at 2 s");
});

test("a third Member's floor while the yielded Member waits is granted, and the yielded one denied", async () => {
  const { ch, pop, sam, kit, clear } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(sam, FLOOR);
  await ch.webSocketMessage(sam, END);
  clear();
  await ch.webSocketMessage(pop, FLOOR);
  await tick(1000);
  await ch.webSocketMessage(kit, FLOOR);
  assert.deepEqual(said(kit), [{ t: "granted", limit: 60000 }]);
  assert.deepEqual(said(pop), [{ t: "talking", who: 3, limit: 60000 }, { t: "denied", who: 3 }]);
});

test("a floor from an open Member is denied during an open Turn and during a pressed Turn", async () => {
  const { ch, pop, sam, kit, clear } = await three();
  await ch.webSocketMessage(sam, open(true));
  await ch.webSocketMessage(pop, FLOOR);
  clear();
  await ch.webSocketMessage(sam, FLOOR);
  assert.deepEqual(said(sam), [{ t: "denied", who: 1 }], "open during open");
  assert.deepEqual(said(pop), [], "Pop's Turn goes on");
  await ch.webSocketMessage(pop, END);
  await tick(OPEN_RETAKE_HOLD_MS);
  await ch.webSocketMessage(kit, FLOOR); // Kit is not open: a pressed Turn
  clear();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(sam, FLOOR);
  assert.deepEqual(said(pop), [{ t: "denied", who: 3 }], "open during pressed");
  assert.deepEqual(said(sam), [{ t: "denied", who: 3 }]);
  assert.deepEqual(said(kit), []);
});

test("a floor from a Member not open, during a pressed Turn, is denied as today", async () => {
  const { ch, sam, kit, clear } = await three();
  await ch.webSocketMessage(sam, FLOOR);
  clear();
  await ch.webSocketMessage(kit, FLOOR);
  assert.deepEqual(said(kit), [{ t: "denied", who: 2 }]);
  assert.deepEqual(said(sam), []);
});

test("the open Turn's Talker asking again is granted again, not yielded", async () => {
  const { ch, pop, sam, clear } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  clear();
  await ch.webSocketMessage(pop, FLOOR);
  assert.deepEqual(said(pop), [{ t: "granted", limit: 30000 }]);
  assert.deepEqual(said(sam), []);
});

// Openness is fixed at the floor.

test("a Member that goes open during its pressed Turn does not make it open: another's floor is denied", async () => {
  const { ch, sam, kit, clear } = await three();
  await ch.webSocketMessage(sam, FLOOR);
  await ch.webSocketMessage(sam, open(true));
  clear();
  await ch.webSocketMessage(kit, FLOOR);
  assert.deepEqual(said(kit), [{ t: "denied", who: 2 }]);
  await ch.webSocketMessage(sam, open(false));
  assert.ok(!said(sam).some((m) => m.t === "end"), "on:false ends only an open Turn");
  assert.deepEqual(said(sam), [{ t: "open", who: 2, on: false }]);
});

test("an open Turn stays open across hibernation", async () => {
  const stored = new Map();
  const { ch, pop, sockets } = await three(stored);
  await ch.webSocketMessage(pop, FLOOR);
  const woken = await channel(stored, {}, sockets);
  const sam = sockets[1];
  sam.sent.length = 0;
  await woken.ch.webSocketMessage(sam, FLOOR);
  assert.deepEqual(said(sam), [{ t: "end", who: 1, reason: "yield" }, { t: "granted", limit: 60000 }]);
});

// The 30-second limit.

test("an open Turn ends at 30 s with limit, by the alarm, which is set for it", async () => {
  const { ch, pop, sam, alarms } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  const grantedAt = Date.now();
  assert.equal(Math.min(...alarms.slice(-1)), grantedAt + OPEN_LIMIT_MS, "the alarm is for the 30 s limit");
  for (let i = 0; i < 29; i++) {
    await ch.webSocketMessage(pop, f(1, 5, i));
    await tick(1000);
  }
  await ch.webSocketMessage(pop, f(1, 5, 29));
  await ch.alarm();
  assert.ok(!said(sam).some((m) => m.t === "end"), "not yet at 29 s");
  await tick(1000);
  await ch.alarm();
  assert.deepEqual(said(sam).at(-1), { t: "end", who: 1, reason: "limit" });
});

test("a pressed Turn still ends at 60 s, not 30", async () => {
  const { ch, sam, kit, alarms } = await three();
  await ch.webSocketMessage(sam, FLOOR);
  assert.equal(alarms.at(-1), Date.now() + LIMIT_MS);
  for (let i = 0; i < 59; i++) {
    await ch.webSocketMessage(sam, f(2, 5, i));
    await tick(1000);
    await ch.alarm();
  }
  assert.ok(!said(kit).some((m) => m.t === "end"), "still talking at 59 s");
  await ch.webSocketMessage(sam, f(2, 5, 59));
  await tick(1000);
  await ch.alarm();
  assert.deepEqual(said(kit).at(-1), { t: "end", who: 2, reason: "limit" });
});

// The 2-second hold.

test("after its own open Turn, an open Member's floor waits 2 s, then is granted", async () => {
  const { ch, pop, sam, clear } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(pop, END);
  clear();
  await tick(100);
  await ch.webSocketMessage(pop, FLOOR);
  await tick(RETAKE_HOLD_MS);
  assert.deepEqual(said(pop), [], "still waiting past 500 ms");
  await tick(OPEN_RETAKE_HOLD_MS - 100 - RETAKE_HOLD_MS - 1);
  assert.deepEqual(said(pop), [], "still waiting at 1,999 ms");
  await tick(1);
  assert.deepEqual(said(pop), [{ t: "granted", limit: 30000 }]);
  assert.deepEqual(said(sam), [{ t: "talking", who: 1, limit: 30000 }]);
});

test("another Member's floor in the 2 s is granted, and the waiting open Member denied", async () => {
  const { ch, pop, sam, clear } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(pop, END);
  clear();
  await ch.webSocketMessage(pop, FLOOR);
  await tick(1500);
  await ch.webSocketMessage(sam, FLOOR);
  assert.deepEqual(said(sam), [{ t: "granted", limit: 60000 }]);
  assert.deepEqual(said(pop), [{ t: "talking", who: 2, limit: 60000 }, { t: "denied", who: 2 }]);
});

test("the 2 s follows any end reason: silence and limit as well as end", async () => {
  const { ch, pop, clear } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  await tick(SILENCE_MS);
  assert.deepEqual(said(pop).at(-1), { t: "end", who: 1, reason: "silence" });
  clear();
  await ch.webSocketMessage(pop, FLOOR);
  await tick(RETAKE_HOLD_MS);
  assert.deepEqual(said(pop), [], "still waiting past 500 ms");
  await tick(OPEN_RETAKE_HOLD_MS - RETAKE_HOLD_MS);
  assert.deepEqual(said(pop), [{ t: "granted", limit: 30000 }]);
});

test("an open Member's floor 2 s after its own open Turn is granted at once", async () => {
  const { ch, pop, clear } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(pop, END);
  await tick(OPEN_RETAKE_HOLD_MS);
  clear();
  await ch.webSocketMessage(pop, FLOOR);
  assert.deepEqual(said(pop), [{ t: "granted", limit: 30000 }]);
});

test("a Member not open, after its own pressed Turn, still waits only 500 ms", async () => {
  const { ch, sam, clear } = await three();
  await ch.webSocketMessage(sam, FLOOR);
  await ch.webSocketMessage(sam, END);
  clear();
  await ch.webSocketMessage(sam, FLOOR);
  await tick(RETAKE_HOLD_MS);
  assert.deepEqual(said(sam), [{ t: "granted", limit: 60000 }]);
});

// open on:false.

test("open on:false from the open Turn's Talker ends it with end, then sends the open", async () => {
  const { ch, pop, sam, clear } = await three();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(pop, f(1, 5, 0));
  clear();
  await ch.webSocketMessage(pop, open(false));
  const both = [{ t: "end", who: 1, reason: "end" }, { t: "open", who: 1, on: false }];
  assert.deepEqual(said(pop), both);
  assert.deepEqual(said(sam), both);
  await ch.webSocketMessage(pop, f(1, 5, 1));
  assert.deepEqual(framesOf(sam), [], "its later Frames are dropped");
});

test("open on:false from another Member leaves the open Turn alone", async () => {
  const { ch, pop, sam, clear } = await three();
  await ch.webSocketMessage(sam, open(true));
  await ch.webSocketMessage(pop, FLOOR);
  clear();
  await ch.webSocketMessage(sam, open(false));
  assert.deepEqual(said(pop), [{ t: "open", who: 2, on: false }]);
});

// As any Turn.

test("an open Turn is kept for replay, as any Turn", async () => {
  const c = await channel(new Map());
  const pop = await c.join("Pop", "&radio=pop-radio");
  await c.ch.webSocketMessage(pop, open(true));
  await c.ch.webSocketMessage(pop, FLOOR);
  for (let i = 0; i < 3; i++) await c.ch.webSocketMessage(pop, f(1, 7, i));
  const late = await c.join("Sam", "&radio=sam-radio&replay=1");
  assert.deepEqual(late.sent[2], { t: "replay", who: 1, name: "Pop", spurt: 7, frames: 3 });
});
