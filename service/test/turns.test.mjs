// A Channel's Taking turns setting (RFC 0013, #687; docs/protocol.md "Taking Turns"): Break
// in or Line up, set only by an Owner or Admin through the Portal API's PATCH
// /channels/<ref>, kept in the Account's register and the Channel object, recorded in the
// record of changes, told to every Member with `turns` and given in `joined`'s `turns`, and
// kept through archiving and a move to another region. The Line itself is #688.
//
// Through the Worker's HTTP surface with Access tokens signed here, the real directory and
// registers, and real Channel objects (fake-channel.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { channel } from "./fake-channel.mjs";
import { AS, moveWorld } from "./move-world.mjs";

/** A world for kitchen's setting: `turns(mode, as)` PATCHes it, `archive(on)` archives it or brings it back. */
async function turnsWorld() {
  const m = await moveWorld();
  const path = `/portal/api/channels/${m.kitchen.ref}`;
  const turns = (mode, as = AS.owner) => m.call(path, { method: "PATCH", as, body: { turns: mode } });
  const archive = (on) => m.call(path, { method: "PATCH", as: AS.owner, body: { archived: on } });
  const listed = () => m.reg.list().find((c) => c.ref === m.kitchen.ref);
  const joined = (ws) => ws.sent.find((s) => s.t === "joined");
  return { ...m, path, turns, archive, listed, joined };
}

test("Break in is the default: the Portal lists it and joined carries it", async () => {
  const { kitchen, call, listed, join, joined } = await turnsWorld();
  assert.equal(kitchen.turns, "break-in", "a new Channel is Break in");
  assert.equal(listed().turns, "break-in");
  const all = await call("/portal/api/channels", { as: AS.admin });
  assert.equal(all.code, 200);
  assert.equal(all.body.list.find((c) => c.ref === kitchen.ref).turns, "break-in");
  const pop = await join("Pop");
  assert.equal(joined(pop).turns, "break-in");
});

test("an Owner sets it to Line up: every Member is told, joined carries it, and it is recorded", async () => {
  const { kitchen, reg, turns, listed, join, joined } = await turnsWorld();
  const pop = await join("Pop");
  const nan = await join("Nan");
  const r = await turns("line-up");
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ...kitchen, turns: "line-up" });
  assert.equal(listed().turns, "line-up");
  for (const ws of [pop, nan]) assert.deepEqual(ws.sent.at(-1), { t: "turns", mode: "line-up" });

  const cat = await join("Cat");
  assert.equal(joined(cat).turns, "line-up");

  const { at, ...e } = reg.changes(1)[0];
  assert.ok(at);
  assert.deepEqual(e, { admin: AS.owner, action: "turns changed", ref: kitchen.ref, name: "kitchen", from: "break-in", turns: "line-up" });
});

test("an Admin sets it back to Break in, and every Member is told", async () => {
  const { reg, turns, listed, join } = await turnsWorld();
  assert.equal((await turns("line-up")).code, 200);
  const pop = await join("Pop");
  const r = await turns("break-in", AS.admin);
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(listed().turns, "break-in");
  assert.deepEqual(pop.sent.at(-1), { t: "turns", mode: "break-in" });
  assert.equal(reg.changes(1)[0].admin, AS.admin);
});

test("setting what it is already tells nobody again", async () => {
  const { turns, join } = await turnsWorld();
  const pop = await join("Pop");
  const before = pop.sent.length;
  assert.equal((await turns("break-in")).code, 200);
  assert.equal(pop.sent.length, before);
});

test("a Person with no role gets 403, and nothing changes", async () => {
  const { reg, turns, listed, join } = await turnsWorld();
  const pop = await join("Pop");
  const before = pop.sent.length;
  const changes = reg.changes(500).length;
  assert.equal((await turns("line-up", AS.none)).code, 403);
  assert.equal(listed().turns, "break-in");
  assert.equal(pop.sent.length, before);
  assert.equal(reg.changes(500).length, changes, "nothing recorded");
});

