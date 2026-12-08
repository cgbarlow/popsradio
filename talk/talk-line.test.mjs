// Taking turns and the Line (#692, RFC 0013), tap to line up and your turn (#725, RFC 0014): docs/client-behaviour.md's "Taking turns", as
// core/turns.c and core/ptt.c have it. Run: node --test talk/talk-line.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { placeLine, nextLine, waitingLine, turnsNotice, turnsSetting, readTurns, readLine, TURNS_NOTICE_MS, windowSeconds, YOUR_TURN_LINE, MISSED_LINE, MISSED_MS, IN_LINE_BUTTON } from "./talk-line.js";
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
  assert.equal(placeLine(1), "You're next");
  assert.equal(placeLine(2), "You're 2nd in line");
  assert.equal(placeLine(3), "You're 3rd in line");
  assert.equal(placeLine(4), "You're 4th in line");
  assert.equal(placeLine(5), "You're 5th in line");
});

test("your turn's words, its seconds rounded up with no upper bound, and the missed line", () => {
  assert.equal(YOUR_TURN_LINE, "Your turn: hold to talk");
  assert.equal(MISSED_LINE, "Missed your turn");
  assert.equal(MISSED_MS, 5000);
  assert.deepEqual(IN_LINE_BUTTON, ["IN LINE", "Tap to leave"]);
  assert.equal(windowSeconds(5000, 1000, 1000), 5);
  assert.equal(windowSeconds(5000, 1000, 2000), 4);
  assert.equal(windowSeconds(5000, 1000, 2001), 4);
  assert.equal(windowSeconds(5000, 1000, 5999), 1);
  assert.equal(windowSeconds(5000, 1000, 6000), null);
  assert.equal(windowSeconds(20000, 0, 0), 20, "no upper bound, unlike the countdown");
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

test("tap and let go: it stays in the Line, sending nothing; IN LINE stays", () => {
  const { r, ws, source, tones } = radio({ talking: 2 });
  r.press();
  r.release();
  ws.from({ t: "line", order: [3, 1] });
  assert.equal(ws.ends(), 0, "letting go sends nothing");
  assert.deepEqual(ws.floors(), [{ t: "floor", line: true }]);
  assert.equal(source.starts, 0, "nothing captured while it waits");
  const v = r.view();
  assert.equal(v.state, STATES.LISTENING);
  assert.equal(v.talkerName, "Pop");
  assert.equal(v.place, 2);
  assert.equal(v.inLine, true, "the button reads IN LINE with the button up");
  assert.deepEqual(tones, ["in-line"]);
  ws.from({ t: "line", order: [1] });
  assert.equal(r.view().place, 1);
  assert.equal(ws.ends(), 0);
  r.stop();
});

test("a second tap leaves the Line, quietly: end on the press, nothing on its release", () => {
  const { r, ws, tones } = radio({ talking: 2 });
  r.press();
  r.release();
  ws.from({ t: "line", order: [1] });
  r.press();
  assert.equal(ws.ends(), 1, "end leaves the Line, on the press");
  assert.equal(r.view().inLine, false);
  r.release();
  assert.equal(ws.ends(), 1, "letting go of that tap sends nothing");
  assert.equal(ws.floors().length, 1, "no new floor");
  ws.from({ t: "line", order: [] });
  assert.equal(r.view().state, STATES.LISTENING);
  assert.equal(r.view().place, 0);
  assert.deepEqual(tones, ["in-line"], "no tone on leaving");
  // A press now sends a fresh floor at once: nothing is owed.
  r.press();
  assert.equal(ws.floors().length, 2);
  r.stop();
});

test("a tap before the service answered, then another, leaves too", () => {
  const { r, ws } = radio({ talking: 2 });
  r.press();
  r.release();
  r.press();
  assert.equal(ws.ends(), 1);
  r.release();
  ws.from({ t: "line", order: [1] }); // the line sent before our end got there
  assert.equal(r.view().inLine, false);
  assert.equal(ws.ends(), 1, "no second end");
  ws.from({ t: "line", order: [] });
  r.press();
  assert.equal(ws.floors().length, 2);
  r.stop();
});

test("pressed while READY, let go, and the Line got it: it stays in the Line, as a tap", () => {
  const { r, ws, source, tones } = radio();
  r.press();
  source.push(pcm(1));
  r.release();
  ws.from({ t: "talking", who: 2 });
  ws.from({ t: "line", order: [1] });
  assert.equal(ws.ends(), 0);
  assert.equal(r.view().inLine, true);
  assert.equal(r.view().place, 1);
  assert.deepEqual(tones, ["in-line"]);
  ws.from({ t: "end", who: 2, reason: "end" });
  ws.from({ t: "granted", limit: 60000, within: 5000 });
  assert.deepEqual(ws.frames(), [], "the Pre-roll went");
  assert.equal(r.view().yourTurn, 5);
  r.stop();
});

test("a granted racing the end that left the Line: its end comes back, and the next press goes", () => {
  const { r, ws, source } = radio({ talking: 2 });
  r.press();
  r.release();
  ws.from({ t: "line", order: [1] });
  r.press(); // end sent
  r.release();
  ws.from({ t: "end", who: 2, reason: "end" });
  ws.from({ t: "granted", within: 5000 }); // the service granted us before our end got there
  assert.equal(ws.ends(), 1, "no second end");
  assert.equal(source.starts, 0, "nothing captured");
  assert.equal(r.view().yourTurn, null, "not our turn: we left");
  ws.from({ t: "end", who: 1, reason: "end" }); // our end ended that Turn
  r.press();
  assert.equal(ws.floors().length, 2);
  r.stop();
});

test("held throughout: your turn talks at once, two chirps, the Pre-roll afresh", () => {
  const { r, ws, source, tones } = radio({ talking: 2 });
  r.press();
  ws.from({ t: "line", order: [1] });
  ws.from({ t: "end", who: 2, reason: "end" });
  assert.equal(r.view().state, STATES.LISTENING, "still waiting, with granted to follow");
  ws.from({ t: "granted", limit: 60000, within: 5000 });
  const v = r.view();
  assert.equal(v.state, STATES.TALKING);
  assert.equal(v.inLine, false);
  assert.equal(v.yourTurn, null, "no hint: it is talking");
  assert.deepEqual(tones, ["in-line", "chirp-twice"]);
  assert.ok(source.push, "capture starts on granted");
  source.push(pcm(9));
  assert.deepEqual(ws.frames().map((f) => [f.seq, f.audio[0]]), [[0, 9]]);
  r.release();
  assert.equal(ws.ends(), 1);
  r.stop();
});

test("granted from the Line by a service with no within, held: one chirp, as any grant", () => {
  const { r, ws, source, tones } = radio({ talking: 2 });
  r.press();
  ws.from({ t: "line", order: [1] });
  ws.from({ t: "end", who: 2, reason: "end" });
  ws.from({ t: "granted", limit: 60000 });
  assert.equal(r.view().state, STATES.TALKING);
  assert.deepEqual(tones, ["in-line", "chirp"]);
  source.push(pcm(9));
  assert.deepEqual(ws.frames().map((f) => [f.seq, f.audio[0]]), [[0, 9]]);
  r.stop();
});

/** Tapped into the Line, let go, and next: Pop's Turn ends and it is this Radio's turn. */
function yourTurn() {
  const x = radio({ talking: 2 });
  x.r.press();
  x.r.release();
  x.ws.from({ t: "line", order: [1] });
  x.ws.from({ t: "end", who: 2, reason: "end" });
  x.ws.from({ t: "granted", limit: 60000, within: 5000 });
  x.ws.from({ t: "line", order: [] });
  return x;
}

test("your turn with the button up: two chirps, TALKING, its seconds; nothing captured", () => {
  const { r, ws, source, tones, tick } = yourTurn();
  const v = r.view();
  assert.equal(v.state, STATES.TALKING);
  assert.equal(v.yourTurn, 5);
  assert.equal(v.inLine, false);
  assert.deepEqual(tones, ["in-line", "chirp-twice"]);
  assert.equal(source.starts, 0, "nothing captured until a press");
  assert.equal(ws.ends(), 0);
  tick(1001);
  assert.equal(r.view().yourTurn, 4);
  tick(2999);
  assert.equal(r.view().yourTurn, 1);
  r.stop();
});

test("a press in the window talks: its Frames from the press, from seq 0, and the hint goes", () => {
  const { r, ws, source, tick } = yourTurn();
  tick(2000);
  r.press();
  assert.equal(ws.floors().length, 1, "no new floor: the Turn is ours already");
  assert.equal(r.view().state, STATES.TALKING);
  assert.equal(r.view().yourTurn, null);
  source.push(pcm(4));
  source.push(pcm(5));
  assert.deepEqual(ws.frames().map((f) => [f.seq, f.audio[0]]), [[0, 4], [1, 5]]);
  tick(4000);
  assert.equal(r.view().state, STATES.TALKING, "the window doesn't matter once talking");
  assert.equal(r.view().missed, false);
  r.release();
  assert.equal(ws.ends(), 1);
  ws.from({ t: "end", who: 1, reason: "end" });
  assert.equal(r.view().state, STATES.READY);
  assert.equal(r.view().missed, false);
  r.stop();
});

test("a missed turn: the service's end silence shows Missed your turn for 5 s, no sound, nothing sent", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { r, ws, tones, source } = yourTurn();
  ws.from({ t: "end", who: 1, reason: "silence" });
  const v = r.view();
  assert.equal(v.state, STATES.READY);
  assert.equal(v.missed, true);
  assert.equal(v.yourTurn, null);
  assert.equal(ws.ends(), 0, "nothing sent");
  assert.equal(source.starts, 0);
  assert.deepEqual(tones, ["in-line", "chirp-twice"], "no sound");
  ws.from({ t: "talking", who: 3 });
  assert.equal(r.view().state, STATES.LISTENING);
  t.mock.timers.tick(4999);
  assert.equal(r.view().missed, true);
  t.mock.timers.tick(1);
  assert.equal(r.view().missed, false);
  // A tap joins again at the back.
  r.press();
  assert.deepEqual(ws.floors().at(-1), { t: "floor", line: true });
  assert.equal(r.view().inLine, true);
  r.stop();
});

test("a missed turn by its own clock first: the same, nothing sent; the service's end then adds nothing", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { r, ws, tick } = yourTurn();
  tick(5000);
  t.mock.timers.tick(1000); // the Radio draws each second: the next draw finds the window gone
  assert.equal(r.view().state, STATES.READY);
  assert.equal(r.view().missed, true);
  assert.equal(r.view().yourTurn, null);
  assert.equal(ws.ends(), 0, "its own count running out sends nothing");
  t.mock.timers.tick(3000);
  ws.from({ t: "end", who: 1, reason: "silence" });
  assert.equal(ws.ends(), 0);
  assert.equal(r.view().missed, true);
  t.mock.timers.tick(2000);
  assert.equal(r.view().missed, false, "5 s from its own count, not again from the end");
  r.stop();
});

