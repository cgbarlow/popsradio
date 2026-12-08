// When each paired Radio last used a Channel (#636): the time of its last Turn, `granted` or
// its end, or its last Note. The Channel keeps only the time, by the Radio's reference, in
// its storage, so it outlasts eviction and goes with a region move. The Portal's Members
// list gives it as `last`, and sorts by it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { channel } from "./fake-channel.mjs";

const T = 1_800_000_000_000;
/** A Member joined as the paired Radio `radio`, or by name if none. */
const joinAs = (c, name, radio) => c.join(name, radio ? `&radio=${radio}` : "");
const note = (text) => JSON.stringify({ t: "note", text });

function at(t, ms) {
  let now = ms;
  t.mock.method(Date, "now", () => now);
  return (ms) => void (now = ms);
}

test("a Turn sets its Radio's last at `granted`, then at its end", async (t) => {
  const set = at(t, T);
  const c = await channel(new Map());
  const r1 = await joinAs(c, "Kitchen R1", "r1");
  assert.deepEqual(await c.ch.lastUsed(), {}, "nothing before any Turn or Note");
  await c.ch.webSocketMessage(r1, '{"t":"floor"}');
  assert.deepEqual(await c.ch.lastUsed(), { r1: T });
  set(T + 4_000);
  await c.ch.webSocketMessage(r1, '{"t":"end"}');
  assert.deepEqual(await c.ch.lastUsed(), { r1: T + 4_000 });
});

test("a Note sets its Radio's last, and only a time is kept", async (t) => {
  const set = at(t, T);
  const stored = new Map();
  const c = await channel(stored);
  await joinAs(c, "Kitchen R1", "r1");
  const puck = await joinAs(c, "Puck", "puck");
  set(T + 9_000);
  await c.ch.webSocketMessage(puck, note("Bring the washing in"));
  assert.deepEqual(await c.ch.lastUsed(), { puck: T + 9_000 });
  assert.deepEqual(stored.get("last-used"), { puck: T + 9_000 }, "a time by reference, no words");
});

test("a Member joined by name, with no Radio, leaves nothing", async (t) => {
  at(t, T);
  const c = await channel(new Map());
  const dad = await joinAs(c, "Dad");
  await c.talk(dad, 3);
  await c.ch.webSocketMessage(dad, note("Hi"));
  assert.deepEqual(await c.ch.lastUsed(), {});
});

test("last survives the Channel object being evicted", async (t) => {
  at(t, T);
  const stored = new Map();
  const first = await channel(stored);
  await first.talk(await joinAs(first, "Kitchen R1", "r1"), 3);
  const fresh = await channel(stored); // a new instance over the same storage, as after eviction
  assert.deepEqual(await fresh.ch.lastUsed(), { r1: T });
});

test("a region move carries last over, keeping the later of each Radio's", async (t) => {
  const set = at(t, T);
  const old = await channel(new Map());
  await old.talk(await joinAs(old, "Kitchen R1", "r1"), 3);
  set(T + 1_000);
  await old.ch.webSocketMessage(await joinAs(old, "Puck", "puck"), note("Off now"));
  const now = await channel(new Map());
  set(T + 5_000);
  await now.ch.webSocketMessage(await joinAs(now, "Puck", "puck"), note("Here"));
  await now.ch.takeOver(await old.ch.keptForMove(), "weur");
  assert.deepEqual(await now.ch.lastUsed(), { r1: T, puck: T + 5_000 });
});

test("a removed Radio's last is forgotten; one only taken off this Channel keeps it", async (t) => {
  at(t, T);
  const c = await channel(new Map());
  await c.talk(await joinAs(c, "Kitchen R1", "r1"), 3);
  await c.talk(await joinAs(c, "Puck", "puck"), 4);
  await c.ch.closeRadio("r1");
  await c.ch.closeRadio("puck", "deleted");
  assert.deepEqual(await c.ch.lastUsed(), { puck: T });
});
