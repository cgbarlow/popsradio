// Writing and sending a Note on the browser Radio (#605, RFC 0011; docs/protocol.md "Notes",
// docs/client-behaviour.md "Notes"): one line as the service makes it, 500 characters, the
// countdown, the receipt, "Not sent" after 5 s, and sending again.
//   node --test talk/talk-outbox.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NoteOutbox, fold, left, countdown, maySend, SENDING, NOT_SENT, MOST, RECEIPT_MS, A_MINUTE } from "./talk-outbox.js";
import { Radio } from "./talk-radio.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const protocol = read("../docs/protocol.md");
const behaviour = read("../docs/client-behaviour.md");
const notesSection = behaviour.slice(behaviour.indexOf("## Notes")).split("\n## ")[0];

// ---- Folding: one line, as the service makes it ----

/** The service's own folding, as service/src/channel.ts onNote() writes it. */
function serviceFold() {
  const src = read("../service/src/channel.ts");
  const body = src.slice(src.indexOf("private async onNote("));
  const m = /const text = raw(\.replace\(\/\\s\+\/g, " "\)\.trim\(\));/.exec(body);
  assert.ok(m, "the service still folds a Note with raw.replace(/\\s+/g, \" \").trim()");
  return (raw) => raw.replace(/\s+/g, " ").trim();
}

test("a Note is made one line as the service makes it", () => {
  const service = serviceFold();
  const samples = [
    "  On \n\n my\t\tway \r\n",
    "a  　b",
    "line one line two end",
    "﻿leading BOM",
    " \n\t ",
    "",
    "plain",
    "tab\u000bvertical\u000cfeed",
    "emoji 👋🏽  and  spaces",
  ];
  for (const s of samples) assert.equal(fold(s), service(s), JSON.stringify(s));
  assert.equal(fold("  On   my\nway  "), "On my way");
});

test("500 characters, counted as code points once made one line", () => {
  assert.match(protocol, /over \*\*500 characters\*\*, counted as Unicode code points/);
  assert.equal(MOST, 500);
  assert.equal(left(""), 500);
  assert.equal(left("  a \n b  "), 497); // "a b"
  assert.equal(left("👋".repeat(10)), 490); // a code point each, though two UTF-16 units
  assert.equal(left("x".repeat(501)), -1);
});

test("the countdown shows from 50 left, as the doc says, and goes below 0 when over", () => {
  assert.match(notesSection, /counts down from 500 when 50 are left/);
  assert.equal(countdown("x".repeat(449)), "");
  assert.equal(countdown("x".repeat(450)), "50");
  assert.equal(countdown("x".repeat(500)), "0");
  assert.equal(countdown("x".repeat(503)), "-3");
});

test("an empty Note or one over 500 can't be sent", () => {
  assert.equal(maySend(""), false);
  assert.equal(maySend(" \n "), false);
  assert.equal(maySend("x".repeat(500)), true);
  assert.equal(maySend("x".repeat(501)), false);
  assert.equal(maySend(` ${"x".repeat(500)}  \n`), true, "the ends don't count");
  const o = new NoteOutbox();
  assert.equal(o.write("   ", 0), null);
  assert.equal(o.write("x".repeat(501), 0), null);
  assert.deepEqual(o.pending, []);
});

// ---- The outbox: Sending…, the receipt, Not sent, and again ----

test("a Note shows at once as Sending, made one line", () => {
  const o = new NoteOutbox();
  const p = o.write("  On my \n way ", 1000);
  assert.deepEqual({ text: p.text, state: p.state }, { text: "On my way", state: SENDING });
  assert.deepEqual(o.pending.map((x) => [x.text, x.state]), [["On my way", SENDING]]);
});

test("its receipt is our own `note` with the same words: then it goes from the outbox", () => {
  const o = new NoteOutbox();
  o.write("On my\nway", 0);
  assert.equal(o.receipt({ text: "On my way", you: false }), false, "another Member's Note isn't our receipt");
  assert.equal(o.receipt({ text: "Other words", you: true }), false);
  assert.equal(o.pending.length, 1);
  assert.equal(o.receipt({ text: "On my way", you: true }), true);
  assert.deepEqual(o.pending, []);
});

test("with no receipt after 5 s it is Not sent", () => {
  assert.match(protocol, /sees none within 5 seconds treats the Note as not\s+sent/);
  const o = new NoteOutbox();
  o.write("Hello", 1000);
  assert.equal(o.nextDue(1000), RECEIPT_MS);
  assert.equal(o.due(1000 + RECEIPT_MS - 1), false);
  assert.equal(o.pending[0].state, SENDING);
  assert.equal(o.nextDue(1000 + RECEIPT_MS - 1), 1);
  assert.equal(o.due(1000 + RECEIPT_MS), true);
  assert.equal(o.pending[0].state, NOT_SENT);
  assert.equal(o.nextDue(1000 + RECEIPT_MS), null, "nothing sending");
});

