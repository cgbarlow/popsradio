// talk.html at OPEN on a Line up Channel (#726, RFC 0014): the Radio (talk-radio.js) against a
// fake WebSocket and a fake clock, hearing core/vectors/vad/'s recordings as its microphone. A tap
// while another talks joins the Line (`floor` with `line:true`), another leaves it (`end`); in the
// Line its voice sends no `floor`; pausing in it sends `end` before `open` off; its turn chirps
// twice, shows "Your turn: go ahead", and speech starts the Turn with no `floor`, or it's missed.
// Run: node --test talk/talk-open-line.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Radio, STATES } from "./talk-radio.js";
import { readFrame, PCM_BYTES } from "./talk-wire.js";
import { CHIRP_TWICE, CHIRP_TWICE_MS, CHIRP_TWICE_GAP_MS } from "./talk-tones.js";

const VECTORS = join(dirname(fileURLToPath(import.meta.url)), "..", "core", "vectors", "vad");

class FakeWS {
  static last = null;
  constructor(url, protocols) { this.url = url; this.protocols = protocols; this.protocol = ""; this.readyState = 0; this.sent = []; FakeWS.last = this; }
  send(d) { this.sent.push(typeof d === "string" ? JSON.parse(d) : readFrame(d.buffer)); }
  close(code) { this.closedWith = code ?? null; this.readyState = 3; }
  open(protocol = "overline.v1") { this.protocol = protocol; this.readyState = 1; this.onopen?.(); }
  from(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  controls(t) { return this.sent.filter((m) => m.t === t); }
  frames() { return this.sent.filter((m) => m.seq !== undefined); }
  /** The control messages sent since `from`, by type, in order. */
  since(from) { return this.sent.slice(from).filter((m) => m.t).map((m) => (m.t === "open" ? `open ${m.on}` : m.line ? "floor line" : m.t)); }
}

/** A 16 kHz mono WAV's data chunk, as codec 0 Frames of 640 bytes. */
function wavFrames(name) {
  const w = readFileSync(join(VECTORS, `${name}.wav`));
  for (let at = 12; at + 8 <= w.length;) {
    const id = w.toString("latin1", at, at + 4);
    const size = w.readUInt32LE(at + 4);
    if (id === "data") {
      const data = new Uint8Array(w.buffer, w.byteOffset + at + 8, size);
      const out = [];
      for (let f = 0; (f + 1) * PCM_BYTES <= data.length; f++) out.push(data.slice(f * PCM_BYTES, (f + 1) * PCM_BYTES));
      return out;
    }
    at += 8 + size + (size & 1);
  }
  throw new Error(`${name}.wav has no data`);
}

/**
 * A Radio on a Line up Channel as Member 1, with Pop (2) and Bob (3), open and listening, and
 * Pop talking: the moment a tap lines up.
 */
function openWhilePopTalks() {
  let ms = 1000;
  const said = [];
  const tones = [];
  const source = { push: null, start(p) { this.push = p; }, stop() { this.push = null; } };
  const r = new Radio({
    base: "http://x", token: "t", channel: "family", name: "Me", source, WebSocketImpl: FakeWS,
    clock: () => ms, onSay: (w) => said.push(w), onTone: (k) => tones.push(k),
  });
  r.start();
  const ws = FakeWS.last;
  ws.open();
  ws.from({ t: "joined", v: 1, you: 1, members: [{ id: 1, name: "Me" }, { id: 2, name: "Pop" }, { id: 3, name: "Bob" }], talking: null, turns: "line-up", line: [] });
  const pass = (n) => { for (const end = ms + n; ms < end;) { ms += 100; r.openTick(); } };
  const hear = (frames) => { for (const f of frames) { ms += 20; source.push?.(f); if (ms % 100 === 0) r.openTick(); } };
  const tap = () => { r.press(); pass(200); r.release(); };
  r.setOpen(true);
  ws.from({ t: "open", who: 1, on: true });
  r.played();
  pass(400);
  ws.from({ t: "talking", who: 2, limit: 60000 });
  assert.equal(r.view().state, STATES.LISTENING);
  const tick = (n) => { ms += n; r.openTick(); }; // n ms on, to the ms
  return { r, ws, source, said, tones, pass, tick, hear, tap, now: () => ms };
}

/** ... and tapped into the Line, first in it. */
function inTheLine() {
  const s = openWhilePopTalks();
  s.tap();
  s.ws.from({ t: "line", order: [1] });
  return s;
}

/** ... and Pop ends: its turn, two chirps, then hearing once they've played. */
function yourTurn() {
  const s = inTheLine();
  s.ws.from({ t: "end", who: 2, reason: "end" });
  s.ws.from({ t: "granted", limit: 30000, within: 5000 });
  s.ws.from({ t: "line", order: [] });
  return s;
}

test("the two chirps are the chirp, a 120 ms gap, the chirp: Sounds.chirpTwice()", () => {
  const [first, second] = CHIRP_TWICE;
  assert.equal(CHIRP_TWICE.length, 2);
  assert.equal(first.at, 0);
  assert.equal(second.at - (first.at + first.ms), 120, "a 120 ms gap");
  assert.equal(CHIRP_TWICE_GAP_MS, 120);
  assert.equal(second.ms, first.ms, "the same chirp twice");
  assert.equal(CHIRP_TWICE_MS, second.at + second.ms, "it plays to the second chirp's end");
});

test("your turn: the microphone stays shut until 300 ms after the second chirp ends", (t) => {
  const { r, source, tick, tones } = yourTurn();
  t.after(() => r.stop());
  assert.deepEqual(tones, ["in-line", "chirp-twice"]);
  // As talk.js's lineTone(): played() once the chirps have played, CHIRP_TWICE_MS on.
  tick(CHIRP_TWICE_MS);
  assert.equal(source.push, null, "deaf while the chirps play");
  r.played();
  tick(299);
  assert.equal(source.push, null, "deaf 299 ms after the second chirp");
  tick(1);
  assert.ok(source.push, "hears 300 ms after the second chirp ends");
});

test("a tap while Pop talks joins the Line on the release: floor line:true, IN LINE, one soft tick", (t) => {
  const { r, ws, tones, source, pass } = openWhilePopTalks();
  t.after(() => r.stop());
  const from = ws.sent.length;
  r.press();
  pass(200);
  assert.deepEqual(ws.since(from), [], "nothing on the press");
  r.release();
  assert.deepEqual(ws.since(from), ["floor line"]);
  assert.equal(r.view().inLine, true, "IN LINE, Tap to leave");
  assert.equal(r.view().hint, null, "no hint: the tap did something");
  ws.from({ t: "line", order: [1] });
  assert.deepEqual(tones, ["in-line"]);
  assert.equal(r.view().place, 1, "You're next");
  assert.equal(r.view().state, STATES.LISTENING, "LISTENING stays, with Pop's name");
  assert.equal(r.view().talkerName, "Pop");
  ws.from({ t: "line", order: [3, 1] });
  assert.deepEqual(tones, ["in-line"], "the tick once");
  assert.equal(r.view().place, 2);
  assert.equal(ws.frames().length, 0, "captures nothing");
  assert.equal(source.push, null, "deaf while Pop plays");
});

test("another tap leaves the Line: end, quietly; then the voice is its own again", (t) => {
  const { r, ws, tones, tap, pass, hear } = inTheLine();
  t.after(() => r.stop());
  const from = ws.sent.length;
  tap();
  assert.deepEqual(ws.since(from), ["end"]);
  assert.equal(r.view().inLine, false);
  ws.from({ t: "line", order: [] });
  assert.equal(r.view().place, 0);
  assert.deepEqual(tones, ["in-line"]);
  // Pop ends; the Floor is free, and its voice asks for it.
  ws.from({ t: "end", who: 2, reason: "end" });
  r.played();
  pass(400);
  hear(wavFrames("speech").slice(0, 43));
  assert.deepEqual(ws.since(from), ["end", "floor"], "a voice floor, never line:true");
});

test("in the Line, its voice sends no floor", (t) => {
  const { r, ws, pass, hear } = openWhilePopTalks();
  t.after(() => r.stop());
  r.press();
  r.release();
  ws.from({ t: "line", order: [3, 1] }); // 2nd: Bob is granted next
  ws.from({ t: "end", who: 2, reason: "end" });
  r.played();
  pass(400);
  const from = ws.sent.length;
  hear(wavFrames("speech"));
  assert.deepEqual(ws.since(from), [], "no floor, no end");
  assert.equal(ws.frames().length, 0, "no Frames");
  assert.equal(r.view().inLine, true);
});

test("a 3 s hold in the Line pauses: end, then open off", (t) => {
  const { r, ws, pass } = inTheLine();
  t.after(() => r.stop());
  const from = ws.sent.length;
  r.press();
  pass(3000);
  r.release();
  assert.deepEqual(ws.since(from), ["end", "open false"]);
  assert.equal(r.view().state, STATES.LISTENING, "Pop still talks");
  assert.equal(r.view().open.paused, true);
  assert.equal(r.view().inLine, false);
  ws.from({ t: "line", order: [] });
  assert.equal(r.view().place, 0);
});

test("a hold never lines up first: 3 s while Pop talks pauses, sending no floor", (t) => {
  const { r, ws, pass } = openWhilePopTalks();
  t.after(() => r.stop());
  const from = ws.sent.length;
  r.press();
  pass(3000);
  r.release();
  assert.deepEqual(ws.since(from), ["open false"]);
});

test("your turn: two chirps, TALKING with \"Your turn: go ahead\" and the seconds; speech starts the Turn, no floor", (t) => {
  const { r, ws, tones, source, pass, hear } = yourTurn();
  t.after(() => r.stop());
  assert.deepEqual(tones, ["in-line", "chirp-twice"]);
  assert.equal(r.view().state, STATES.TALKING);
  assert.equal(r.view().yourTurn, 5);
  assert.equal(r.view().inLine, false);
  assert.equal(source.push, null, "deaf while the chirps play");
  const from = ws.sent.length;
  r.played(); // the chirps have played
  pass(200);
  assert.equal(source.push, null, "and 300 ms after");
  pass(200);
  assert.ok(source.push, "then it hears");
  assert.equal(r.view().yourTurn, 5, "all within the 5 s");
  const speech = wavFrames("speech"); // speech.json: starts on Frame 42 with 15 of Pre-roll, ends on 136
  hear(speech.slice(0, 50));
  const frames = ws.frames();
  assert.equal(frames.length, 50 - 28, "the ring from Frame 28, then live");
  assert.deepEqual(frames.map((f) => f.seq), [...Array(22).keys()], "from seq 0");
  assert.deepEqual([...frames[0].audio], [...speech[28]]);
  assert.deepEqual(ws.since(from), [], "no floor: the Floor is its own");
  assert.equal(r.view().state, STATES.TALKING);
  assert.equal(r.view().yourTurn, null, "the hint goes");
  hear(speech.slice(50, 137));
  assert.deepEqual(ws.since(from), ["end"], "it ends as any open Turn");
  ws.from({ t: "end", who: 1, reason: "end" });
  assert.equal(r.view().missed, false);
});

test("your turn missed: the service's end, silence, shows \"Missed your turn\" and sends nothing", (t) => {
  const { r, ws, pass } = yourTurn();
  t.after(() => r.stop());
  r.played();
  const from = ws.sent.length;
  pass(4000);
  ws.from({ t: "end", who: 1, reason: "silence" });
  assert.equal(r.view().missed, true);
  assert.equal(r.view().yourTurn, null);
  assert.equal(r.view().state, STATES.READY);
  assert.deepEqual(ws.since(from), []);
  assert.equal(ws.frames().length, 0);
});

test("your turn missed by its own count first: Missed, and the service's end after changes nothing", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); // the window's timer, with the fake clock
  const { r, ws, pass } = yourTurn();
  t.after(() => r.stop());
  r.played();
  const from = ws.sent.length;
  pass(5100);
  t.mock.timers.tick(5100);
  assert.equal(r.view().missed, true);
  assert.equal(r.view().state, STATES.READY);
  ws.from({ t: "end", who: 1, reason: "silence" });
  assert.equal(r.view().missed, true);
  assert.deepEqual(ws.since(from), [], "the service's deadline is the rule: nothing sent");
});

