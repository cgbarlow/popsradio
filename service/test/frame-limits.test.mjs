// RFC 0010 (#585; protocol, "What the Service Does with a Frame", "Control Messages" and
// "Turn-Taking"): the Channel drops a Talker's Frames past a budget of 100 at `granted`
// refilling at 100 a second, and a Frame whose `seq` runs more than 50 ahead of the Frames
// forwarded in the Turn; it closes a connection that sends a text message over 4,096 bytes
// with 1009 `too big`; and for 500 ms after a Turn ends the last Talker's `floor` waits, so
// another Member who asks meanwhile gets the Floor.
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { channel } from "./fake-channel.mjs";
import { frame, readHeader } from "./radio.mjs";

// After fake-channel.mjs, which lets Node load the Channel.
const { FRAME_BUDGET, FRAMES_A_SECOND, SEQ_AHEAD, TEXT_MOST, RETAKE_HOLD_MS, SILENCE_MS } = await import("../src/channel.ts");

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 }));
afterEach(() => mock.timers.reset());

/** A Frame as the Channel gets it: the bytes in an ArrayBuffer of their own. */
const f = (sender, spurt, seq) => frame(sender, spurt, seq, 40).slice().buffer;
const framesOf = (ws) => ws.sent.filter((m) => m instanceof ArrayBuffer).map((b) => readHeader(b).seq);
const said = (ws) => ws.sent.filter((m) => !(m instanceof ArrayBuffer));
const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
/** Lets what a timer started (a grant's storage writes) finish. */
const settled = () => new Promise((r) => setImmediate(r));
async function tick(ms) {
  mock.timers.tick(ms);
  await settled();
}

/** A Channel with Pop granted the Floor, and Sam listening. */
async function granted() {
  const c = await channel(new Map());
  const pop = await c.join("Pop");
  const sam = await c.join("Sam");
  await c.ch.webSocketMessage(pop, '{"t":"floor"}');
  return { ...c, pop, sam };
}

test("the limits are RFC 0010's", () => {
  assert.equal(FRAME_BUDGET, 100);
  assert.equal(FRAMES_A_SECOND, 100);
  assert.equal(SEQ_AHEAD, 50);
  assert.equal(TEXT_MOST, 4096);
  assert.equal(RETAKE_HOLD_MS, 500);
});

// Frame rate.

test("50 Pre-roll Frames at once, then 50 a second for 60 s, are all forwarded", async () => {
  const { ch, pop, sam } = await granted();
  for (const seq of range(0, 50)) await ch.webSocketMessage(pop, f(1, 3, seq));
  for (const seq of range(50, 3050)) {
    mock.timers.tick(20);
    await ch.webSocketMessage(pop, f(1, 3, seq));
  }
  assert.deepEqual(framesOf(sam), range(0, 3050));
});

test("2,000 Frames in 1.5 s forward about 250: 100, plus 100 a second", async () => {
  const { ch, pop, sam } = await granted();
  // 4 Frames every 3 ms: 2,000 in 1,500 ms. seq numbers on from the Frames forwarded, so only the rate drops.
  let seq = 0;
  for (let i = 0; i < 2000; i++) {
    if (i > 0 && i % 4 === 0) mock.timers.tick(3);
    const before = framesOf(sam).length;
    await ch.webSocketMessage(pop, f(1, 3, seq));
    if (framesOf(sam).length > before) seq++;
  }
  const n = framesOf(sam).length;
  assert.ok(n >= 245 && n <= 251, `forwarded ${n}`);
});

test("the budget is full again at each granted", async () => {
  const { ch, pop, sam } = await granted();
  for (const seq of range(0, 150)) await ch.webSocketMessage(pop, f(1, 3, seq));
  assert.deepEqual(framesOf(sam), range(0, 100), "the first 100, then the budget is empty");
  await ch.webSocketMessage(pop, '{"t":"end"}');
  await tick(RETAKE_HOLD_MS); // past the hold-off; the budget has not had time to refill much
  await ch.webSocketMessage(pop, '{"t":"floor"}');
  sam.sent.length = 0;
  for (const seq of range(0, 100)) await ch.webSocketMessage(pop, f(1, 4, seq));
  assert.deepEqual(framesOf(sam), range(0, 100), "a fresh 100 for the new Turn");
});

