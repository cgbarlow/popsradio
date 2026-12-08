// Open mode's state (RFC 0012, #645; protocol "Open Mode"): a Member says it is open with
// {"t":"open","on":<boolean>}. The Channel keeps it with the connection, tells every Member,
// the sender included, as {"t":"open","who","on"}, lists it in `joined`, and forgets it when
// the connection closes. Nothing else ever says a Member is open. The open Floor rule: #646.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { channel } from "./fake-channel.mjs";

const { OPENS_A_MINUTE } = await import("../src/channel.ts");

const open = (on) => JSON.stringify({ t: "open", on });
const opensTo = (ws) => ws.sent.filter((m) => m.t === "open");
const joinedOf = (ws) => ws.sent.find((m) => m.t === "joined");

/** A Channel with Pop and Sam on it. */
async function pair(stored = new Map()) {
  const c = await channel(stored);
  const pop = await c.join("Pop");
  const sam = await c.join("Sam");
  return { ...c, stored, pop, sam };
}

test("the limit is RFC 0012's", () => {
  assert.equal(OPENS_A_MINUTE, 10);
});

test("open on:true goes to every Member, the sender included; on:false goes out the same way", async () => {
  const { ch, pop, sam } = await pair();
  await ch.webSocketMessage(pop, open(true));
  assert.deepEqual(opensTo(pop), [{ t: "open", who: 1, on: true }], "the sender's own is its receipt");
  assert.deepEqual(opensTo(sam), [{ t: "open", who: 1, on: true }]);
  await ch.webSocketMessage(pop, open(false));
  assert.deepEqual(opensTo(pop).at(-1), { t: "open", who: 1, on: false });
  assert.deepEqual(opensTo(sam).at(-1), { t: "open", who: 1, on: false });
});

test("a joiner gets open:true for each open Member in joined, and no open field for the others", async () => {
  const { ch, join, pop } = await pair();
  await ch.webSocketMessage(pop, open(true));
  const kit = await join("Kit");
  assert.deepEqual(joinedOf(kit).members, [
    { id: 1, name: "Pop", open: true },
    { id: 2, name: "Sam" },
    { id: 3, name: "Kit" },
  ]);
  // Pop stops: the next joiner sees nobody open.
  await ch.webSocketMessage(pop, open(false));
  const ann = await join("Ann");
  assert.ok(joinedOf(ann).members.every((m) => !("open" in m)));
});

test("a repeat of the same state is dropped, telling no one; so is a first on:false", async () => {
  const { ch, pop, sam } = await pair();
  await ch.webSocketMessage(pop, open(false)); // never open yet: already as it says
  assert.deepEqual(opensTo(sam), []);
  await ch.webSocketMessage(pop, open(true));
  await ch.webSocketMessage(pop, open(true));
  assert.equal(opensTo(sam).length, 1);
  assert.equal(opensTo(pop).length, 1);
});

test("a non-boolean on is dropped, telling no one", async () => {
  const { ch, join, pop, sam } = await pair();
  for (const on of [1, 0, "true", null, [], {}]) await ch.webSocketMessage(pop, open(on));
  await ch.webSocketMessage(pop, JSON.stringify({ t: "open" }));
  assert.deepEqual(opensTo(pop), []);
  assert.deepEqual(opensTo(sam), []);
  const kit = await join("Kit");
  assert.ok(joinedOf(kit).members.every((m) => !("open" in m)), "nor is it recorded");
});

test("the 11th open in a minute on a connection is dropped; another connection's are not; a minute on, it sends again", async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const { ch, join, pop, sam } = await pair();
  for (let i = 1; i <= 11; i++) {
    await ch.webSocketMessage(pop, open(i % 2 === 1)); // on, off, on, ... the 11th is on
    now += 1000;
  }
  assert.equal(opensTo(sam).length, 10);
  assert.deepEqual(opensTo(sam).at(-1), { t: "open", who: 1, on: false });
  const kit = await join("Kit");
  assert.ok(!joinedOf(kit).members.find((m) => m.id === 1).open, "the dropped one wasn't recorded");
  await ch.webSocketMessage(sam, open(true));
  assert.deepEqual(opensTo(pop).at(-1), { t: "open", who: 2, on: true }, "the limit is per connection");
  // The first went at +0 s, so at +60 s one more is sent.
  now = 1_800_000_000_000 + 60_000;
  await ch.webSocketMessage(pop, open(true));
  assert.deepEqual(opensTo(sam).at(-1), { t: "open", who: 1, on: true });
});

