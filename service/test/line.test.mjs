// The Line, on a Line up Channel (RFC 0013, #688; protocol "The Line"): a `floor` with
// `line:true` from a Member that is not open, while another holds the Floor, joins the back of
// the Line and `line` goes to everyone; a repeat changes nothing; the sixth is `denied`; a
// `floor` without `line:true`, or from an open Member, is `denied`; no `yield`. `end` or a
// close takes a Member out. When a Turn ends, for any reason, the first in the Line is granted
// at once, before any retake hold, then `line` with the rest. Changing to Break in answers each
// waiter `denied`, then `line` `[]`, then `turns`. `joined` carries `line`. On a Break in
// Channel `line:true` changes nothing: open-floor.test.mjs and the others pass unchanged.
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { channel } from "./fake-channel.mjs";
import { frame } from "./radio.mjs";

const { LIMIT_MS, SILENCE_MS, LINE_MOST, RETAKE_HOLD_MS } = await import("../src/channel.ts");

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 }));
afterEach(() => mock.timers.reset());

const f = (sender, spurt, seq) => frame(sender, spurt, seq, 40).slice().buffer;
const said = (ws) => ws.sent.filter((m) => !(m instanceof ArrayBuffer));
const settled = () => new Promise((r) => setImmediate(r));
async function tick(ms) {
  mock.timers.tick(ms);
  await settled();
}
const FLOOR = '{"t":"floor"}';
const LINE = '{"t":"floor","line":true}';
const END = '{"t":"end"}';
const open = (on) => JSON.stringify({ t: "open", on });
const line = (...order) => ({ t: "line", order });
const joinedOf = (ws) => ws.sent.find((m) => m.t === "joined");

/** `names` on a Channel, Line up unless `mode` says; the Members' sockets in `ws`, by name too. */
async function world(names = ["Pop", "Sam", "Kit"], mode = "line-up") {
  const c = await channel(new Map());
  c.ch.ctx.storage.setAlarm = async () => {};
  if (mode === "line-up") await c.ch.setTurns("line-up", 1);
  const ws = [];
  for (const n of names) ws.push(await c.join(n));
  const clear = () => ws.forEach((w) => (w.sent.length = 0));
  clear();
  const by = Object.fromEntries(names.map((n, i) => [n.toLowerCase(), ws[i]]));
  return { ...c, ws, clear, ...by };
}

test("at most 5 wait in the Line", () => assert.equal(LINE_MOST, 5));

// Joining.

test("a floor with line:true during a Turn joins the Line: line to everyone, no denied", async () => {
  const { ch, pop, sam, kit, clear } = await world();
  await ch.webSocketMessage(pop, FLOOR);
  clear();
  await ch.webSocketMessage(sam, LINE);
  for (const w of [pop, sam, kit]) assert.deepEqual(said(w), [line(2)]);
  await ch.webSocketMessage(kit, LINE);
  for (const w of [pop, sam, kit]) assert.deepEqual(said(w), [line(2), line(2, 3)]);
});

test("a floor from a Member already in the Line changes nothing and is not answered", async () => {
  const { ch, pop, sam, kit, clear } = await world();
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(sam, LINE);
  clear();
  await ch.webSocketMessage(sam, LINE);
  await ch.webSocketMessage(sam, FLOOR);
  for (const w of [pop, sam, kit]) assert.deepEqual(said(w), []);
});

test("the sixth in the Line is denied", async () => {
  const names = ["Pop", "A", "B", "C", "D", "E", "F"];
  const { ch, ws, clear } = await world(names);
  await ch.webSocketMessage(ws[0], FLOOR);
  for (const w of ws.slice(1, 6)) await ch.webSocketMessage(w, LINE);
  clear();
  await ch.webSocketMessage(ws[6], LINE);
  assert.deepEqual(said(ws[6]), [{ t: "denied", who: 1 }]);
  for (const w of ws.slice(0, 6)) assert.deepEqual(said(w), [], "no line: it did not change");
});

test("a floor without line:true during a Turn is denied, and joins nothing", async () => {
  const { ch, pop, sam, kit, clear } = await world();
  await ch.webSocketMessage(pop, FLOOR);
  clear();
  await ch.webSocketMessage(sam, FLOOR);
  assert.deepEqual(said(sam), [{ t: "denied", who: 1 }]);
  assert.deepEqual(said(kit), []);
  await ch.webSocketMessage(pop, END);
  assert.deepEqual(said(kit), [{ t: "end", who: 1, reason: "end" }], "no one is granted");
});

test("a floor from an open Member is denied, line:true or not", async () => {
  const { ch, pop, sam, kit, clear } = await world();
  await ch.webSocketMessage(sam, open(true));
  await ch.webSocketMessage(pop, FLOOR);
  clear();
  await ch.webSocketMessage(sam, LINE);
  assert.deepEqual(said(sam), [{ t: "denied", who: 1 }]);
  assert.deepEqual(said(kit), []);
});

