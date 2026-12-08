// The Turn's countdown (#691): core/turns.c's rounding, in JS. Run: node --test talk/talk-countdown.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { countdown, leftLine, COUNTDOWN_FROM_S, LIMIT_MAX_MS } from "./talk-countdown.js";
import { Radio, STATES } from "./talk-radio.js";
import { plain } from "./talk-names.js";

test("the seconds left, rounded up, from 10 down to 1, as core/turns.c counts them", () => {
  const at = 5000; // when the limit came, by the Radio's own clock
  const left = (ms) => countdown(60000, at, at + 60000 - ms);
  assert.equal(left(10000), 10, "10,000 ms left shows 10");
  assert.equal(left(10001), null, "10,001 shows nothing");
  assert.equal(left(9001), 10);
  assert.equal(left(9000), 9);
  assert.equal(left(8001), 9);
  assert.equal(left(1000), 1);
  assert.equal(left(1), 1, "1 ms shows 1");
  assert.equal(left(0), null, "0 shows nothing");
  assert.equal(left(-500), null, "past the limit, nothing: the service's end is what ends it");
  assert.equal(COUNTDOWN_FROM_S, 10);
});

test("nothing above 10 s left", () => {
  assert.equal(countdown(60000, 0, 0), null, "a fresh 60 s Turn");
  assert.equal(countdown(30000, 0, 19999), null, "an open Turn with 10,001 ms left");
  assert.equal(countdown(30000, 0, 20000), 10, "and with 10,000");
});

test("no countdown without a limit, or with one that isn't a whole number of ms from 0 to 86400000", () => {
  for (const limit of [undefined, null, "60000", 1.5, -1, LIMIT_MAX_MS + 1, NaN, Infinity, true, {}]) {
    assert.equal(countdown(limit, 0, 0), null, `limit ${String(limit)}`);
  }
  assert.equal(countdown(0, 0, 0), null, "0 is a limit, with nothing left");
  assert.equal(countdown(LIMIT_MAX_MS, 0, LIMIT_MAX_MS - 3000), 3);
});

test("the listener's line: Pop · 8 s left, the name to be drawn in a <bdi>", () => {
  assert.deepEqual(leftLine("Pop", 8), [{ name: "Pop" }, " · 8 s left"]);
  assert.equal(plain(leftLine("Pop", 1)), "Pop · 1 s left");
});

// The Radio: limit in granted, talking and joined, counted by its own clock.

class FakeWS {
  static last = null;
  constructor() { this.protocol = ""; this.readyState = 0; this.sent = []; FakeWS.last = this; }
  send() {}
  close() { this.readyState = 3; }
  open() { this.protocol = "overline.v1"; this.readyState = 1; this.onopen?.(); }
  from(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
}

function fakeRadio(joined = {}) {
  let now = 1000;
  const source = { start() {}, stop() {} };
  const r = new Radio({ base: "http://x", token: "t", channel: "c", name: "Me", source, WebSocketImpl: FakeWS, clock: () => now });
  r.start();
  const ws = FakeWS.last;
  ws.open();
  ws.from({ t: "joined", v: 1, you: 1, members: [{ id: 1, name: "Me" }, { id: 2, name: "Pop" }], talking: null, ...joined });
  return { r, ws, at: (ms) => { now = 1000 + ms; }, view: () => r.view() };
}

test("the Talker's own Turn counts from granted's limit, and end clears it", () => {
  const { r, ws, at, view } = fakeRadio();
  r.press();
  at(100);
  ws.from({ t: "granted", limit: 60000 });
  assert.equal(view().state, STATES.TALKING);
  at(100 + 49999);
  assert.equal(view().countdown, null, "10,001 ms left: nothing");
  at(100 + 50000);
  assert.equal(view().countdown, 10);
  at(100 + 52500);
  assert.equal(view().countdown, 8);
  ws.from({ t: "end", who: 1, reason: "limit" });
  assert.equal(view().countdown, null, "cleared on end");
  r.stop();
});

test("a listener counts another's Turn from talking's limit", () => {
  const { r, ws, at, view } = fakeRadio();
  ws.from({ t: "talking", who: 2, limit: 60000 });
  at(52000);
  assert.equal(view().state, STATES.LISTENING);
  assert.equal(view().countdown, 8);
  ws.from({ t: "end", who: 2, reason: "end" });
  assert.equal(view().countdown, null);
  r.stop();
});

test("a joiner's mid-Turn limit in joined counts from when joined came", () => {
  const { r, at, view } = fakeRadio({ talking: 2, limit: 21400 });
  assert.equal(view().state, STATES.LISTENING);
  assert.equal(view().countdown, null, "21.4 s left: nothing yet");
  at(11400);
  assert.equal(view().countdown, 10);
  at(21399);
  assert.equal(view().countdown, 1);
  at(21400);
  assert.equal(view().countdown, null);
  r.stop();
});

test("an older service, with no limit, shows no countdown", () => {
  const { r, ws, at, view } = fakeRadio({ talking: 2 });
  at(55000);
  assert.equal(view().countdown, null, "joined without limit");
  ws.from({ t: "end", who: 2, reason: "end" });
  ws.from({ t: "talking", who: 2 });
  at(115000);
  assert.equal(view().countdown, null, "talking without limit");
  ws.from({ t: "end", who: 2, reason: "end" });
  r.press();
  ws.from({ t: "granted" });
  at(175000);
  assert.equal(view().countdown, null, "granted without limit");
  r.stop();
});

test("a new Turn without limit doesn't keep the last one's count", () => {
  const { r, ws, at, view } = fakeRadio();
  ws.from({ t: "talking", who: 2, limit: 5000 });
  assert.equal(view().countdown, 5);
  ws.from({ t: "talking", who: 2 }); // no end came between: the last talking wins
  assert.equal(view().countdown, null);
  at(1);
  r.stop();
});

test("a drop clears the count: none after the link goes", () => {
  const { r, ws, view } = fakeRadio();
  ws.from({ t: "talking", who: 2, limit: 5000 });
  assert.equal(view().countdown, 5);
  ws.onclose?.({ code: 1006, reason: "" });
  assert.equal(view().countdown, null);
  r.stop();
});

test("the screen is drawn again as each second goes, by the Radio's own timer", async () => {
  let now = 0;
  const views = [];
  const r = new Radio({ base: "http://x", token: "t", channel: "c", name: "Me", source: { start() {}, stop() {} }, WebSocketImpl: FakeWS, clock: () => now, onChange: (v) => views.push(v.countdown) });
  r.start();
  const ws = FakeWS.last;
  ws.open();
  ws.from({ t: "joined", v: 1, you: 1, members: [{ id: 1, name: "Me" }, { id: 2, name: "Pop" }], talking: 2, limit: 2030 });
  assert.equal(views.at(-1), 3);
  now = 1030; // the timer fires at the next whole second left; it reads the clock then
  await new Promise((res) => setTimeout(res, 80));
  assert.equal(views.at(-1), 1, "redrawn without any message");
  r.stop();
});
