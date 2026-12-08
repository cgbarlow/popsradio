// The Line, on a Line up Channel (RFC 0013, #688, and RFC 0014, #722; protocol "The Line"): a
// `floor` with `line:true`, from a Member open or not, while another holds the Floor, joins the
// back of the Line and `line` goes to everyone; a repeat changes nothing; the sixth is `denied`;
// a `floor` without `line:true` is `denied`; no `yield`. `end`, an `open` either way, or a close
// takes a Member out. When a Turn ends, for any reason, the first in the Line is granted at once,
// before any retake hold, with `within`, then `line` with the rest. A Turn from the Line waits
// 5 s for its first Frame, and its `turn` push goes at that Frame. Changing to Break in answers each
// waiter `denied`, then `line` `[]`, then `turns`. `joined` carries `line`. On a Break in
// Channel `line:true` changes nothing: open-floor.test.mjs and the others pass unchanged.
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { channel } from "./fake-channel.mjs";
import { frame } from "./radio.mjs";

const { LIMIT_MS, OPEN_LIMIT_MS, SILENCE_MS, LINE_MOST, LINE_WITHIN_MS, RETAKE_HOLD_MS } = await import("../src/channel.ts");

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
/** `granted` for a Turn from the Line (RFC 0014): with `within`. */
const GRANTED_FROM_LINE = { t: "granted", limit: LIMIT_MS, within: 5000 };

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

test("a plain floor from an open Member is denied, and joins nothing", async () => {
  const { ch, pop, sam, kit, clear } = await world();
  await ch.webSocketMessage(sam, open(true));
  await ch.webSocketMessage(pop, FLOOR);
  clear();
  await ch.webSocketMessage(sam, FLOOR);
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
  assert.deepEqual(said(w.sam), [end, GRANTED_FROM_LINE, line(3)]);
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
  assert.deepEqual(said(w.sam), [end, GRANTED_FROM_LINE, line(3), gone]);
  assert.deepEqual(said(w.kit), [end, { t: "talking", who: 2, limit: LIMIT_MS }, line(3), gone]);
});

test("the Line's Turn is a Turn like any other: its Frames go out, and silence passes it on", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.pop, END);
  await w.ch.webSocketMessage(w.sam, f(2, 9, 0));
  assert.equal(w.nan.sent.filter((m) => m instanceof ArrayBuffer).length, 1, "Sam's Frame is forwarded");
  w.clear();
  await tick(SILENCE_MS);
  assert.deepEqual(said(w.kit), [{ t: "end", who: 2, reason: "silence" }, GRANTED_FROM_LINE, line()]);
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
  assert.deepEqual(said(w.sam).slice(-2), [GRANTED_FROM_LINE, line()]);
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
  assert.deepEqual(said(w.kit).slice(-2), [GRANTED_FROM_LINE, line()]);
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

// RFC 0014 (#722): tap to line up, open Members in the Line, and 5 s for a Turn from the Line.

test("a Turn from the Line waits 5 s for its first Frame", () => assert.equal(LINE_WITHIN_MS, 5000));

test("a floor with line:true from an open Member during another's Turn joins the Line", async () => {
  const { ch, pop, sam, kit, clear } = await world();
  await ch.webSocketMessage(sam, open(true));
  await ch.webSocketMessage(pop, FLOOR);
  clear();
  await ch.webSocketMessage(sam, LINE);
  for (const w of [pop, sam, kit]) assert.deepEqual(said(w), [line(2)]);
});

test("the sixth in the Line is denied, open or not: the cap counts everyone", async () => {
  const names = ["Pop", "A", "B", "C", "D", "E", "F", "G"];
  const { ch, ws, clear } = await world(names);
  for (const w of [ws[1], ws[3], ws[7]]) await ch.webSocketMessage(w, open(true));
  await ch.webSocketMessage(ws[0], FLOOR);
  for (const w of ws.slice(1, 6)) await ch.webSocketMessage(w, LINE);
  clear();
  await ch.webSocketMessage(ws[6], LINE);
  await ch.webSocketMessage(ws[7], LINE);
  assert.deepEqual(said(ws[6]), [{ t: "denied", who: 1 }]);
  assert.deepEqual(said(ws[7]), [{ t: "denied", who: 1 }]);
  for (const w of ws.slice(0, 6)) assert.deepEqual(said(w), [], "no line: it did not change");
});

