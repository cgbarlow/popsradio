// talk.html going open (#653, RFC 0012): the Radio (talk-radio.js) with the PUSH / OPEN switch,
// against a fake WebSocket and a fake clock, hearing core/vectors/vad/'s recordings as its
// microphone. Nothing is sent while open and quiet; speech is one open Turn, Pre-roll first;
// a 3 s hold of the talk button pauses and carries on (#726); 10 quiet minutes pause it; leaving
// the screen closes it. The tap and the Line while open are in talk-open-line.test.mjs.
// Run: node --test talk/talk-open-turns.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Radio, STATES, OPEN_WORDS } from "./talk-radio.js";
import { readFrame, PCM_BYTES } from "./talk-wire.js";
import { OpenSwitch } from "./talk-open.js";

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
const quiet = () => new Uint8Array(PCM_BYTES);

/** A Radio on the Channel "family" as Member 1, with Pop as Member 2, on a fake clock. */
function openRadio() {
  let ms = 1000;
  const said = [];
  const source = { push: null, starts: 0, start(p) { this.push = p; this.starts++; }, stop() { this.push = null; } };
  const r = new Radio({
    base: "http://x", token: "t", channel: "family", name: "Me", source, WebSocketImpl: FakeWS,
    clock: () => ms, onSay: (w) => said.push(w),
  });
  r.start();
  const ws = FakeWS.last;
  ws.open();
  ws.from({ t: "joined", v: 1, you: 1, members: [{ id: 1, name: "Me" }, { id: 2, name: "Pop" }], talking: null });
  /** Moves the clock on, ticking every 100 ms as the Radio's timer does. */
  const pass = (n) => { for (const end = ms + n; ms < end;) { ms += 100; r.openTick(); } };
  /** Hears Frames, 20 ms each. */
  const hear = (frames) => { for (const f of frames) { ms += 20; source.push?.(f); if (ms % 100 === 0) r.openTick(); } };
  /** Switched to OPEN, the receipt back, the words said: listening. */
  const goOpen = () => {
    r.setOpen(true);
    ws.from({ t: "open", who: 1, on: true });
    r.played();
    pass(400);
  };
  return { r, ws, source, said, pass, hear, goOpen, now: () => ms };
}

test("switching to OPEN sends open, shows the band, and listens only after the receipt", (t) => {
  const { r, ws, source, said, pass } = openRadio();
  t.after(() => r.stop());
  r.setOpen(true);
  assert.deepEqual(ws.controls("open"), [{ t: "open", on: true }]);
  assert.equal(r.view().open.showing, true, "the band shows at once");
  assert.equal(r.view().open.on, true);
  assert.equal(source.push, null, "nothing heard before the receipt");
  ws.from({ t: "open", who: 1, on: true });
  assert.deepEqual(said, [OPEN_WORDS.open("family")]);
  assert.equal(said[0], "Channel open to family. Everyone on this channel can hear you");
  assert.equal(r.view().note, said[0], "and on screen");
  assert.equal(source.push, null, "nor while the words are said");
  r.played();
  pass(200);
  assert.equal(source.push, null, "nor 300 ms after");
  pass(200);
  assert.ok(source.push, "then it hears");
  assert.equal(r.view().state, STATES.READY);
});

test("open and quiet, nothing is sent: no floor and no Frames", (t) => {
  const { r, ws, hear, goOpen, pass } = openRadio();
  t.after(() => r.stop());
  goOpen();
  const before = ws.sent.length;
  hear(wavFrames("silence"));
  hear(Array.from({ length: 500 }, quiet)); // 10 s more
  pass(60_000);
  assert.equal(ws.sent.length, before, `sent ${JSON.stringify(ws.sent.slice(before))}`);
});

for (const name of ["cough", "television"]) {
  test(`${name}.wav is not an open Turn`, (t) => {
    const { r, ws, hear, goOpen } = openRadio();
    t.after(() => r.stop());
    goOpen();
    hear(wavFrames(name));
    assert.equal(ws.controls("floor").length, 0);
    assert.equal(ws.frames().length, 0);
  });
}

