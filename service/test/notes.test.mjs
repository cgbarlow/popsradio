// Notes (RFC 0011, #602; protocol "Notes"): words a Member types and sends to its Channel
// as {"t":"note","text":...}. The Channel makes them one line, drops the ones it must, sends
// each to every Member as `note`, and keeps it beside the Transcripts with `"note":true`,
// unless the Channel is Private. Pushes and `elsewhere` for a Note: test/note-pushes.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { channel } from "./fake-channel.mjs";
import { world, TOKEN, WS } from "./paired-world.mjs";

const { NOTE_MOST, NOTES_A_MINUTE } = await import("../src/channel.ts");

const MAX = Number.MAX_SAFE_INTEGER;
const note = (text) => JSON.stringify({ t: "note", text });
const notesTo = (ws) => ws.sent.filter((m) => m.t === "note");
const listSent = (ws) => ws.sent.filter((m) => m.t === "transcripts").at(-1)?.list;
/** The ids kept beside the Notes and Transcripts, by `at`. */
const idsKept = (stored) => new Map([...stored].filter(([k]) => k.startsWith("turn:")).map(([k, at]) => [at, k.slice(5)]));

/** A Channel with Pop and Sam on it. */
async function pair(stored = new Map()) {
  const c = await channel(stored);
  const pop = await c.join("Pop");
  const sam = await c.join("Sam");
  return { ...c, stored, pop, sam };
}

function frame(who, spurt, seq) {
  const f = new Uint8Array(8 + 40);
  const v = new DataView(f.buffer);
  v.setUint8(0, 1);
  v.setUint16(2, who);
  v.setUint16(4, spurt);
  v.setUint16(6, seq);
  return f.buffer;
}

test("the limits are RFC 0011's", () => {
  assert.equal(NOTE_MOST, 500);
  assert.equal(NOTES_A_MINUTE, 20);
});

test("a Note goes to every Member, the sender included, with who, name, text and a fresh at", async (t) => {
  t.mock.method(Date, "now", () => 1_800_000_000_000);
  const { ch, pop, sam } = await pair();
  await ch.webSocketMessage(sam, note("On my way"));
  const sent = { t: "note", who: 2, name: "Sam", text: "On my way", at: 1_800_000_000_000 };
  assert.deepEqual(notesTo(pop), [sent]);
  assert.deepEqual(notesTo(sam), [sent], "the sender's own is its receipt");
});

test("a Note while another Member holds the Floor neither ends nor delays that Turn", async () => {
  const { ch, pop, sam } = await pair();
  await ch.webSocketMessage(pop, '{"t":"floor"}');
  assert.deepEqual(pop.sent.at(-1), { t: "granted", limit: 60000 });
  await ch.webSocketMessage(pop, frame(1, 7, 0));
  await ch.webSocketMessage(sam, note("Can't talk, in a meeting"));
  await ch.webSocketMessage(pop, frame(1, 7, 1));
  // Sam heard both Frames, the Note between them, and no `end`.
  const heard = sam.sent.filter((m) => m instanceof ArrayBuffer || m.t === "note" || m.t === "end");
  assert.deepEqual(heard.map((m) => (m instanceof ArrayBuffer ? "frame" : m.t)), ["frame", "note", "frame"]);
  assert.equal(ch.floor?.who, 1, "Pop still holds the Floor");
  assert.ok(!pop.sent.some((m) => m.t === "end"));
  // The Talker may send one too, and still holds the Floor.
  await ch.webSocketMessage(pop, note("Still talking"));
  assert.equal(notesTo(sam).length, 2);
  assert.equal(ch.floor?.who, 1);
  // A `floor` from Sam meanwhile is denied as ever: the Note took nothing.
  await ch.webSocketMessage(sam, '{"t":"floor"}');
  assert.equal(sam.sent.at(-1).t, "denied");
});

test("white space is folded to one space and trimmed", async () => {
  const { ch, pop, sam } = await pair();
  await ch.webSocketMessage(sam, note("  Bring\n\nthe \t washing\r\n in  "));
  assert.equal(notesTo(pop)[0].text, "Bring the washing in");
});

test("an empty, all-space, non-string or 501-character text is dropped, and 500 is sent", async () => {
  const { ch, stored, pop, sam } = await pair();
  for (const text of ["", " \n\t ", 42, null, ["hi"], { a: 1 }, "x".repeat(501), " " + "é".repeat(501) + " "])
    await ch.webSocketMessage(sam, note(text));
  await ch.webSocketMessage(sam, JSON.stringify({ t: "note" }));
  assert.deepEqual(notesTo(pop), []);
  assert.deepEqual(notesTo(sam), [], "dropped without telling anyone");
  assert.equal([...stored.keys()].filter((k) => k.startsWith("transcript:")).length, 0);
  // Counted in code points once trimmed: 500 emoji are 1,000 UTF-16 units and 2,000 bytes.
  await ch.webSocketMessage(sam, note("  " + "😀".repeat(500) + "  "));
  assert.equal(notesTo(pop).length, 1);
  assert.equal([...notesTo(pop)[0].text].length, 500);
});

