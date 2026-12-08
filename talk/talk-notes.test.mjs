// Notes on the browser Radio (#604, RFC 0011; docs/protocol.md "Notes" and
// docs/client-behaviour.md "Notes"): the service's `note` message, a kept Note in a list,
// each placed by `at` among the Transcripts, its row's words, and when the notice tone plays.
// Showing only: writing and sending a Note is #605.   node --test talk/talk-notes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeLines, who } from "./talk-log.js";
import { keptList } from "./talk-transcript.js";
import { Radio, STATES } from "./talk-radio.js";
import { plain } from "./talk-names.js";

const behaviour = readFileSync(new URL("../docs/client-behaviour.md", import.meta.url), "utf8");
const notesSection = behaviour.slice(behaviour.indexOf("## Notes")).split("\n## ")[0];

test("keptList keeps a Note's `\"note\":true`, and a Note has no spurt", () => {
  // The spec's own example (protocol, "Keeping Notes").
  const list = [
    { who: 1, name: "Alice", spurt: 12, text: "Lunch is at noon", at: 1764792000000 },
    { who: 3, name: "Bob", text: "On my way", at: 1764792060000, note: true },
  ];
  assert.deepEqual(keptList(list), [
    { who: 1, spurt: 12, name: "Alice", text: "Lunch is at noon", at: 1764792000000 },
    { who: 3, name: "Bob", text: "On my way", at: 1764792060000, note: true },
  ]);
});

test("keptList: only `true` makes a Note, and a Note without words or a time is dropped", () => {
  const list = [
    { who: 3, name: "Bob", text: "Not a Note", at: 1, note: "yes" },
    { who: 3, name: "Bob", at: 2, note: true }, // a Private Channel's kept Note has no words
    { who: 3, name: "Bob", text: "No time", note: true },
  ];
  assert.deepEqual(keptList(list), [{ who: 3, spurt: undefined, name: "Bob", text: "Not a Note", at: 1 }]);
});

test("a Note is placed by `at` among the Transcripts, not by when it arrived", () => {
  // A Note sent while a Turn's Transcript is still being made arrives first but sorts after it.
  let lines = mergeLines([], keptList([{ who: 1, name: "Alice", spurt: 1, text: "Morning", at: 100 }]));
  lines = mergeLines(lines, [{ name: "Bob", text: "On my way", at: 300, note: true }]);
  lines = mergeLines(lines, [{ name: "Alice", text: "Lunch is at noon", at: 200 }]);
  assert.deepEqual(lines.map((l) => [l.at, !!l.note]), [[300, true], [200, false], [100, false]]);
});

test("the list shown live is the list got on joining again", () => {
  const live = [
    { name: "Alice", text: "Morning", at: 100 },
    { name: "Bob", text: "On my way", at: 300, note: true },
    { name: "Alice", text: "Lunch is at noon", at: 200 },
  ].reduce((shown, l) => mergeLines(shown, [l]), []);
  const joined = mergeLines([], keptList([
    { who: 1, name: "Alice", spurt: 1, text: "Morning", at: 100 },
    { who: 1, name: "Alice", spurt: 2, text: "Lunch is at noon", at: 200 },
    { who: 3, name: "Bob", text: "On my way", at: 300, note: true },
  ]));
  assert.deepEqual(live.map((l) => [l.at, !!l.note]), joined.map((l) => [l.at, !!l.note]));
});

test(`a Note's row is "✎ Bob", as the doc says, and a Transcript's has no pencil`, () => {
  assert.match(notesSection, /"✎ Bob: On my way"/);
  assert.equal(plain(who({ name: "Bob", note: true })), "✎ Bob");
  assert.equal(plain(who({ name: "Bob", note: true, you: true })), "✎ Bob (you)");
  assert.equal(plain(who({ name: "Bob" })), "Bob");
});

test("a Note's text is a name-safe part, never markup", () => {
  // who() hands the name as { name } so the page puts it in a <bdi> with textContent.
  const parts = who({ name: "<b>Bob</b>", note: true });
  assert.ok(parts.some((p) => typeof p === "object" && p.name === "<b>Bob</b>"));
});

// ---- The Radio's side: the `note` message ----

class FakeWS {
  static last = null;
  constructor() { this.readyState = 1; this.protocol = "overline.v1"; this.sent = []; FakeWS.last = this; }
  send(m) { this.sent.push(m); }
  close() { this.readyState = 3; }
  from(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
}

function fakeRadio() {
  const notes = [];
  const r = new Radio({ base: "http://x", token: "t", channel: "c", name: "Me", source: null, WebSocketImpl: FakeWS, onNote: (n) => notes.push(n) });
  r.start();
  const ws = FakeWS.last;
  ws.onopen?.();
  ws.from({ t: "joined", v: 1, you: 1, members: [{ id: 1, name: "Me" }, { id: 3, name: "Bob" }], talking: null });
  return { r, ws, notes };
}

test("the Radio hands on the service's `note`, the spec's example, as a Note", () => {
  const { r, ws, notes } = fakeRadio();
  assert.equal(r.view().state, STATES.READY);
  ws.from({ t: "note", who: 3, name: "Bob", text: "On my way", at: 1764792060000 });
  assert.deepEqual(notes, [{ who: 3, name: "Bob", text: "On my way", at: 1764792060000, note: true, you: false, tone: true }]);
  r.stop();
});

test("its own Note plays nothing", () => {
  const { r, ws, notes } = fakeRadio();
  ws.from({ t: "note", who: 1, name: "Me", text: "Coming", at: 5 });
  assert.equal(notes[0].you, true);
  assert.equal(notes[0].tone, false);
  r.stop();
});

test("a Note while hearing a Turn only shows: no tone", () => {
  const { r, ws, notes } = fakeRadio();
  ws.from({ t: "talking", who: 3 });
  assert.equal(r.view().state, STATES.LISTENING);
  ws.from({ t: "note", who: 3, name: "Bob", text: "Can you hear me", at: 6 });
  assert.equal(notes[0].tone, false);
  r.stop();
});

test("a `note` with no name takes the Member's; one without words or a time is ignored", () => {
  const { r, ws, notes } = fakeRadio();
  ws.from({ t: "note", who: 3, text: "Hi", at: 7 });
  ws.from({ t: "note", who: 3, name: "Bob", at: 8 });
  ws.from({ t: "note", who: 3, name: "Bob", text: "No time" });
  ws.from({ t: "note", name: "Bob", text: "No sender", at: 9 });
  assert.deepEqual(notes.map((n) => [n.name, n.text, n.at]), [["Bob", "Hi", 7]]);
  r.stop();
});
