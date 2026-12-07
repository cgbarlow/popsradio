// The dev-only switches (#572): with ADMIN_PLACEHOLDER, ACCESS_CERTS_URL or FAKE_TRANSCRIPT
// set, the Worker answers every route 500, doing nothing, unless the request's host is
// localhost or 127.0.0.1, as under `wrangler dev`. There it works as before.
import { test, after } from "node:test";
import assert from "node:assert/strict";

// Counts the refusal's log lines: it is logged once, however many requests are refused.
const logged = [];
const error = console.error;
console.error = (...args) => (String(args[0]).startsWith("dev-only") ? logged.push(args.join(" ")) : error(...args));

const { world, TOKEN } = await import("./accounts-world.mjs");
const { ROUTES } = await import("../src/index.ts");
const { DEV_ONLY, REFUSED } = await import("../src/dev-only.ts");

/** Each switch on its own: the world has ADMIN_PLACEHOLDER and FAKE_TRANSCRIPT on, so the others are cleared. */
const SWITCHES = {
  ADMIN_PLACEHOLDER: "on",
  ACCESS_CERTS_URL: "http://127.0.0.1:8798/certs",
  FAKE_TRANSCRIPT: "Dinner's at six",
};
const only = (name) => ({ ...Object.fromEntries(DEV_ONLY.map((n) => [n, undefined])), [name]: SWITCHES[name] });

/** A path for each route, with a sample for each `:part`. */
const SAMPLE = { ":ref": "0".repeat(32), ":radio": "1".repeat(32), ":invite": "2".repeat(32), ":application": "3".repeat(32), ":reference": "abc", ":channel": "kitchen", ":who": "nan%40example.com", ":code": "ABCD", ":account": "a1" };
const pathOf = (route) => route.path.split("/").map((p) => SAMPLE[p] ?? p).join("/");

test("the switches are these three", () => {
  assert.deepEqual([...DEV_ONLY].sort(), Object.keys(SWITCHES).sort());
});

for (const name of DEV_ONLY) {
  for (const host of ["https://pops-api.chrisbarlow.nz", "https://popsradio.chrisbarlow.nz"]) {
    test(`with ${name} set, every route on ${new URL(host).hostname} answers 500 and does nothing`, async () => {
      const w = world(only(name));
      for (const route of ROUTES) {
        for (const method of [...route.methods, "DELETE"]) {
          const r = await w.call(`${pathOf(route)}?channel=kitchen&name=Pop`, { method, host, token: TOKEN, as: "chris@example.com", headers: { Upgrade: "websocket" } });
          assert.equal(r.status, 500, `${method} ${route.path}`);
          assert.equal(await r.text(), REFUSED, `${method} ${route.path}`);
        }
      }
      assert.equal(w.stores.size, 0, "no object's storage was touched");
      assert.deepEqual(w.channelCalls, [], "no Channel was reached");
      assert.deepEqual(w.outbox.sent, [], "no email went");
    });
  }
}

test("with ADMIN_PLACEHOLDER on, localhost and 127.0.0.1 get the admin API as today", async () => {
  const w = world(only("ADMIN_PLACEHOLDER"));
  for (const [i, host] of ["https://localhost", "http://localhost:8787", "http://127.0.0.1:8787"].entries()) {
    const made = await w.call("/admin/channels", { method: "POST", host, token: TOKEN, body: { name: `kitchen-${i}` } });
    assert.equal(made.status, 201, host);
    const list = await w.call("/admin/channels", { host, token: TOKEN });
    assert.equal(list.status, 200, host);
  }
});

test("with ACCESS_CERTS_URL or FAKE_TRANSCRIPT set, localhost is served as today", async () => {
  for (const name of ["ACCESS_CERTS_URL", "FAKE_TRANSCRIPT"]) {
    const w = world(only(name));
    const home = await w.call("/", { host: "http://127.0.0.1:8787" });
    assert.equal(home.status, 200, name);
    // The admin API is still off without ADMIN_PLACEHOLDER: 404, as deployed.
    assert.equal((await w.call("/admin/channels", { host: "http://localhost:8787", token: TOKEN })).status, 404, name);
  }
});

test("with none set, the deployed host is served as today, and the admin API isn't there", async () => {
  const w = world(Object.fromEntries(DEV_ONLY.map((n) => [n, undefined])));
  const host = "https://pops-api.chrisbarlow.nz";
  assert.equal((await w.call("/", { host })).status, 200);
  assert.equal((await w.call("/admin/channels", { host, token: TOKEN })).status, 404);
});

test("an empty switch is not set", async () => {
  const w = world({ ...Object.fromEntries(DEV_ONLY.map((n) => [n, ""])) });
  assert.equal((await w.call("/", { host: "https://pops-api.chrisbarlow.nz" })).status, 200);
});

after(() => {
  console.error = error;
  assert.equal(logged.length, 1, `the refusal is logged once: ${logged.join(" | ")}`);
  assert.match(logged[0], /ADMIN_PLACEHOLDER|ACCESS_CERTS_URL|FAKE_TRANSCRIPT/);
});