test("speech is one open Turn: floor, the Pre-roll from seq 0, the Frames, end", (t) => {
  const { r, ws, hear, goOpen, said } = openRadio();
  t.after(() => r.stop());
  goOpen();
  const speech = wavFrames("speech"); // speech.json: starts on Frame 42 with 15 of Pre-roll, ends on 136
  hear(speech.slice(0, 43));
  assert.equal(ws.controls("floor").length, 1, "floor on Frame 42");
  assert.equal(ws.frames().length, 0, "nothing before granted");
  hear(speech.slice(43, 45)); // captured while asking
  ws.from({ t: "granted" });
  const pre = ws.frames();
  assert.equal(pre.length, 17, "the 15 Frames of the ring, then the 2 asked meanwhile");
  assert.deepEqual(pre.map((f) => f.seq), [...Array(17).keys()]);
  assert.deepEqual([...pre[0].audio], [...speech[28]], "Frame 28 first");
  assert.equal(r.view().state, STATES.TALKING, "TALKING, in red");
  hear(speech.slice(45, 137));
  assert.equal(ws.controls("end").length, 1, "end on Frame 136");
  const frames = ws.frames();
  assert.equal(frames.length, 136 - 28 + 1);
  assert.deepEqual([...frames.at(-1).audio], [...speech[136]], "Frame 136 last");
  assert.ok(ws.sent.indexOf(ws.controls("end")[0]) > ws.sent.indexOf(frames.at(-1)), "end after the last Frame");
  hear(speech.slice(137));
  assert.equal(ws.frames().length, frames.length, "nothing after end");
  ws.from({ t: "end", who: 1, reason: "end" });
  assert.equal(r.view().state, STATES.READY);
  assert.equal(said.length, 1, "no chirp, nothing said");
});

test("denied, the Pre-roll goes nowhere and it listens again", (t) => {
  const { r, ws, hear, goOpen } = openRadio();
  t.after(() => r.stop());
  goOpen();
  const speech = wavFrames("speech");
  hear(speech.slice(0, 50));
  ws.from({ t: "denied", who: 2 });
  hear(speech.slice(50));
  assert.equal(ws.frames().length, 0);
  assert.equal(ws.controls("end").length, 0);
});

test("a press on another Radio yields the open Turn: no more Frames, no end of ours, LISTENING", (t) => {
  const { r, ws, hear, goOpen, said } = openRadio();
  t.after(() => r.stop());
  goOpen();
  const speech = wavFrames("speech");
  hear(speech.slice(0, 43));
  ws.from({ t: "granted" });
  hear(speech.slice(43, 70));
  const sent = ws.frames().length;
  ws.from({ t: "end", who: 1, reason: "yield" });
  ws.from({ t: "talking", who: 2 });
  hear(speech.slice(70));
  assert.equal(ws.frames().length, sent, "no Frame after the yield");
  assert.equal(ws.controls("end").length, 0, "the service ended it");
  assert.equal(r.view().state, STATES.LISTENING);
  assert.equal(r.view().talkerName, "Pop");
  assert.equal(said.length, 1, "nothing said or played for the yield");
  assert.equal(r.view().open.showing, true, "still open");
});

test("a 3 s hold of the talk button pauses, and another carries on (RFC 0014)", (t) => {
  const { r, ws, said, source, goOpen, pass } = openRadio();
  t.after(() => r.stop());
  goOpen();
  r.press();
  assert.equal(r.view().open.holding, true, "the bar fills");
  pass(1500);
  assert.equal(r.view().open.hold, 1500);
  assert.equal(ws.controls("open").length, 1, "nothing at 1.5 s");
  pass(1500);
  assert.deepEqual(ws.controls("open").at(-1), { t: "open", on: false }, "at 3 s, before the release");
  assert.equal(r.view().open.holding, false);
  assert.equal(r.view().state, STATES.PAUSED);
  r.release();
  assert.equal(r.view().open.showing, false, "no band while paused");
  assert.equal(r.view().open.on, true, "the switch stays at OPEN");
  assert.equal(said.at(-1), "Paused. Hold for 3 seconds to carry on");
  assert.equal(r.view().note, "Paused. Hold for 3 seconds to carry on");
  assert.equal(source.push, null, "the microphone is off");
  assert.equal(ws.controls("floor").length, 0, "the button sends no Turn");
  // A tap while paused only shows the words.
  r.press();
  r.release();
  assert.equal(r.view().hint, "Paused. Hold for 3 seconds to carry on");
  assert.equal(ws.controls("open").length, 2);
  r.press();
  pass(3000);
  r.release();
  assert.deepEqual(ws.controls("open").at(-1), { t: "open", on: true }, "carried on");
  assert.equal(r.view().open.showing, true);
});

test("let go at 2.9 s: no pause, and the tap's hint for 3 s, said nowhere", (t) => {
  const { r, ws, said, goOpen, pass } = openRadio();
  t.after(() => r.stop());
  goOpen();
  const words = said.length;
  r.press();
  pass(2900);
  r.release();
  assert.equal(ws.controls("open").length, 1, "still open");
  assert.equal(r.view().open.paused, false);
  assert.equal(r.view().hint, "Just talk. Hold for 3 seconds to pause");
  assert.equal(said.length, words, "no sound");
  pass(1000);
  assert.equal(ws.controls("open").length, 1, "nothing at 3 s either");
});