test("any other value is 400, and so is giving it with a name or archived", async () => {
  const { reg, call, path, turns, listed } = await turnsWorld();
  const changes = reg.changes(500).length;
  for (const bad of ["Line up", "line_up", "", true, 1, null, ["line-up"]]) {
    const r = await turns(bad);
    assert.equal(r.code, 400, `${JSON.stringify(bad)}: ${JSON.stringify(r.body)}`);
    assert.match(r.body.error, /break-in|line-up/);
  }
  assert.equal((await call(path, { method: "PATCH", as: AS.owner, body: { turns: "line-up", name: "den" } })).code, 400);
  assert.equal((await call(path, { method: "PATCH", as: AS.owner, body: { turns: "line-up", archived: true } })).code, 400);
  assert.equal(listed().turns, "break-in");
  assert.equal(reg.changes(500).length, changes);
});

test("404 for a Channel that isn't in the Account", async () => {
  const { call } = await turnsWorld();
  assert.equal((await call("/portal/api/channels/nosuchref", { method: "PATCH", as: AS.owner, body: { turns: "line-up" } })).code, 404);
});

test("archiving keeps it: brought back, the register and joined still say Line up", async () => {
  const { turns, archive, listed, join, joined } = await turnsWorld();
  assert.equal((await turns("line-up")).code, 200);
  assert.equal((await archive(true)).code, 200);
  assert.equal(listed().turns, "line-up");
  // An archived Channel's setting can be changed too, and is kept for when it is back.
  assert.equal((await turns("break-in")).code, 200);
  assert.equal((await turns("line-up")).code, 200);
  const back = await archive(false);
  assert.equal(back.code, 200);
  assert.equal(back.body.turns, "line-up");
  const pop = await join("Pop");
  assert.equal(joined(pop).turns, "line-up");
});

test("a move to another region keeps it, in the register and the new object", async () => {
  const { turns, move, listed, object, join, joined } = await turnsWorld();
  assert.equal((await turns("line-up")).code, 200);
  const old = object();
  const r = await move("weur");
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.turns, "line-up");
  assert.notEqual(object(), old);
  assert.equal(listed().turns, "line-up");
  const pop = await join("Pop");
  assert.equal(joined(pop).turns, "line-up", "the new object has it");
});

test("it can't be changed while a move is part way, as archiving can't; finished, it can", async () => {
  const { turns, move, failNext, listed, join, joined } = await turnsWorld();
  failNext("takeOver");
  assert.equal((await move("weur")).code, 503);
  const r = await turns("line-up");
  assert.equal(r.code, 409, JSON.stringify(r.body));
  assert.equal(listed().turns, "break-in");
  assert.equal((await move("weur")).code, 200);
  assert.equal((await turns("line-up")).code, 200);
  const pop = await join("Pop");
  assert.equal(joined(pop).turns, "line-up");
});

test("the Channel object applies only the newest change, so two requests that cross end as the register does", async () => {
  const c = await channel(new Map());
  const pop = (await c.connect("Pop"), c.sockets.at(-1));
  await c.ch.setTurns("line-up", 5);
  await c.ch.setTurns("break-in", 4); // older: it lost the race to the register
  assert.equal(await c.ch.turns(), "line-up");
  assert.deepEqual(pop.sent.filter((s) => s.t === "turns"), [{ t: "turns", mode: "line-up" }]);
  await c.ch.setTurns("break-in", 6);
  assert.equal(await c.ch.turns(), "break-in");
});

test("the object of a moved Channel takes the setting with its change number, and never an older one", async () => {
  const from = await channel(new Map());
  await from.ch.setTurns("line-up", 3);
  const to = await channel(new Map());
  await to.ch.takeOver(await from.ch.keptForMove(), "weur");
  assert.equal(await to.ch.turns(), "line-up");
  // A change that reached the new object after the move is newer than the copy: kept.
  await to.ch.setTurns("break-in", 7);
  await to.ch.takeOver(await from.ch.moveOut(), "weur");
  assert.equal(await to.ch.turns(), "break-in");
});

test("a deleted Channel's object ignores the setting", async () => {
  const c = await channel(new Map());
  await c.ch.erase();
  await c.ch.setTurns("line-up", 1);
  assert.equal(await c.ch.turns(), "break-in");
});