test("a tap in its turn gives it up: end, and no Missed", (t) => {
  const { r, ws, tap } = yourTurn();
  t.after(() => r.stop());
  const from = ws.sent.length;
  tap();
  assert.deepEqual(ws.since(from), ["end"]);
  ws.from({ t: "end", who: 1, reason: "end" });
  assert.equal(r.view().missed, false);
  assert.equal(r.view().state, STATES.READY);
});

test("granted from the Line by a service with no within: end at once, and Missed", (t) => {
  const { r, ws } = inTheLine();
  t.after(() => r.stop());
  ws.from({ t: "end", who: 2, reason: "end" });
  const from = ws.sent.length;
  ws.from({ t: "granted", limit: 30000 });
  assert.deepEqual(ws.since(from), ["end"]);
  assert.equal(r.view().missed, true);
});

test("a tap's floor denied (a full Line): WAIT for 3 s, out of the Line", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { r, ws } = openWhilePopTalks();
  t.after(() => r.stop());
  r.press();
  r.release();
  ws.from({ t: "denied", who: 2 });
  assert.equal(r.view().state, STATES.WAIT);
  assert.equal(r.view().inLine, false);
  t.mock.timers.tick(2900);
  assert.equal(r.view().state, STATES.WAIT);
  t.mock.timers.tick(200);
  assert.equal(r.view().state, STATES.LISTENING);
});

test("on Break in, or with nobody talking, a tap only shows \"Just talk. Hold for 3 seconds to pause\"", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { r, ws, said, tap, pass } = openWhilePopTalks();
  t.after(() => r.stop());
  ws.from({ t: "end", who: 2, reason: "end" });
  r.played();
  pass(400);
  const from = ws.sent.length;
  const words = said.length;
  tap();
  assert.equal(r.view().hint, "Just talk. Hold for 3 seconds to pause");
  assert.deepEqual(ws.since(from), []);
  assert.equal(said.length, words, "no sound");
  t.mock.timers.tick(2900);
  assert.equal(r.view().hint, "Just talk. Hold for 3 seconds to pause", "still up at 2.9 s");
  t.mock.timers.tick(200);
  assert.equal(r.view().hint, null, "gone after 3 s");
  ws.from({ t: "turns", mode: "break-in" });
  ws.from({ t: "talking", who: 2 });
  tap();
  assert.equal(r.view().hint, "Just talk. Hold for 3 seconds to pause");
  assert.deepEqual(ws.since(from), [], "no Line on Break in");
});