test("a Frame the rate drops is not kept for a late Radio", async () => {
  const { ch, join, pop, sam } = await granted();
  for (const seq of range(0, 100)) await ch.webSocketMessage(pop, f(1, 3, seq));
  // The budget is empty, and refills one Frame each 10 ms: Frames every 5 ms lose every other one.
  for (let i = 0; i < 20; i++) {
    mock.timers.tick(5);
    await ch.webSocketMessage(pop, f(1, 3, framesOf(sam).length));
  }
  assert.equal(framesOf(sam).length, 110, "half forwarded");
  const late = await join("Late", "&radio=r&replay=1");
  assert.deepEqual(framesOf(late), framesOf(sam), "the late Radio gets the Frames forwarded, no others");
});

test("a dropped Frame does not hold the Turn open: silence ends it 1.5 s after the last one forwarded", async () => {
  const { ch, pop, sam } = await granted();
  await ch.webSocketMessage(pop, f(1, 3, 0));
  // seq 500 runs ahead: dropped, every 20 ms, for longer than the silence rule.
  for (let t = 0; t < SILENCE_MS; t += 20) {
    mock.timers.tick(20);
    await ch.webSocketMessage(pop, f(1, 3, 500));
  }
  await settled();
  assert.deepEqual(said(sam).at(-1), { t: "end", who: 1, reason: "silence" });
  assert.deepEqual(framesOf(sam), [0]);
});

// seq runs ahead.

test("Frames numbered 0, 1, 2 … are forwarded", async () => {
  const { ch, pop, sam } = await granted();
  for (const seq of range(0, 60)) {
    mock.timers.tick(20);
    await ch.webSocketMessage(pop, f(1, 3, seq));
  }
  assert.deepEqual(framesOf(sam), range(0, 60));
});

test("a first Frame may carry seq 0 to 50: 50 is forwarded, 51 is dropped", async () => {
  const a = await granted();
  await a.ch.webSocketMessage(a.pop, f(1, 3, 51));
  assert.deepEqual(framesOf(a.sam), []);
  const b = await granted();
  await b.ch.webSocketMessage(b.pop, f(1, 3, 50));
  assert.deepEqual(framesOf(b.sam), [50]);
});

test("a jump from 0 to 32,767 is dropped, and so is every Frame numbered on from it, until silence ends the Turn", async () => {
  const { ch, pop, sam } = await granted();
  await ch.webSocketMessage(pop, f(1, 3, 0));
  for (let seq = 32767; seq < 32767 + 100; seq++) {
    mock.timers.tick(20);
    await ch.webSocketMessage(pop, f(1, 3, seq));
  }
  await settled();
  assert.deepEqual(framesOf(sam), [0]);
  assert.deepEqual(said(sam).at(-1), { t: "end", who: 1, reason: "silence" });
});

test("Pre-roll at seq 0 to 49 is forwarded", async () => {
  const { ch, pop, sam } = await granted();
  for (const seq of range(0, 50)) await ch.webSocketMessage(pop, f(1, 3, seq));
  assert.deepEqual(framesOf(sam), range(0, 50));
});

test("after n Frames forwarded, the next may carry up to n + 50", async () => {
  const { ch, pop, sam } = await granted();
  for (const seq of range(0, 10)) await ch.webSocketMessage(pop, f(1, 3, seq));
  await ch.webSocketMessage(pop, f(1, 3, 61));
  await ch.webSocketMessage(pop, f(1, 3, 60));
  assert.deepEqual(framesOf(sam), [...range(0, 10), 60]);
});

test("a flood the Frame rate drops does not let later Frames jump further", async () => {
  const { ch, pop, sam } = await granted();
  // 400 Frames at once, numbered 0 to 399: 100 forwarded, 300 dropped for the rate.
  for (const seq of range(0, 400)) await ch.webSocketMessage(pop, f(1, 3, seq));
  assert.deepEqual(framesOf(sam), range(0, 100));
  await tick(1000); // the budget is full again
  await ch.webSocketMessage(pop, f(1, 3, 151)); // 100 forwarded: up to 150
  await ch.webSocketMessage(pop, f(1, 3, 150));
  assert.deepEqual(framesOf(sam), [...range(0, 100), 150]);
});