test("the 21st Note in a minute on a connection is dropped; another connection's are not; a minute on, it sends again", async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const { ch, pop, sam } = await pair();
  for (let i = 1; i <= 21; i++) {
    await ch.webSocketMessage(sam, note(`n${i}`));
    now += 1000;
  }
  assert.equal(notesTo(pop).length, 20);
  assert.equal(notesTo(pop).at(-1).text, "n20");
  await ch.webSocketMessage(pop, note("Pop's own"));
  assert.equal(notesTo(sam).at(-1).text, "Pop's own", "the limit is per connection");
  // Dropped Notes don't count: the first went at +0 s, so at +60 s one more is sent.
  now = 1_800_000_000_000 + 60_000;
  await ch.webSocketMessage(sam, note("later"));
  assert.equal(notesTo(pop).at(-1).text, "later");
  await ch.webSocketMessage(sam, note("too soon"));
  assert.equal(notesTo(pop).at(-1).text, "later", "the second Note sent is still inside the minute");
});

test("the limit outlasts hibernation: it is kept with the connection", async (t) => {
  t.mock.method(Date, "now", () => 1_800_000_000_000);
  const stored = new Map();
  const { ch, pop, sam, sockets } = await pair(stored);
  for (let i = 0; i < 20; i++) await ch.webSocketMessage(sam, note(`n${i}`));
  const woken = await channel(stored, {}, sockets);
  await woken.ch.webSocketMessage(sam, note("one more"));
  assert.equal(notesTo(pop).length, 20);
});

test("a 4,097-byte note closes too big, unread", async () => {
  const { ch, pop, sam } = await pair();
  const base = note("");
  const big = note("x".repeat(4097 - base.length));
  assert.equal(Buffer.byteLength(big), 4097);
  await ch.webSocketMessage(sam, big);
  assert.deepEqual(sam.closedWith, [1009, "too big"]);
  assert.deepEqual(notesTo(pop), []);
});

test("an archived or deleted Channel drops a Note", async () => {
  for (const closed of ["archived", "deleted"]) {
    const { ch, stored, pop, sam } = await pair();
    stored.set("closed", closed); // as the register's archive leaves it, Members not yet closed
    await ch.webSocketMessage(sam, note("Anyone?"));
    assert.deepEqual(notesTo(pop), [], closed);
    assert.equal([...stored.keys()].filter((k) => k.startsWith("transcript:")).length, 0, closed);
  }
});

test("kept: in the transcripts list on joining, in order of at with Transcripts, with note true and no spurt", async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const stored = new Map();
  const { ch, talk, pop, sam } = await pair(stored);
  await talk(pop, 3); // the Turn ends at now
  now += 5;
  await ch.webSocketMessage(sam, note("On my way")); // a Note while its Transcript is being made
  await ch.transcript(1, 3, "Dinner's ready", null);
  const later = await (await channel(stored)).join("Later");
  assert.deepEqual(listSent(later), [
    { who: 1, name: "Pop", spurt: 3, text: "Dinner's ready", at: 1_800_000_000_000 },
    { who: 2, name: "Sam", text: "On my way", at: 1_800_000_000_005, note: true },
  ]);
});

test("the last 20 counts Notes and Transcripts together, and /transcripts?before= pages through Notes", async () => {
  const stored = new Map();
  const { ch, talk, pop, sam } = await pair(stored);
  for (let i = 0; i < 15; i++) {
    await talk(pop, i);
    await ch.transcript(1, i, `turn ${i}`, null);
    await ch.webSocketMessage(sam, note(`note ${i}`));
  }
  const last = await ch.transcripts();
  assert.equal(last.length, 20);
  assert.equal(last.filter((e) => e.note).length, 10);
  assert.deepEqual(last.at(-1), { ...last.at(-1), text: "note 14", note: true });
  const older = await ch.transcripts(last[0].at);
  assert.equal(older.length, 10);
  assert.deepEqual(older.map((e) => e.text).slice(0, 2), ["turn 0", "note 0"]);
  assert.ok(older.every((e) => !("turn" in e)), "a Note's id is never in the list");
});

test("two Notes, or a Note and a Transcript, in the same millisecond get different at", async (t) => {
  t.mock.method(Date, "now", () => 1_800_000_000_000);
  const { ch, talk, pop, sam } = await pair();
  await talk(pop, 0); // ends at the same millisecond
  await ch.transcript(1, 0, "spoken", null);
  await ch.webSocketMessage(sam, note("one"));
  await ch.webSocketMessage(pop, note("two"));
  const list = await ch.transcripts(MAX);
  assert.deepEqual(list.map((e) => [e.text, e.at]), [["spoken", 1_800_000_000_000], ["one", 1_800_000_000_001], ["two", 1_800_000_000_002]]);
  assert.deepEqual(notesTo(pop).map((m) => m.at), [1_800_000_000_001, 1_800_000_000_002], "the `note` carries the at it is kept at");
});