test("a tap sends a Not sent Note again: Sending, with a fresh 5 s", () => {
  const o = new NoteOutbox();
  const { id } = o.write("Hello", 0);
  assert.equal(o.resend(id, 1000), null, "only a Not sent Note goes again");
  o.due(RECEIPT_MS);
  const again = o.resend(id, 7000);
  assert.deepEqual([again.text, again.state, again.sentAt], ["Hello", SENDING, 7000]);
  assert.equal(o.due(7000 + RECEIPT_MS - 1), false);
  assert.equal(o.receipt({ text: "Hello", you: true }), true);
  assert.deepEqual(o.pending, []);
});

test("a late receipt still counts, and the oldest Sending one goes first", () => {
  const o = new NoteOutbox();
  o.write("Hi", 0);
  o.due(RECEIPT_MS); // Not sent
  o.write("Hi", 6000); // Sending
  assert.equal(o.receipt({ text: "Hi", you: true }), true);
  assert.deepEqual(o.pending.map((p) => p.state), [NOT_SENT], "the Sending one came back");
  assert.equal(o.receipt({ text: "Hi", you: true }), true, "late, but sent after all");
  assert.deepEqual(o.pending, []);
});

test("past 20 in a minute a Note isn't sent: it is Not sent at once, and goes again a minute on", () => {
  const o = new NoteOutbox();
  for (let i = 0; i < A_MINUTE; i++) assert.equal(o.write(`n${i}`, i).state, SENDING);
  const p = o.write("one too many", 100);
  assert.equal(p.state, NOT_SENT);
  assert.equal(o.resend(p.id, 30_000), null, "still 20 in the last minute");
  assert.equal(o.resend(p.id, 60_000).state, SENDING);
});

test("clear() forgets every Note waiting", () => {
  const o = new NoteOutbox();
  o.write("a", 0);
  o.write("b", 0);
  o.clear();
  assert.deepEqual(o.pending, []);
  assert.equal(o.nextDue(0), null);
});

// ---- The Radio sends it on its connection ----

class FakeWS {
  static last = null;
  constructor() { this.readyState = 1; this.protocol = "overline.v1"; this.sent = []; FakeWS.last = this; }
  send(m) { this.sent.push(m); }
  close() { this.readyState = 3; }
  from(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
}

test("radio.sendNote sends {\"t\":\"note\",\"text\":...} on the Channel, and says false off it", () => {
  const r = new Radio({ base: "http://x", token: "t", channel: "c", name: "Me", source: null, WebSocketImpl: FakeWS });
  r.start();
  const ws = FakeWS.last;
  ws.onopen?.();
  assert.equal(r.sendNote("On my way"), false, "not joined yet");
  ws.from({ t: "joined", v: 1, you: 1, members: [{ id: 1, name: "Me" }], talking: null });
  ws.sent.length = 0;
  assert.equal(r.sendNote("On my way"), true);
  assert.deepEqual(ws.sent.map((m) => JSON.parse(m)), [{ t: "note", text: "On my way" }]);
  r.stop();
  assert.equal(r.sendNote("Gone"), false);
});

// ---- The page ----

test("the page has the one-line field, labelled Write a note, and a Send button, under the Transcripts", () => {
  const html = read("../talk.html");
  const box = /<form id="note-box"[\s\S]*?<\/form>/.exec(html)?.[0];
  assert.ok(box, "a form, so Return sends");
  assert.ok(html.indexOf('id="transcripts"') < html.indexOf('id="note-box"'), "under the Transcripts");
  assert.match(box, /<input id="note"[^>]*type="text"/);
  assert.match(box, /<label[^>]*for="note"[^>]*>Write a note<\/label>|aria-label="Write a note"/);
  assert.match(box, /placeholder="Write a note"/);
  assert.match(box, /<button id="note-send" type="submit"[^>]*>Send<\/button>/);
});

test("typing a space in the Note field doesn't talk: the space bar only talks outside a text field", () => {
  const js = read("./talk.js");
  assert.match(js, /const typing = \(\) => \{[^}]*"INPUT"/);
  // The space bar talks only when spaceTalks() says (talk-press.js, #614), which is told whether it's typing.
  assert.match(js, /const spaceIsTalk = \(\) => spaceTalks\(\{[^}]*typing: typing\(\)/);
  assert.match(js, /if \(e\.code !== "Space" \|\| !spaceIsTalk\(\)\) return;/);
});