test("no yield: a pressed floor during an open Turn joins the Line, or is denied, and the open Turn goes on", async () => {
  const { ch, pop, sam, kit, clear } = await world();
  await ch.webSocketMessage(pop, open(true));
  await ch.webSocketMessage(pop, FLOOR);
  await ch.webSocketMessage(pop, f(1, 5, 0));
  clear();
  await ch.webSocketMessage(sam, FLOOR);
  assert.deepEqual(said(sam), [{ t: "denied", who: 1 }]);
  await ch.webSocketMessage(kit, LINE);
  assert.deepEqual(said(kit), [line(3)]);
  await ch.webSocketMessage(pop, f(1, 5, 1));
  assert.equal(kit.sent.filter((m) => m instanceof ArrayBuffer).length, 1, "Pop's Turn is still forwarded");
  assert.ok(![pop, sam, kit].some((w) => said(w).some((m) => m.t === "end")), "no end");
});

// Passing the Floor.

/** Pop talks; Sam then Kit wait in the Line. */
async function waiting() {
  const w = await world(["Pop", "Sam", "Kit", "Nan"]);
  await w.ch.webSocketMessage(w.pop, FLOOR);
  await w.ch.webSocketMessage(w.pop, f(1, 5, 0));
  await w.ch.webSocketMessage(w.sam, LINE);
  await w.ch.webSocketMessage(w.kit, LINE);
  w.clear();
  return w;
}

function passed(w, reason) {
  const end = { t: "end", who: 1, reason };
  assert.deepEqual(said(w.sam), [end, { t: "granted", limit: LIMIT_MS }, line(3)]);
  assert.deepEqual(said(w.kit), [end, { t: "talking", who: 2, limit: LIMIT_MS }, line(3)]);
  assert.deepEqual(said(w.nan), [end, { t: "talking", who: 2, limit: LIMIT_MS }, line(3)]);
}

test("end: the first in the Line is granted at once, then line with the rest", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.pop, END);
  passed(w, "end");
  assert.deepEqual(said(w.pop), [{ t: "end", who: 1, reason: "end" }, { t: "talking", who: 2, limit: LIMIT_MS }, line(3)]);
});

test("silence: the first in the Line is granted", async () => {
  const w = await waiting();
  await tick(SILENCE_MS);
  passed(w, "silence");
});

test("limit: the first in the Line is granted", async () => {
  const w = await waiting();
  for (let s = 1; s * 1000 < LIMIT_MS; s++) {
    await tick(1000);
    await w.ch.webSocketMessage(w.pop, f(1, 5, s));
  }
  await tick(1000);
  w.clear();
  await w.ch.alarm();
  passed(w, "limit");
});

test("left: the Talker's connection closes and the first in the Line is granted", async () => {
  const w = await waiting();
  await w.ch.webSocketClose(w.pop, 1000, "");
  const end = { t: "end", who: 1, reason: "left" };
  const gone = { t: "member", id: 1, name: "Pop", present: false };
  assert.deepEqual(said(w.sam), [end, { t: "granted", limit: LIMIT_MS }, line(3), gone]);
  assert.deepEqual(said(w.kit), [end, { t: "talking", who: 2, limit: LIMIT_MS }, line(3), gone]);
});

test("the Line's Turn is a Turn like any other: its Frames go out, and silence passes it on", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.pop, END);
  await w.ch.webSocketMessage(w.sam, f(2, 9, 0));
  assert.equal(w.nan.sent.filter((m) => m instanceof ArrayBuffer).length, 1, "Sam's Frame is forwarded");
  w.clear();
  await tick(SILENCE_MS);
  assert.deepEqual(said(w.kit), [{ t: "end", who: 2, reason: "silence" }, { t: "granted", limit: LIMIT_MS }, line()]);
});

test("the ended Talker pressing again joins the back of the Line, with no retake hold", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.pop, END);
  w.clear();
  await w.ch.webSocketMessage(w.pop, LINE);
  for (const s of [w.pop, w.sam, w.kit, w.nan]) assert.deepEqual(said(s), [line(3, 1)]);
});

test("the last in the Line granted leaves an empty line; the next Turn's end grants no one", async () => {
  const w = await world();
  await w.ch.webSocketMessage(w.pop, FLOOR);
  await w.ch.webSocketMessage(w.sam, LINE);
  await w.ch.webSocketMessage(w.pop, END);
  assert.deepEqual(said(w.sam).slice(-2), [{ t: "granted", limit: LIMIT_MS }, line()]);
  w.clear();
  await w.ch.webSocketMessage(w.sam, END);
  assert.deepEqual(said(w.kit), [{ t: "end", who: 2, reason: "end" }]);
});