test("a service with no within: granted from the Line with the button up sends end at once, and Missed your turn", () => {
  const { r, ws, source, tones } = radio({ talking: 2 });
  r.press();
  r.release();
  ws.from({ t: "line", order: [1] });
  ws.from({ t: "end", who: 2, reason: "end" });
  ws.from({ t: "granted", limit: 60000 });
  assert.equal(ws.ends(), 1, "end at once, so the next is granted");
  assert.deepEqual(ws.frames(), []);
  assert.equal(source.starts, 0);
  assert.equal(r.view().missed, true);
  assert.equal(r.view().state, STATES.READY);
  assert.deepEqual(tones, ["in-line"], "no chirp");
  ws.from({ t: "end", who: 1, reason: "end" });
  assert.equal(r.view().missed, true);
  r.stop();
});

test("listeners: a Turn from the Line that ends with no Frame plays nothing", () => {
  const played = [];
  const sink = { frame: (f) => played.push(f), end: () => {} };
  const { r, ws } = radio({ talking: 2, sink });
  ws.from({ t: "line", order: [3] });
  ws.from({ t: "end", who: 2, reason: "end" });
  ws.from({ t: "talking", who: 3, limit: 60000 });
  assert.equal(r.view().state, STATES.LISTENING);
  assert.equal(r.view().talkerName, "Bob");
  ws.from({ t: "end", who: 3, reason: "silence" });
  assert.deepEqual(played, []);
  assert.equal(r.view().state, STATES.READY);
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
