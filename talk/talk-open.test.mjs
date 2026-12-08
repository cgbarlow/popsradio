// Who is open (RFC 0012, #651): talk.html reads `open` and `joined`'s `open`, and shows it.
// Only showing: talk.html going open itself is #653. Run: node --test talk/talk-open.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { Radio } from "./talk-radio.js";
import { memberLabel, readyLine, openNotice, OPEN_NOTICE_MS } from "./talk-open.js";
import { plain } from "./talk-names.js";
import * as open from "./talk-open.js";
// Going open (#652): the voice activity, with every vector in core/vectors/vad/, and the open
// state machine, case by case with core/test_open.c. They run here too, so this file tests all
// of talk-open.js; each also runs on its own.
import "./talk-vad.test.mjs";
import "./talk-open-state.test.mjs";

test("talk-open.js hands on the voice activity and the open state machine", () => {
  for (const name of ["Vad", "vadLevel", "VAD_STARTED", "VAD_ENDED", "OpenMachine", "OPEN_STATE", "OPEN_EV", "OPEN_ACT", "actions"])
    assert.ok(open[name] !== undefined, name);
  assert.equal(new open.OpenMachine().state, open.OPEN_STATE.CLOSED);
  assert.equal(new open.Vad().frame(new Int16Array(320)), null);
});

class FakeWS {
  static last = null;
  constructor() { this.protocol = ""; this.readyState = 0; this.sent = []; FakeWS.last = this; }
  send(d) { this.sent.push(d); }
  close() { this.readyState = 3; }
  open() { this.protocol = "overline.v1"; this.readyState = 1; this.onopen?.(); }
  from(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  drop() { this.readyState = 3; this.onclose?.({ code: 1006, reason: "" }); }
}

function joinedRadio(members, opts = {}) {
  const r = new Radio({ base: "http://x", token: "t", channel: "family", name: "Me", source: null, WebSocketImpl: FakeWS, ...opts });
  r.start();
  const ws = FakeWS.last;
  ws.open();
  ws.from({ t: "joined", v: 1, you: 1, members, talking: null });
  return { r, ws };
}

const openIds = (v) => v.members.filter((m) => m.open).map((m) => m.id);

test("joined: a Member with open true is open; one without it, or with anything but true, isn't", () => {
  const { r } = joinedRadio([{ id: 1, name: "Me" }, { id: 2, name: "Pop", open: true }, { id: 3, name: "Bob" }, { id: 4, name: "Ann", open: "yes" }]);
  assert.deepEqual(openIds(r.view()), [2]);
  assert.equal(r.view().members.find((m) => m.id === 3).open, false);
  r.stop();
});

test("open: who goes open and closed, and each change is told once, with the name", () => {
  const told = [];
  const { r, ws } = joinedRadio([{ id: 1, name: "Me" }, { id: 2, name: "Pop" }], { onOpen: (o) => told.push(o) });
  ws.from({ t: "open", who: 2, on: true });
  assert.deepEqual(openIds(r.view()), [2]);
  ws.from({ t: "open", who: 2, on: true }); // no change: nothing told
  ws.from({ t: "open", who: 2, on: false });
  assert.deepEqual(openIds(r.view()), []);
  assert.deepEqual(told, [{ who: 2, name: "Pop", on: true }, { who: 2, name: "Pop", on: false }]);
  r.stop();
});

test("open: a malformed one, or one for nobody on the Channel, is ignored", () => {
  const told = [];
  const { r, ws } = joinedRadio([{ id: 1, name: "Me" }, { id: 2, name: "Pop" }], { onOpen: (o) => told.push(o) });
  ws.from({ t: "open", who: 2, on: "true" });
  ws.from({ t: "open", who: "2", on: true });
  ws.from({ t: "open", who: 9, on: true });
  assert.deepEqual(openIds(r.view()), []);
  assert.deepEqual(told, []);
  r.stop();
});

test("our own open is marked but tells no notice (talk.html's own switch is #653)", () => {
  const told = [];
  const { r, ws } = joinedRadio([{ id: 1, name: "Me" }], { onOpen: (o) => told.push(o) });
  ws.from({ t: "open", who: 1, on: true });
  assert.deepEqual(openIds(r.view()), [1]);
  assert.deepEqual(told, []);
  r.stop();
});

test("a Member is never open when it comes on, nor after it leaves and comes back", () => {
  const { r, ws } = joinedRadio([{ id: 1, name: "Me" }, { id: 2, name: "Pop", open: true }]);
  ws.from({ t: "member", id: 2, present: false });
  ws.from({ t: "member", id: 2, present: true, name: "Pop" });
  assert.deepEqual(openIds(r.view()), []);
  r.stop();
});

test("off the Channel, nobody is shown open", () => {
  const { r, ws } = joinedRadio([{ id: 1, name: "Me" }, { id: 2, name: "Pop", open: true }]);
  ws.drop();
  assert.deepEqual(r.view().members, []);
  r.stop();
});

test("end with reason yield: the open Member's Turn gave way", () => {
  const { r, ws } = joinedRadio([{ id: 1, name: "Me" }, { id: 2, name: "Pop", open: true }]);
  ws.from({ t: "talking", who: 2 });
  ws.from({ t: "end", who: 2, reason: "yield" });
  assert.equal(plain(r.view().note), "Pop's open Turn gave way");
  r.stop();
});

test("the name beside a Member: \"Pop · OPEN\", the name in a <bdi>", () => {
  assert.deepEqual(memberLabel({ name: "Pop", open: true }), [{ name: "Pop" }, " · OPEN"]);
  assert.deepEqual(memberLabel({ name: "Pop" }), [{ name: "Pop" }]);
  assert.equal(plain(memberLabel({ name: "Me", you: true })), "Me (you)");
});

test("READY's line: who is open, ourselves left out, as core/members.c words it", () => {
  const m = (id, name, open, you = false) => ({ id, name, open, you });
  assert.equal(readyLine([m(1, "Me", false, true), m(2, "Pop", false)]), null);
  assert.deepEqual(readyLine([m(1, "Me", true, true), m(2, "Pop", true)]), [{ name: "Pop" }, " is open"]);
  assert.equal(plain(readyLine([m(2, "Pop", true), m(3, "Bob", true)])), "Pop and Bob are open");
  assert.equal(plain(readyLine([m(2, "Pop", true), m(3, "Bob", true), m(4, "Ann", true)])), "Pop and 2 more are open");
});

test("the 5 s notice: \"Pop opened the Channel\" or \"Pop closed the Channel\"", () => {
  assert.equal(OPEN_NOTICE_MS, 5000);
  assert.deepEqual(openNotice({ name: "Pop", on: true }), [{ name: "Pop" }, " opened the Channel"]);
  assert.equal(plain(openNotice({ name: "Pop", on: false })), "Pop closed the Channel");
});