test("a floor held back by the retake hold, with line:true, joins the Line when another is granted", async () => {
  const w = await world();
  await w.ch.webSocketMessage(w.pop, FLOOR);
  await w.ch.webSocketMessage(w.pop, END);
  await tick(100);
  await w.ch.webSocketMessage(w.pop, LINE);
  w.clear();
  await w.ch.webSocketMessage(w.sam, LINE);
  assert.deepEqual(said(w.sam), [{ t: "granted", limit: LIMIT_MS }, line(1)]);
  assert.deepEqual(said(w.pop), [{ t: "talking", who: 2, limit: LIMIT_MS }, line(1)]);
  await tick(RETAKE_HOLD_MS);
  assert.ok(!said(w.pop).some((m) => m.t === "granted"), "the hold's timer grants nothing");
});

// Leaving.

test("end from a Member in the Line takes it out: line to everyone", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.sam, END);
  for (const s of [w.pop, w.sam, w.kit, w.nan]) assert.deepEqual(said(s), [line(3)]);
  await w.ch.webSocketMessage(w.pop, END);
  assert.deepEqual(said(w.kit).slice(-2), [{ t: "granted", limit: LIMIT_MS }, line()]);
  assert.ok(!said(w.sam).some((m) => m.t === "granted"));
});

test("a Member in the Line whose connection closes is taken out: line to everyone", async () => {
  const w = await waiting();
  await w.ch.webSocketClose(w.sam, 1000, "");
  assert.deepEqual(said(w.kit), [line(3), { t: "member", id: 2, name: "Sam", present: false }]);
  assert.deepEqual(said(w.pop), [line(3), { t: "member", id: 2, name: "Sam", present: false }]);
});

// joined.

test("joined carries line on a Line up Channel, and none on a Break in Channel", async () => {
  const w = await waiting();
  const cat = await w.join("Cat");
  assert.deepEqual(joinedOf(cat).line, [2, 3]);
  assert.equal(joinedOf(cat).turns, "line-up");
  const quiet = await world();
  assert.deepEqual(joinedOf(await quiet.join("Cat")).line, []);
  const b = await world(["Pop"], "break-in");
  assert.ok(!("line" in joinedOf(await b.join("Cat"))));
});

// Changing the setting.

test("changing to Break in: each waiter denied, then line [], then turns", async () => {
  const w = await waiting();
  await w.ch.setTurns("break-in", 2);
  const after = [line(), { t: "turns", mode: "break-in" }];
  assert.deepEqual(said(w.sam), [{ t: "denied", who: 1 }, ...after]);
  assert.deepEqual(said(w.kit), [{ t: "denied", who: 1 }, ...after]);
  assert.deepEqual(said(w.pop), after);
  assert.deepEqual(said(w.nan), after);
  w.clear();
  await w.ch.webSocketMessage(w.pop, END);
  assert.deepEqual(said(w.sam), [{ t: "end", who: 1, reason: "end" }], "no one is granted from a Line");
});

test("changing to Line up sends turns, and the Line starts empty", async () => {
  const w = await world(["Pop", "Sam"], "break-in");
  await w.ch.setTurns("line-up", 1);
  assert.deepEqual(said(w.sam), [{ t: "turns", mode: "line-up" }]);
  assert.deepEqual(joinedOf(await w.join("Cat")).line, []);
});

test("closing every Member, as archiving does, grants no one from the Line", async () => {
  const w = await waiting();
  await w.ch.setArchived(true, 1);
  for (const s of [w.sam, w.kit, w.nan]) assert.ok(!said(s).some((m) => m.t === "granted" || m.t === "talking"));
});

// Break in.

test("on a Break in Channel line:true changes nothing: denied during a pressed Turn, yield during an open one", async () => {
  const w = await world(["Pop", "Sam", "Kit"], "break-in");
  await w.ch.webSocketMessage(w.pop, FLOOR);
  w.clear();
  await w.ch.webSocketMessage(w.sam, LINE);
  assert.deepEqual(said(w.sam), [{ t: "denied", who: 1 }]);
  assert.deepEqual(said(w.kit), []);
  await w.ch.webSocketMessage(w.pop, END);
  await tick(RETAKE_HOLD_MS);
  await w.ch.webSocketMessage(w.kit, open(true));
  await w.ch.webSocketMessage(w.kit, FLOOR);
  w.clear();
  await w.ch.webSocketMessage(w.sam, LINE);
  assert.deepEqual(said(w.sam), [{ t: "end", who: 3, reason: "yield" }, { t: "granted", limit: LIMIT_MS }]);
  w.clear();
  await w.ch.webSocketMessage(w.sam, END);
  assert.deepEqual(said(w.pop), [{ t: "end", who: 2, reason: "end" }]);
});
