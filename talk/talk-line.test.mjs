// Taking turns and the Line (#692, RFC 0013): docs/client-behaviour.md's "Taking turns", as
// core/turns.c and core/ptt.c have it. Run: node --test talk/talk-line.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { placeLine, nextLine, waitingLine, turnsNotice, turnsSetting, readTurns, readLine, TURNS_NOTICE_MS } from "./talk-line.js";
import { leftLine } from "./talk-countdown.js";
import { Radio, STATES } from "./talk-radio.js";
import { readFrame, PCM_BYTES } from "./talk-wire.js";
import { plain } from "./talk-names.js";

const pcm = (n) => new Uint8Array(PCM_BYTES).fill(n);

class FakeWS {
  static last = null;
  constructor(url, protocols) { this.url = url; this.protocols = protocols; this.protocol = ""; this.readyState = 0; this.sent = []; FakeWS.last = this; }
  send(d) { this.sent.push(typeof d === "string" ? JSON.parse(d) : readFrame(d.buffer)); }
  close(code) { this.closedWith = code ?? null; this.readyState = 3; }
  open(protocol = "overline.v1") { this.protocol = protocol; this.readyState = 1; this.onopen?.(); }
  from(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  floors() { return this.sent.filter((m) => m.t === "floor"); }
  ends() { return this.sent.filter((m) => m.t === "end").length; }
  frames() { return this.sent.filter((m) => m.seq !== undefined); }
}

const MEMBERS = [{ id: 1, name: "Me" }, { id: 2, name: "Pop" }, { id: 3, name: "Bob" }, { id: 4, name: "Cat" }];

/** A Radio joined as Me (1), with Pop (2), Bob (3) and Cat (4) on, on a Channel whose Taking turns is `turns`. */
function radio({ turns = "line-up", talking = null, line, ...opts } = {}) {
  const source = { push: null, starts: 0, start(p) { this.push = p; this.starts++; }, stop() { this.push = null; } };
  const tones = [];
  let clock = 0;
  const r = new Radio({ base: "http://x", token: "t", channel: "c", name: "Me", source, WebSocketImpl: FakeWS, onTone: (k) => tones.push(k), clock: () => clock, ...opts });
  r.start();
  const ws = FakeWS.last;
  ws.open();
  ws.from({ t: "joined", v: 1, you: 1, members: MEMBERS, talking, turns, ...(line && { line }) });
  return { r, ws, source, tones, tick: (ms) => { clock += ms; } };
}

test("the place line: next, then 2nd to 5th, as core/turns.c words it", () => {
  assert.equal(placeLine(0), null);
  assert.equal(placeLine(1), "You're next. Keep holding");
  assert.equal(placeLine(2), "You're 2nd in line. Keep holding");
  assert.equal(placeLine(3), "You're 3rd in line. Keep holding");
  assert.equal(placeLine(4), "You're 4th in line. Keep holding");
  assert.equal(placeLine(5), "You're 5th in line. Keep holding");
});

test("Next: and the Talker's waiting line name the others in the Line, in order", () => {
  assert.equal(nextLine([]), null);
  assert.equal(plain(nextLine(["Bob"])), "Next: Bob");
  assert.equal(plain(nextLine(["Bob", "Cat"])), "Next: Bob, Cat");
  assert.deepEqual(nextLine(["Bob", "Cat"]), ["Next: ", { name: "Bob" }, ", ", { name: "Cat" }], "each name in a <bdi>");
  assert.equal(waitingLine([]), null);
  assert.equal(plain(waitingLine(["Bob"])), "Bob is waiting");
  assert.equal(plain(waitingLine(["Bob", "Cat"])), "Bob and Cat are waiting");
  assert.equal(plain(waitingLine(["Bob", "Cat", "Dee"])), "Bob and 2 more are waiting");
});

test("Taking turns read: line-up is Line up, anything else Break in; the Line skips what isn't a sender id", () => {
  assert.equal(readTurns("line-up"), "line-up");
  for (const v of ["break-in", undefined, null, "LINE-UP", 1, "queue"]) assert.equal(readTurns(v), "break-in");
  assert.deepEqual(readLine([5, 2]), [5, 2]);
  assert.deepEqual(readLine([5, "2", -1, 1.5, 65536, 3]), [5, 3]);
  assert.deepEqual(readLine([1, 2, 3, 4, 5, 6]), [1, 2, 3, 4, 5], "at most 5, as core keeps");
  assert.deepEqual(readLine("5"), []);
  assert.deepEqual(readLine(undefined), []);
  assert.equal(turnsNotice("line-up"), "Taking turns is now Line up");
  assert.equal(turnsNotice("break-in"), "Taking turns is now Break in");
  assert.equal(turnsSetting("line-up"), "Taking turns: Line up");
  assert.equal(turnsSetting("break-in"), "Taking turns: Break in");
  assert.equal(TURNS_NOTICE_MS, 5000);
});

test("the countdown's listener line adds OPEN while the Talker is open", () => {
  assert.equal(plain(leftLine("Pop", 8)), "Pop · 8 s left");
  assert.equal(plain(leftLine("Pop", 8, true)), "Pop · OPEN · 8 s left");
});

test("joined: its turns and line are read; no notice", () => {
  const { r } = radio({ talking: 2, line: [3, 4] });
  const v = r.view();
  assert.equal(v.turns, "line-up");
  assert.deepEqual(v.line, [3, 4]);
  assert.deepEqual(v.lineNames, ["Bob", "Cat"]);
  assert.equal(v.place, 0);
  assert.equal(v.turnsNotice, null);
  r.stop();
  const b = radio({ turns: "break-in", talking: 2, line: [3] });
  assert.deepEqual(b.r.view().line, [], "a Break in Channel's line is not read");
  b.r.stop();
});

test("joining the Line: line:true, no capture, then its place, one soft tick and never WAIT", () => {
  const { r, ws, source, tones } = radio({ talking: 2 });
  r.press();
  assert.deepEqual(ws.floors(), [{ t: "floor", line: true }]);
  assert.equal(source.push, null, "nothing is captured while it waits");
  assert.equal(r.view().state, STATES.LISTENING, "LISTENING stays, with the Talker's name");
  assert.equal(r.view().inLine, true, "the button reads IN LINE");
  ws.from({ t: "line", order: [3, 1] });
  let v = r.view();
  assert.equal(v.place, 2);
  assert.equal(v.state, STATES.LISTENING);
  assert.equal(v.talkerName, "Pop");
  assert.deepEqual(tones, ["in-line"], "one soft tick");
  ws.from({ t: "line", order: [1] });
  v = r.view();
  assert.equal(v.place, 1, "Bob let go: next");
  assert.deepEqual(v.lineNames, [], "Next: leaves this Radio out");
  assert.deepEqual(tones, ["in-line"], "the tick the first time only");
  assert.equal(ws.ends(), 0);
  r.stop();
});

test("pressed while READY on a Line up Channel: capture starts, and stops when it lands in the Line", () => {
  const { r, ws, source, tones } = radio();
  r.press();
  assert.deepEqual(ws.floors(), [{ t: "floor", line: true }]);
  source.push(pcm(1));
  assert.equal(r.view().state, STATES.ASKING);
  // Pop's floor got there first; ours joined the Line.
  ws.from({ t: "talking", who: 2 });
  ws.from({ t: "line", order: [1] });
  assert.equal(source.push, null, "capture stopped");
  assert.equal(r.view().state, STATES.LISTENING);
  assert.equal(r.view().place, 1);
  assert.deepEqual(tones, ["in-line"]);
  // Pop ends; granted from the Line. Its Pre-roll started afresh: the Frame before is not sent.
  ws.from({ t: "end", who: 2, reason: "end" });
  ws.from({ t: "granted", limit: 60000 });
  ws.from({ t: "line", order: [] });
  source.push(pcm(7));
  assert.deepEqual(ws.frames().map((f) => [f.seq, f.audio[0]]), [[0, 7]], "only what came after granted, from seq 0");
  r.stop();
});

test("letting go in the Line sends end, quietly, and nothing more", () => {
  const { r, ws, tones } = radio({ talking: 2 });
  r.press();
  ws.from({ t: "line", order: [1] });
  r.release();
  assert.equal(ws.ends(), 1, "end leaves the Line");
  ws.from({ t: "line", order: [] });
  assert.equal(r.view().state, STATES.LISTENING);
  assert.equal(r.view().inLine, false);
  assert.equal(r.view().place, 0);
  assert.deepEqual(tones, ["in-line"], "no tone on leaving");
  // A press now sends a fresh floor at once: nothing is owed.
  r.press();
  assert.equal(ws.floors().length, 2);
  r.stop();
});

test("let go before its place came: end once the Line names it", () => {
  const { r, ws } = radio({ talking: 2 });
  r.press();
  r.release();
  assert.equal(ws.ends(), 0, "nothing to leave yet");
  ws.from({ t: "line", order: [1] });
  assert.equal(ws.ends(), 1, "now it leaves");
  ws.from({ t: "line", order: [] });
  r.press();
  assert.equal(ws.floors().length, 2);
  r.stop();
});

test("a granted racing the end that left the Line: its end comes back, and the next press goes", () => {
  const { r, ws, source } = radio({ talking: 2 });
  r.press();
  ws.from({ t: "line", order: [1] });
  r.release(); // end sent
  ws.from({ t: "end", who: 2, reason: "end" });
  ws.from({ t: "granted" }); // the service granted us before our end got there
  assert.equal(ws.ends(), 1, "no second end");
  assert.equal(source.push, null, "nothing captured");
  ws.from({ t: "end", who: 1, reason: "end" }); // our end ended that Turn
  r.press();
  assert.equal(ws.floors().length, 2);
  r.stop();
});

test("granted from the Line: the chirp and TALKING, the Pre-roll afresh", () => {
  const { r, ws, source, tones } = radio({ talking: 2 });
  r.press();
  ws.from({ t: "line", order: [1] });
  ws.from({ t: "end", who: 2, reason: "end" });
  assert.equal(r.view().state, STATES.LISTENING, "still waiting, with granted to follow");
  ws.from({ t: "granted", limit: 60000 });
  assert.equal(r.view().state, STATES.TALKING);
  assert.equal(r.view().inLine, false);
  assert.deepEqual(tones, ["in-line", "chirp"]);
  assert.ok(source.push, "capture starts on granted");
  source.push(pcm(9));
  assert.deepEqual(ws.frames().map((f) => [f.seq, f.audio[0]]), [[0, 9]]);
  r.release();
  assert.equal(ws.ends(), 1);
  r.stop();
});

test("everyone sees the Line: Next: for listeners, the waiting names for the Talker", () => {
  const { r, ws } = radio();
  ws.from({ t: "talking", who: 2 });
  ws.from({ t: "line", order: [3, 4] });
  assert.deepEqual(r.view().lineNames, ["Bob", "Cat"]);
  ws.from({ t: "end", who: 2, reason: "end" });
  ws.from({ t: "talking", who: 3 });
  ws.from({ t: "line", order: [4, 99] });
  assert.deepEqual(r.view().lineNames, ["Cat"], "a Member not on the table is left out");
  r.stop();
});

test("a full Line is denied: WAIT, as always", () => {
  const { r, ws } = radio({ talking: 2 });
  r.press();
  ws.from({ t: "denied", who: 2 });
  assert.equal(r.view().state, STATES.WAIT);
  assert.equal(r.view().inLine, false);
  r.stop();
});

test("a change of setting: the notice for 5 s, no sound; to Break in empties the Line", async () => {
  const { r, ws, tones } = radio({ talking: 2, turns: "break-in" });
  ws.from({ t: "turns", mode: "line-up" });
  assert.equal(r.view().turns, "line-up");
  assert.equal(r.view().turnsNotice, "Taking turns is now Line up");
  ws.from({ t: "line", order: [3] });
  ws.from({ t: "turns", mode: "break-in" });
  assert.equal(r.view().turnsNotice, "Taking turns is now Break in");
  assert.deepEqual(r.view().line, []);
  ws.from({ t: "turns", mode: "something-new" });
  assert.equal(r.view().turns, "break-in", "an unknown mode is Break in: no change");
  assert.deepEqual(tones, []);
  r.stop();
});

test("the notice goes after 5 s", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { r, ws } = radio({ turns: "break-in" });
  ws.from({ t: "turns", mode: "line-up" });
  t.mock.timers.tick(4999);
  assert.equal(r.view().turnsNotice, "Taking turns is now Line up");
  t.mock.timers.tick(1);
  assert.equal(r.view().turnsNotice, null);
  r.stop();
});