test("a seq that goes back or repeats is forwarded", async () => {
  const { ch, pop, sam } = await granted();
  for (const seq of [0, 1, 2, 1, 1, 0]) await ch.webSocketMessage(pop, f(1, 3, seq));
  assert.deepEqual(framesOf(sam), [0, 1, 2, 1, 1, 0]);
});

// Text messages.

test("a 4,096-byte text message is read", async () => {
  const { ch, pop, sam } = await granted();
  const pad = "x".repeat(TEXT_MOST - '{"t":"end","p":""}'.length);
  await ch.webSocketMessage(pop, `{"t":"end","p":"${pad}"}`);
  assert.equal(pop.closedWith, undefined);
  assert.deepEqual(said(sam).at(-1), { t: "end", who: 1, reason: "end" });
});

test("4,097 bytes closes with 1009 too big, unread, and ends the sender's Turn with left", async () => {
  const { ch, pop, sam } = await granted();
  const pad = "x".repeat(TEXT_MOST + 1 - '{"t":"end","p":""}'.length);
  await ch.webSocketMessage(pop, `{"t":"end","p":"${pad}"}`);
  assert.deepEqual(pop.closedWith, [1009, "too big"]);
  assert.deepEqual(said(sam).at(-2), { t: "end", who: 1, reason: "left" }, "not `end`: the message wasn't acted on");
  assert.deepEqual(said(sam).at(-1), { t: "member", id: 1, name: "Pop", present: false });
  assert.equal(sam.closedWith, undefined, "no one else is closed");
});

test("the size is counted in UTF-8 bytes, not characters", async () => {
  const { ch, pop } = await granted();
  // "é" is 2 bytes: 2,049 of them is 4,098 bytes in 2,049 characters.
  await ch.webSocketMessage(pop, `{"t":"ping","p":"${"é".repeat(2049)}"}`);
  assert.deepEqual(pop.closedWith, [1009, "too big"]);
});

test("a 4 KB message from a Member who doesn't hold the Floor closes only that Member", async () => {
  const { ch, pop, sam } = await granted();
  await ch.webSocketMessage(sam, `{"t":"ping","p":"${"x".repeat(5000)}"}`);
  assert.deepEqual(sam.closedWith, [1009, "too big"]);
  assert.equal(pop.closedWith, undefined);
  await ch.webSocketMessage(pop, f(1, 3, 0));
  assert.ok(!said(pop).some((m) => m.t === "end"), "Pop's Turn goes on");
});

// The re-take hold-off.

test("a re-take with no one else asking waits, and is granted at 500 ms", async () => {
  const { ch, pop, sam } = await granted();
  await ch.webSocketMessage(pop, f(1, 3, 0));
  await ch.webSocketMessage(pop, '{"t":"end"}');
  pop.sent.length = sam.sent.length = 0;
  await tick(120);
  await ch.webSocketMessage(pop, '{"t":"floor"}');
  assert.deepEqual(said(pop), [], "it waits");
  await tick(RETAKE_HOLD_MS - 120 - 1);
  assert.deepEqual(said(pop), [], "still waiting at 499 ms");
  await tick(1);
  assert.deepEqual(said(pop), [{ t: "granted", limit: 60000 }]);
  assert.deepEqual(said(sam), [{ t: "talking", who: 1, limit: 60000 }]);
  await ch.webSocketMessage(pop, f(1, 4, 0));
  assert.deepEqual(framesOf(sam), [0], "the Turn is Pop's");
});

test("another Member's floor inside the 500 ms is granted, and the re-taker denied (Pat and Sam)", async () => {
  const { ch, pop: pat, sam } = await granted();
  await ch.webSocketMessage(pat, '{"t":"end"}');
  pat.sent.length = sam.sent.length = 0;
  await tick(120);
  await ch.webSocketMessage(pat, '{"t":"floor"}');
  await tick(280);
  await ch.webSocketMessage(sam, '{"t":"floor"}');
  assert.deepEqual(said(sam), [{ t: "granted", limit: 60000 }]);
  assert.deepEqual(said(pat), [{ t: "talking", who: 2, limit: 60000 }, { t: "denied", who: 2 }], "talking, then denied");
  await tick(RETAKE_HOLD_MS);
  assert.equal(said(pat).length, 2, "no granted at 500 ms");
  await ch.webSocketMessage(sam, f(2, 1, 0));
  assert.deepEqual(framesOf(pat), [0], "the Turn is Sam's");
});

