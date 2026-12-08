// A world for changing one Channel through the Portal API (#415, #687): the first Account
// with an Owner, an Admin and a plain Person, `kitchen` made in Oceania, and real Channel
// objects (fake-channel.mjs), made as the service first gets them.
import assert from "node:assert/strict";
import { channel } from "./fake-channel.mjs";
import { world as pairedWorld, FIRST, TOKEN, WS } from "./paired-world.mjs";

export const AS = { owner: "chris@example.com", admin: "ada@example.com", none: "pat@example.com" };

/**
 * The first Account (Oceania) with Ada an Admin and Pat a plain Person, `kitchen` made in
 * Oceania. Every Channel object is real, made on its first get(), with the hint it was got
 * with kept in `hints`. `failNext(method)` makes the next call of that method on any
 * Channel object throw, as a move cut short would meet.
 */
export async function moveWorld() {
  const w = await pairedWorld();
  await w.seat(AS.admin, FIRST, "admin");
  await w.seat(AS.none, FIRST, "none");
  const reg = w.register(FIRST);
  const hints = new Map();
  const making = new Map();
  const failing = new Set();
  const made = (n) => {
    if (!making.has(n)) making.set(n, w.objects.has(n) ? Promise.resolve(w.objects.get(n)) : channel(new Map(), w.env).then((o) => (w.objects.set(n, o), o)));
    return making.get(n);
  };
  w.env.CHANNEL = {
    idFromName: (n) => n,
    get(n, options) {
      if (!hints.has(n)) hints.set(n, options?.locationHint ?? null);
      return new Proxy(
        {},
        {
          get: (_, method) =>
            method === "then"
              ? undefined
              : async (...args) => {
                  if (failing.delete(method)) throw new Error(`${method} failed`);
                  return (await made(n)).ch[method](...args);
                },
        },
      );
    },
  };
  const made1 = await w.call("/portal/api/channels", { method: "POST", as: AS.owner, body: { name: "kitchen" } });
  assert.equal(made1.status, 201);
  const kitchen = await made1.json();
  const call = async (path, opts) => {
    const r = await w.call(path, opts);
    return { code: r.status, body: (r.headers.get("content-type") ?? "").includes("json") ? await r.json() : await r.text() };
  };
  const move = (region, as = AS.owner, ref = kitchen.ref) => call(`/portal/api/channels/${ref}/region`, { method: "PUT", as, body: { region } });
  /** The object the register has for kitchen now, and its fake-channel. */
  const object = () => reg.resolveRef(kitchen.ref).object;
  const live = () => made(object());
  /** Joins kitchen by name, as a Radio does: its socket on the object it reached. */
  const join = async (name) => {
    const r = await w.call(`/channel/kitchen/ws?name=${name}`, { token: TOKEN, headers: WS });
    assert.equal(r.status, 101, `${name} joins`);
    return (await live()).sockets.at(-1);
  };
  return { w, reg, kitchen, hints, made, failNext: (m) => failing.add(m), call, move, object, live, join };
}