test("a Break in Channel is unchanged: floor without line, denied is WAIT", () => {
  const { r, ws, source, tones } = radio({ turns: "break-in", talking: 2 });
  r.press();
  assert.deepEqual(ws.floors(), [{ t: "floor" }]);
  assert.ok(source.push, "capture starts, as before");
  ws.from({ t: "denied", who: 2 });
  assert.equal(r.view().state, STATES.WAIT);
  assert.equal(r.view().inLine, false);
  assert.deepEqual(tones, []);
  r.stop();
});

test("an open Radio never waits in the Line: its floor has no line", () => {
  const { r, ws } = radio();
  ws.from({ t: "talking", who: 2 });
  r.setOpen(true);
  ws.from({ t: "open", who: 1, on: true });
  assert.ok(ws.floors().every((f) => f.line === undefined));
  r.stop();
});

test("dropped from the Line with no answer, after its place came: WAIT", () => {
  const { r, ws } = radio({ talking: 2 });
  r.press();
  ws.from({ t: "line", order: [3] }); // sent before our floor got there: still waiting
  assert.equal(r.view().state, STATES.LISTENING);
  assert.equal(r.view().inLine, true);
  ws.from({ t: "line", order: [3, 1] });
  ws.from({ t: "line", order: [3] });
  assert.equal(r.view().state, STATES.WAIT);
  r.stop();
});