test("a re-take after 500 ms is granted at once", async () => {
  const { ch, pop } = await granted();
  await ch.webSocketMessage(pop, '{"t":"end"}');
  await tick(RETAKE_HOLD_MS);
  pop.sent.length = 0;
  await ch.webSocketMessage(pop, '{"t":"floor"}');
  assert.deepEqual(said(pop), [{ t: "granted", limit: 60000 }]);
});

test("another Member asking in the hold-off, with no one waiting, is granted at once", async () => {
  const { ch, pop, sam } = await granted();
  await ch.webSocketMessage(pop, '{"t":"end"}');
  sam.sent.length = 0;
  await tick(10);
  await ch.webSocketMessage(sam, '{"t":"floor"}');
  assert.deepEqual(said(sam), [{ t: "granted", limit: 60000 }]);
});

test("the hold-off follows any end reason: silence, limit and left as well as end", async () => {
  const { ch, pop, sam } = await granted();
  await tick(SILENCE_MS);
  assert.deepEqual(said(sam).at(-1), { t: "end", who: 1, reason: "silence" });
  pop.sent.length = 0;
  await ch.webSocketMessage(pop, '{"t":"floor"}');
  assert.deepEqual(said(pop), [], "it waits after silence too");
  await tick(RETAKE_HOLD_MS);
  assert.deepEqual(said(pop), [{ t: "granted", limit: 60000 }]);
});

test("a second connection of the same Radio key waits too (a join by reference)", async () => {
  const c = await channel(new Map());
  const pop = await c.join("Pop", "&radio=pop-radio");
  const sam = await c.join("Sam", "&radio=sam-radio");
  await c.ch.webSocketMessage(pop, '{"t":"floor"}');
  await c.ch.webSocketClose(pop, 1006, ""); // ends the Turn: left
  assert.deepEqual(said(sam).at(-2), { t: "end", who: 1, reason: "left" });
  const again = await c.join("Pop", "&radio=pop-radio");
  await tick(50);
  await c.ch.webSocketMessage(again, '{"t":"floor"}');
  assert.ok(!said(again).some((m) => m.t === "granted"), "it waits");
  await tick(RETAKE_HOLD_MS);
  assert.deepEqual(said(again).at(-1), { t: "granted", limit: 60000 });
});

test("a join by name has no key: a new connection that gets the last Talker's id does not wait", async () => {
  const c = await channel(new Map());
  const pop = await c.join("Pop");
  await c.join("Sam");
  await c.ch.webSocketMessage(pop, '{"t":"floor"}');
  await c.ch.webSocketClose(pop, 1006, "");
  const other = await c.join("Someone"); // takes id 1, the lowest free
  assert.equal(other.attachment.id, 1);
  await c.ch.webSocketMessage(other, '{"t":"floor"}');
  assert.deepEqual(said(other).at(-1), { t: "granted", limit: 60000 });
});

test("a re-taker that leaves while it waits is let go: nobody is granted at 500 ms", async () => {
  const { ch, pop, sam } = await granted();
  await ch.webSocketMessage(pop, '{"t":"end"}');
  await ch.webSocketMessage(pop, '{"t":"floor"}');
  await ch.webSocketClose(pop, 1006, "");
  sam.sent.length = 0;
  await tick(RETAKE_HOLD_MS);
  assert.ok(!said(sam).some((m) => m.t === "talking"));
  await ch.webSocketMessage(sam, '{"t":"floor"}');
  assert.deepEqual(said(sam).at(-1), { t: "granted", limit: 60000 });
});

test("a re-taker that asks again while it waits is answered once", async () => {
  const { ch, pop } = await granted();
  await ch.webSocketMessage(pop, '{"t":"end"}');
  pop.sent.length = 0;
  await ch.webSocketMessage(pop, '{"t":"floor"}');
  await ch.webSocketMessage(pop, '{"t":"floor"}');
  await tick(RETAKE_HOLD_MS);
  assert.deepEqual(said(pop), [{ t: "granted", limit: 60000 }]);
});