test("a waiter that sends nothing after joining stays in the Line, and is granted when the Turn ends", async () => {
  const w = await waiting();
  for (let s = 1; s <= 30; s++) {
    await tick(1000);
    await w.ch.webSocketMessage(w.pop, f(1, 5, s));
  }
  assert.ok(![w.sam, w.kit].some((s) => said(s).some((m) => m.t === "line")), "nobody left the Line");
  w.clear();
  await w.ch.webSocketMessage(w.pop, END);
  passed(w, "end");
});

test("granted has within only on a Turn from the Line: none on a pressed grant of a free Floor, nor on Break in", async () => {
  const w = await world();
  await w.ch.webSocketMessage(w.pop, FLOOR);
  assert.deepEqual(said(w.pop), [{ t: "granted", limit: LIMIT_MS }]);
  const b = await world(["Pop", "Sam"], "break-in");
  await b.ch.webSocketMessage(b.pop, LINE);
  await b.ch.webSocketMessage(b.sam, open(true));
  await b.ch.webSocketMessage(b.pop, END);
  await tick(RETAKE_HOLD_MS);
  await b.ch.webSocketMessage(b.sam, LINE);
  const grants = [...said(b.pop), ...said(b.sam)].filter((m) => m.t === "granted");
  assert.equal(grants.length, 2);
  for (const g of grants) assert.ok(!("within" in g), "no within on Break in");
});

test("a Turn from the Line with no Frame ends silence at 5 s, not 1.5 s; the next is granted with within; the one that missed is out", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.pop, END);
  w.clear();
  await tick(SILENCE_MS);
  assert.deepEqual(said(w.sam), [], "still Sam's Turn at 1.5 s");
  await tick(LINE_WITHIN_MS - SILENCE_MS - 1);
  assert.deepEqual(said(w.sam), [], "still Sam's Turn just before 5 s");
  await tick(1);
  assert.deepEqual(said(w.kit), [{ t: "end", who: 2, reason: "silence" }, GRANTED_FROM_LINE, line()]);
  assert.deepEqual(said(w.sam), [{ t: "end", who: 2, reason: "silence" }, { t: "talking", who: 3, limit: LIMIT_MS }, line()]);
});

test("a Frame at 4.9 s keeps a Turn from the Line, and from then 1.5 s of no Frame ends it", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.pop, END);
  await tick(4900);
  await w.ch.webSocketMessage(w.sam, f(2, 9, 0));
  w.clear();
  await tick(SILENCE_MS - 1);
  assert.deepEqual(said(w.kit), [], "kept past 5 s");
  await tick(1);
  assert.deepEqual(said(w.kit), [{ t: "end", who: 2, reason: "silence" }, GRANTED_FROM_LINE, line()]);
});

test("an open waiter's open on:false sends open, then line without it", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.nan, open(true));
  await w.ch.webSocketMessage(w.nan, LINE);
  w.clear();
  await w.ch.webSocketMessage(w.nan, open(false));
  for (const s of [w.pop, w.sam, w.kit, w.nan]) assert.deepEqual(said(s), [{ t: "open", who: 4, on: false }, line(2, 3)]);
});

test("a waiter's open on:true sends open, then line without it", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.sam, open(true));
  for (const s of [w.pop, w.sam, w.kit, w.nan]) assert.deepEqual(said(s), [{ t: "open", who: 2, on: true }, line(3)]);
  await w.ch.webSocketMessage(w.pop, END);
  assert.ok(!said(w.sam).some((m) => m.t === "granted"), "Sam is out of the Line");
});

test("end from an open waiter takes it out and sends line", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.nan, open(true));
  await w.ch.webSocketMessage(w.nan, LINE);
  w.clear();
  await w.ch.webSocketMessage(w.nan, END);
  for (const s of [w.pop, w.sam, w.kit, w.nan]) assert.deepEqual(said(s), [line(2, 3)]);
});

test("an open waiter granted from the Line has an open Turn: 30 s limit, with within", async () => {
  const w = await world();
  await w.ch.webSocketMessage(w.sam, open(true));
  await w.ch.webSocketMessage(w.pop, FLOOR);
  await w.ch.webSocketMessage(w.sam, LINE);
  w.clear();
  await w.ch.webSocketMessage(w.pop, END);
  assert.deepEqual(said(w.sam), [{ t: "end", who: 1, reason: "end" }, { t: "granted", limit: OPEN_LIMIT_MS, within: 5000 }, line()]);
  assert.deepEqual(said(w.kit), [{ t: "end", who: 1, reason: "end" }, { t: "talking", who: 2, limit: OPEN_LIMIT_MS }, line()]);
});