test("10 minutes with no Turn pauses it", (t) => {
  const { r, ws, said, goOpen, pass } = openRadio();
  t.after(() => r.stop());
  goOpen();
  pass(9 * 60_000);
  assert.equal(r.view().open.paused, false);
  pass(60_000);
  assert.equal(r.view().open.paused, true);
  assert.deepEqual(ws.controls("open").at(-1), { t: "open", on: false });
  assert.equal(said.at(-1), OPEN_WORDS.paused);
  pass(60 * 60_000);
  assert.equal(ws.controls("open").length, 2, "and does not reopen by itself");
});

test("back to PUSH sends open off and says Channel closed", (t) => {
  const { r, ws, said, source, goOpen } = openRadio();
  t.after(() => r.stop());
  goOpen();
  r.setOpen(false);
  assert.deepEqual(ws.controls("open").at(-1), { t: "open", on: false });
  assert.equal(said.at(-1), "Channel closed");
  assert.equal(source.push, null);
  assert.equal(r.view().open.showing, false);
  assert.equal(r.view().open.on, false);
});

test("no receipt in 5 s: back to PUSH, and it says so", (t) => {
  const { r, ws, said, pass } = openRadio();
  t.after(() => r.stop());
  r.setOpen(true);
  pass(4900);
  assert.equal(r.view().open.showing, true);
  pass(200);
  assert.equal(said.at(-1), "This Channel can't go open yet");
  assert.equal(r.view().open.on, false, "back to PUSH");
  assert.equal(r.view().open.showing, false);
  assert.deepEqual(ws.controls("open").at(-1), { t: "open", on: false });
});

test("another Member's Turn is not heard as speech, nor 300 ms after it played", (t) => {
  const { r, ws, source, hear, goOpen, pass } = openRadio();
  t.after(() => r.stop());
  goOpen();
  ws.from({ t: "talking", who: 2 });
  assert.equal(source.push, null, "deaf while it plays");
  hear(wavFrames("speech"));
  ws.from({ t: "end", who: 2, reason: "end" });
  assert.equal(source.push, null, "deaf until it has played out");
  r.played();
  pass(200);
  assert.equal(source.push, null);
  pass(200);
  assert.ok(source.push);
  assert.equal(ws.controls("floor").length, 0);
});

test("the page's switch: leaving the screen (a hidden tab) closes it, and it doesn't reopen", () => {
  const calls = [];
  const radio = { view: () => ({ open: { on: true } }), setOpen: (on) => calls.push(on) };
  const sw = new OpenSwitch({ radio: () => radio });
  sw.hidden(false);
  assert.deepEqual(calls, [], "shown: nothing");
  sw.hidden(true);
  assert.deepEqual(calls, [false], "hidden: back to PUSH");
  radio.view = () => ({ open: { on: false } });
  sw.hidden(false);
  sw.hidden(true);
  assert.deepEqual(calls, [false], "nothing reopens it");
});

test("the page's switch asks for the microphone first, and stays at PUSH without one", async () => {
  const calls = [];
  const radio = { source: null, view: () => ({ open: { on: false } }), setOpen: (on) => calls.push(on) };
  const said = [];
  const noMic = { source: null, problem: "No microphone (NotAllowedError), so you can only listen", start: async () => null };
  await new OpenSwitch({ radio: () => radio, mic: noMic, say: (w) => said.push(w) }).flip();
  assert.deepEqual(calls, []);
  assert.equal(said.at(-1), noMic.problem);
  const src = {};
  const mic = { source: null, start: async () => src };
  await new OpenSwitch({ radio: () => radio, mic, say: () => {} }).flip();
  assert.deepEqual(calls, [true]);
  assert.equal(radio.source, src, "the Radio gets the microphone");
  radio.view = () => ({ open: { on: true } });
  await new OpenSwitch({ radio: () => radio, mic, say: () => {} }).flip();
  assert.deepEqual(calls, [true, false], "flipped back: PUSH");
});

test("the talk button's words: HOLD 3 S TO PAUSE while open, HOLD 3 S TO CARRY ON while paused", async () => {
  const { talkWords } = await import("./talk-open.js");
  assert.equal(talkWords({ on: false }), "HOLD TO TALK");
  assert.equal(talkWords({ on: true, showing: true, paused: false }), "HOLD 3 S TO PAUSE");
  assert.equal(talkWords({ on: true, showing: false, paused: true }), "HOLD 3 S TO CARRY ON");
});