test("an archived or deleted Channel drops an open", async () => {
  for (const closed of ["archived", "deleted"]) {
    const { ch, stored, pop, sam } = await pair();
    stored.set("closed", closed); // as the register's archive leaves it, Members not yet closed
    await ch.webSocketMessage(pop, open(true));
    assert.deepEqual(opensTo(pop), [], closed);
    assert.deepEqual(opensTo(sam), [], closed);
  }
});

test("the open state and the limit outlast hibernation: they are kept with the connection", async (t) => {
  t.mock.method(Date, "now", () => 1_800_000_000_000);
  const stored = new Map();
  const { ch, pop, sam, sockets } = await pair(stored);
  for (let i = 0; i < 9; i++) await ch.webSocketMessage(pop, open(i % 2 === 0)); // 9 sent, ends open
  const woken = await channel(stored, {}, sockets);
  await woken.ch.webSocketMessage(pop, open(true));
  assert.equal(opensTo(sam).length, 9, "still open: a repeat");
  const kit = await woken.join("Kit");
  assert.equal(joinedOf(kit).members.find((m) => m.id === 1).open, true);
  await woken.ch.webSocketMessage(pop, open(false)); // the 10th
  await woken.ch.webSocketMessage(pop, open(true)); // the 11th
  assert.deepEqual(opensTo(sam).at(-1), { t: "open", who: 1, on: false });
});

test("a close forgets it, sending no open; a rejoin is not open", async () => {
  const { ch, join, pop, sam } = await pair();
  await ch.webSocketMessage(pop, open(true));
  const before = opensTo(sam).length;
  await ch.webSocketClose(pop, 1000, "bye");
  assert.equal(opensTo(sam).length, before, "member present:false says it");
  assert.deepEqual(sam.sent.at(-1), { t: "member", id: 1, name: "Pop", present: false });
  const back = await join("Pop");
  assert.equal(joinedOf(back).you, 1, "the same sender id again");
  assert.ok(joinedOf(back).members.every((m) => !("open" in m)), "the rejoin is not open");
  const kit = await join("Kit");
  assert.ok(joinedOf(kit).members.every((m) => !("open" in m)));
  // And it may go open again, as a Radio still open does on a reconnect.
  await ch.webSocketMessage(back, open(true));
  assert.deepEqual(opensTo(sam).at(-1), { t: "open", who: 1, on: true });
});

test("a Member is open only by its own open: other Members' messages never make it so", async () => {
  const { ch, join, pop, sam } = await pair();
  await ch.webSocketMessage(sam, open(true));
  // Pop does everything else a Member can: talks, flips Private, sends a Note and a ping.
  await ch.webSocketMessage(pop, '{"t":"floor"}');
  await ch.webSocketMessage(pop, '{"t":"end"}');
  await ch.webSocketMessage(pop, '{"t":"private","on":true}');
  await ch.webSocketMessage(pop, '{"t":"note","text":"hi"}');
  await ch.webSocketMessage(pop, '{"t":"ping","x":1}');
  await ch.webSocketMessage(pop, '{"t":"open","on":true,"who":2}'); // its own, whatever `who` says
  const kit = await join("Kit");
  assert.deepEqual(
    joinedOf(kit).members.map((m) => [m.id, !!m.open]),
    [[1, true], [2, true], [3, false]],
  );
  // Every open sent anywhere is for the Member that sent it.
  for (const ws of [pop, sam, kit])
    assert.deepEqual(opensTo(ws).map((m) => m.who), ws === kit ? [] : [2, 1]);
});

test("no path in the service sends open with on:true for a Member that didn't ask", () => {
  // The only `open` the Channel ever sends is onOpen's broadcast of the Member's own `on`.
  const src = readFileSync(new URL("../src/channel.ts", import.meta.url), "utf8");
  const sends = [...src.matchAll(/t:\s*"open"/g)];
  assert.equal(sends.length, 1, "one place builds an open message");
  assert.match(src, /this\.broadcast\(\{ t: "open", who: me\.id, on \}\)/);
  // And nothing else in the service builds one.
  const dir = new URL("../src/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts") && f !== "channel.ts"))
    assert.doesNotMatch(readFileSync(new URL(file, dir), "utf8"), /t:\s*"open"/, file);
});