test("a kept Note is found by its id: its name, ended, its at, words and note true", async () => {
  const stored = new Map();
  const { ch, pop, sam } = await pair(stored);
  await ch.webSocketMessage(sam, note("On my way"));
  const { at } = notesTo(pop)[0];
  const id = idsKept(stored).get(at);
  assert.match(id, /^[0-9a-f]{16}$/, "made as a Turn's id is");
  const found = { name: "Sam", state: "ended", at, text: "On my way", note: true };
  assert.deepEqual(await ch.turn(id), found);
  // For as long as it is kept: a fresh instance, with no memory, finds it too.
  assert.deepEqual(await (await channel(stored)).ch.turn(id), found);
  // Each Note has its own id.
  await ch.webSocketMessage(sam, note("On my way"));
  assert.equal(new Set(idsKept(stored).values()).size, 2);
});

test("on a Private Channel a Note is sent, not kept nor listed; the lookup gives its name and at, no words", async () => {
  const stored = new Map();
  const { ch, pop, sam } = await pair(stored);
  await ch.webSocketMessage(pop, '{"t":"private","on":true}');
  const before = new Map(stored);
  await ch.webSocketMessage(sam, note("Psst"));
  const [sent] = notesTo(pop);
  assert.deepEqual({ ...sent, at: 0 }, { t: "note", who: 2, name: "Sam", text: "Psst", at: 0 });
  assert.deepEqual(notesTo(sam), [sent]);
  assert.deepEqual(stored, before, "nothing kept");
  assert.deepEqual(await ch.transcripts(), []);
  const later = await (await channel(stored)).join("Later");
  assert.deepEqual(listSent(later), []);
  // Found in memory only, among the last 20 Turns and Notes.
  const r = ch.remembered.at(-1);
  assert.deepEqual(await ch.turn(r.turn), { name: "Sam", state: "ended", at: sent.at, note: true });
  // Transcripts paused touches nothing here: a Note is not a Turn's words.
});

test("a Channel moved to another region keeps its Notes, found by id; taken over again, nothing doubles", async () => {
  const stored = new Map();
  const { ch, talk, pop, sam } = await pair(stored);
  await talk(pop, 1);
  await ch.transcript(1, 1, "Dinner's ready", null);
  await ch.webSocketMessage(sam, note("On my way"));
  await ch.webSocketMessage(sam, note("On my way")); // the same words again
  const kept = await ch.keptForMove();
  const there = new Map();
  const moved = await channel(there);
  await moved.ch.takeOver(kept, "weur");
  await moved.ch.takeOver(kept, "weur");
  assert.deepEqual(await moved.ch.transcripts(), await ch.transcripts());
  for (const [at, id] of idsKept(stored)) assert.equal((await moved.ch.turn(id)).at, at);
  // A Note whose time is taken there by a Transcript of its own is kept just after.
  const clash = new Map();
  const other = await channel(clash);
  const noteAt = (await ch.transcripts()).at(-1).at;
  clash.set("transcript:" + String(noteAt).padStart(16, "0"), { who: 1, name: "Pop", spurt: 9, text: "other", at: noteAt });
  await other.ch.takeOver(kept, "weur");
  const list = await other.ch.transcripts();
  assert.deepEqual(list.map((e) => e.text), ["Dinner's ready", "On my way", "other", "On my way"]);
});

test("a Note is found by /transcripts?turn= and listed by /transcripts?before=, signed, in the real Worker", async () => {
  const w = await world();
  const k = await w.make("kitchen");
  const radio = await w.pair("Kitchen R1", [k.ref]);
  assert.equal((await w.call("/channel/kitchen/ws?name=Pop", { token: TOKEN, headers: WS })).status, 101);
  const obj = w.object("kitchen");
  const pop = obj.sockets.at(-1);
  await obj.ch.webSocketMessage(pop, note("Door code 4172"));
  const { at } = notesTo(pop)[0];
  const id = [...(await obj.ch.keptForMove()).transcripts].find((t) => t.at === at).turn;
  const looked = await radio.call(`/transcripts?ref=${k.ref}&turn=${id}`);
  assert.equal(looked.status, 200);
  assert.deepEqual(await looked.json(), { turn: { name: "Pop", state: "ended", at, text: "Door code 4172", note: true } });
  const paged = await radio.call(`/transcripts?ref=${k.ref}&before=${MAX}`);
  assert.deepEqual(await paged.json(), { list: [{ who: 1, name: "Pop", text: "Door code 4172", at, note: true }] });
});
