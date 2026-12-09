// The note under the state word when a Turn ends. Run: node --test talk/talk-end-note.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { endNote } from "./talk-radio.js";
import { plain } from "./talk-names.js";

test("someone else's Turn: a let-go just says they finished", () => {
  assert.equal(plain(endNote("R1 B", "end")), "R1 B finished");
});

test("someone else's Turn ended by the service says why, in words", () => {
  assert.equal(plain(endNote("R1 B", "silence")), "R1 B's Turn ended: 1.5 s of quiet");
  assert.equal(plain(endNote("R1 B", "limit")), "R1 B's Turn ended: 60 s is the most");
  assert.equal(plain(endNote("R1 B", "left")), "R1 B dropped off");
});

test("a reason we don't know still reads as a sentence", () => {
  assert.equal(plain(endNote("R1 B", "something-new")), "R1 B's Turn ended");
  assert.equal(plain(endNote(undefined, "end")), "Turn finished");
});

test("our own Turn, ended by the service while held, says why and what to do", () => {
  assert.equal(endNote(null, "silence", { yours: true }), "Your Turn ended: 1.5 s of quiet. Let go and press again");
  assert.equal(endNote(null, "limit", { yours: true }), "Your Turn ended: 60 s is the most. Let go and press again");
});

test("an open Turn that gave way to a press says so (RFC 0012, #651)", () => {
  assert.equal(plain(endNote("Pop", "yield")), "Pop's open Turn gave way");
  assert.deepEqual(endNote("Pop", "yield"), [{ name: "Pop" }, "'s open Turn gave way"]);
  assert.equal(plain(endNote(undefined, "yield")), "The open Turn gave way");
});

test("a Turn from the Line that never started (silence, no Frame) says they missed their turn (#725)", () => {
  // It waited 5 s for a first Frame, not 1.5 s of quiet.
  assert.equal(plain(endNote("Pop", "silence", { noFrame: true })), "Pop missed their turn");
  assert.deepEqual(endNote("Pop", "silence", { noFrame: true }), [{ name: "Pop" }, " missed their turn"]);
  assert.equal(plain(endNote(undefined, "silence", { noFrame: true })), "A turn was missed");
  // Any other end, with no Frame or not, reads as before.
  assert.equal(plain(endNote("Pop", "silence", { noFrame: false })), "Pop's Turn ended: 1.5 s of quiet");
  assert.equal(plain(endNote("Pop", "end", { noFrame: true })), "Pop finished");
});

test("a listener words another's end by whether any of its Frames came", async (t) => {
  const { Radio } = await import("./talk-radio.js");
  const { writeFrame } = await import("./talk-wire.js");
  class FakeWS {
    static last = null;
    constructor() { this.readyState = 0; this.protocol = ""; FakeWS.last = this; }
    send() {}
    close() { this.readyState = 3; }
  }
  const r = new Radio({ base: "http://x", token: "t", channel: "family", name: "Me", source: null, WebSocketImpl: FakeWS });
  t.after(() => r.stop());
  r.start();
  const ws = FakeWS.last;
  ws.protocol = "overline.v1";
  ws.readyState = 1;
  ws.onopen();
  const from = (m) => ws.onmessage({ data: JSON.stringify(m) });
  from({ t: "joined", v: 1, you: 1, members: [{ id: 1, name: "Me" }, { id: 2, name: "Pop" }], talking: null, turns: "line-up" });
  // Pop's turn from the Line: `talking`, then `end` with `silence` and no Frame between.
  from({ t: "talking", who: 2 });
  from({ t: "end", who: 2, reason: "silence" });
  assert.equal(plain(r.view().note), "Pop missed their turn");
  // A Turn that sent Frames and then went quiet: 1.5 s of quiet, as ever.
  from({ t: "talking", who: 2 });
  ws.onmessage({ data: writeFrame({ sender: 2, spurt: 0, seq: 0 }).buffer });
  from({ t: "end", who: 2, reason: "silence" });
  assert.equal(plain(r.view().note), "Pop's Turn ended: 1.5 s of quiet");
});

test("the Talker's name is a name, for the page to draw in a <bdi> (#559)", () => {
  assert.deepEqual(endNote("R1 B", "end"), [{ name: "R1 B" }, " finished"]);
  assert.deepEqual(endNote(null, "left"), ["Turn", " dropped off"]);
});