test("a floor with line:true from an open Member when the Floor is free is granted with within; from one not open, without", async () => {
  const w = await world();
  await w.ch.webSocketMessage(w.sam, open(true));
  w.clear();
  await w.ch.webSocketMessage(w.sam, LINE);
  assert.deepEqual(said(w.sam), [{ t: "granted", limit: OPEN_LIMIT_MS, within: 5000 }]);
  await tick(SILENCE_MS);
  assert.deepEqual(said(w.kit).filter((m) => m.t === "end"), [], "it waits 5 s, not 1.5 s");
  await tick(LINE_WITHIN_MS - SILENCE_MS);
  assert.deepEqual(said(w.kit).filter((m) => m.t === "end"), [{ t: "end", who: 2, reason: "silence" }]);
  w.clear();
  await w.ch.webSocketMessage(w.kit, LINE);
  assert.deepEqual(said(w.kit), [{ t: "granted", limit: LIMIT_MS }]);
});

test("an open Member's line:true held back by its retake hold is granted with within when the hold lets it through", async () => {
  const w = await world();
  await w.ch.webSocketMessage(w.sam, open(true));
  await w.ch.webSocketMessage(w.sam, FLOOR);
  await w.ch.webSocketMessage(w.sam, END);
  w.clear();
  await w.ch.webSocketMessage(w.sam, LINE);
  assert.deepEqual(said(w.sam), [], "held back");
  await tick(2000);
  assert.deepEqual(said(w.sam), [{ t: "granted", limit: OPEN_LIMIT_MS, within: 5000 }]);
});

test("an open Member's line:true held back by its retake hold joins the Line when another is granted", async () => {
  const w = await world();
  await w.ch.webSocketMessage(w.sam, open(true));
  await w.ch.webSocketMessage(w.sam, FLOOR);
  await w.ch.webSocketMessage(w.sam, END);
  await w.ch.webSocketMessage(w.sam, LINE);
  w.clear();
  await w.ch.webSocketMessage(w.pop, LINE);
  assert.deepEqual(said(w.pop), [{ t: "granted", limit: LIMIT_MS }, line(2)]);
});

/** The pushes `w`'s Channel hands the notifier from now, by event. */
function pushes(w) {
  const sent = [];
  w.ch.push = async (event) => void sent.push(event);
  return sent;
}

test("the turn push for a Turn from the Line goes at its first Frame, not at granted", async () => {
  const w = await waiting();
  const sent = pushes(w);
  await w.ch.webSocketMessage(w.pop, END);
  await w.settle();
  assert.ok(!sent.includes("turn"), "none at granted");
  await tick(1400);
  await w.ch.webSocketMessage(w.sam, f(2, 9, 0));
  assert.deepEqual(sent.filter((e) => e === "turn"), ["turn"]);
  await w.ch.webSocketMessage(w.sam, f(2, 9, 1));
  assert.deepEqual(sent.filter((e) => e === "turn"), ["turn"], "once");
});

test("a missed Turn from the Line pushes nothing", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.nan, '{"t":"private","on":true}'); // so an ended Turn's transcript push would go at once
  await w.ch.webSocketMessage(w.pop, END);
  await w.settle();
  const sent = pushes(w);
  await tick(LINE_WITHIN_MS);
  await w.settle();
  assert.deepEqual(sent, [], "no turn or transcript push for Sam's missed Turn; Kit's turn push waits for its Frame");
});

test("a pressed grant of a free Floor still pushes at granted", async () => {
  const w = await world();
  const sent = pushes(w);
  await w.ch.webSocketMessage(w.pop, FLOOR);
  assert.deepEqual(sent, ["turn"]);
});

test("a Turn from the Line's limit counts from the grant", async () => {
  const w = await waiting();
  await w.ch.webSocketMessage(w.pop, END);
  await tick(1000);
  await w.ch.webSocketMessage(w.sam, f(2, 9, 0));
  for (let s = 1; s < 59; s++) {
    await tick(1000);
    await w.ch.webSocketMessage(w.sam, f(2, 9, s));
  }
  await tick(1000);
  w.clear();
  await w.ch.alarm();
  assert.deepEqual(said(w.kit).slice(0, 1), [{ t: "end", who: 2, reason: "limit" }], "60 s from the grant, not the first Frame");
});
