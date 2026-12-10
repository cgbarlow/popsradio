// The Portal API takes a change only as JSON, and only from the site's own pages or from
// a script that sends no Origin (src/from-site.ts). A read is open to either. Through the
// Worker's HTTP surface, as people.test.mjs and beta.test.mjs are.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world, FIRST, TOKEN } from "./accounts-world.mjs";
import { beta, STEWARD, SITE } from "./beta-world.mjs";

const OWNER = "chris@example.com";
const NEW = { who: "nan@example.com", role: "none", channels: [] };
const status = (r) => r.status;

/** Adds Nan to the first Account as its Owner, with `headers` and `rawBody` as given; and whether Nan is in it after. */
async function addNan(headers, { rawBody = JSON.stringify(NEW) } = {}) {
  const w = world();
  const r = await w.call("/portal/api/people", { as: OWNER, method: "POST", rawBody, headers });
  const people = await w.call("/portal/api/people", { as: OWNER }).then((x) => x.json());
  return { status: r.status, body: await r.json().catch(() => null), added: people.list.some((p) => p.who === NEW.who) };
}

test("a change from the site's own page, as JSON, goes through", async () => {
  for (const type of ["application/json", "application/json; charset=utf-8", "Application/JSON;charset=UTF-8"]) {
    const r = await addNan({ "Content-Type": type, Origin: SITE, "Sec-Fetch-Site": "same-origin" });
    assert.deepEqual([r.status, r.added], [201, true], type);
  }
});

test("a change from a script, with no Origin, as JSON, goes through (the Portal CLI's service token)", async () => {
  const r = await addNan({ "Content-Type": "application/json" });
  assert.deepEqual([r.status, r.added], [201, true]);
});

test("a change that isn't JSON is refused with 415, and changes nothing", async () => {
  for (const type of [undefined, "text/plain", "text/plain;charset=UTF-8", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/jsonp", "application/json-seq"]) {
    const r = await addNan({ "Content-Type": type, Origin: SITE });
    assert.deepEqual([r.status, r.added], [415, false], String(type));
    assert.match(r.body.error, /application\/json/);
  }
});

test("a change from another site's page is refused with 403, and changes nothing", async () => {
  for (const headers of [
    { Origin: "https://elsewhere.example" },
    { Origin: "https://sub.chrisbarlow.nz" },
    { Origin: "http://popsradio.chrisbarlow.nz" },
    { Origin: "null" },
    { "Sec-Fetch-Site": "cross-site" },
    { "Sec-Fetch-Site": "same-site" },
    { Origin: "https://elsewhere.example", "Sec-Fetch-Site": "cross-site" },
  ]) {
    const r = await addNan({ "Content-Type": "application/json", ...headers });
    assert.deepEqual([r.status, r.added], [403, false], JSON.stringify(headers));
    assert.equal(r.body.error, "Bad origin");
  }
});

test("a page on this machine may change things only when the admin placeholder is on (wrangler dev)", async () => {
  const local = world();
  const ok = await local.call("/portal/api/channels", { as: OWNER, method: "POST", body: { name: "kitchen" }, headers: { Origin: "http://localhost:8000" } });
  assert.equal(ok.status, 201);
  const deployed = world({ ADMIN_PLACEHOLDER: undefined });
  const no = await deployed.call("/portal/api/channels", { as: OWNER, method: "POST", body: { name: "kitchen" }, headers: { Origin: "http://localhost:8000" } });
  assert.equal(no.status, 403);
});

test("every kind of change is checked: a DELETE, PUT and PATCH with no body need JSON too", async () => {
  const w = world();
  const kitchen = w.register(FIRST).create("kitchen", "setup");
  const bare = { as: OWNER, headers: { Origin: SITE, "Content-Type": undefined } };
  assert.equal(await w.call(`/portal/api/channels/${kitchen.ref}`, { ...bare, method: "PATCH", rawBody: '{"name":"shed"}' }).then(status), 415);
  assert.equal(await w.call("/portal/api/channels/order", { ...bare, method: "PUT", rawBody: JSON.stringify({ refs: [kitchen.ref] }) }).then(status), 415);
  assert.equal(await w.call(`/portal/api/channels/${kitchen.ref}`, { ...bare, method: "DELETE" }).then(status), 415);
  assert.equal(await w.call("/portal/api/radios/forget-waiting", { ...bare, method: "POST" }).then(status), 415);
  assert.equal(await w.call("/portal/api/sign-in/retry", { ...bare, method: "POST" }).then(status), 415);
  assert.equal(w.register(FIRST).list().length, 1, "the Channel is still there");
  const json = { as: OWNER, headers: { Origin: SITE, "Content-Type": "application/json" } };
  assert.equal(await w.call(`/portal/api/channels/${kitchen.ref}`, { ...json, method: "PATCH", body: { archived: true } }).then(status), 200);
  assert.equal(await w.call(`/portal/api/channels/${kitchen.ref}`, { ...json, method: "DELETE" }).then(status), 204);
});

test("Invites are accepted and opened only as JSON from the site's own pages", async () => {
  const w = world();
  for (const path of ["/portal/api/invites/accept", "/portal/api/invites/open"]) {
    assert.equal(await w.call(path, { as: "nan@example.com", method: "POST", rawBody: '{"token":"x"}', headers: { "Content-Type": "text/plain" } }).then(status), 415, path);
    assert.equal(await w.call(path, { as: "nan@example.com", method: "POST", body: { token: "x" }, headers: { Origin: "https://elsewhere.example" } }).then(status), 403, path);
  }
});

test("a read is open to any request that Access lets through, as before", async () => {
  const w = world();
  const r = await w.call("/portal/api/channels", { as: OWNER, headers: { Origin: "https://elsewhere.example", "Sec-Fetch-Site": "cross-site" } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), null, "and still no CORS");
});

test("the Steward routes under /portal/api/beta take a change only as JSON from the site's own pages", async () => {
  const b = beta();
  const id = "0".repeat(32);
  const as = { as: STEWARD, method: "POST" };
  assert.equal(await b.w.call(`/portal/api/beta/applications/${id}/notes`, { ...as, rawBody: '{"text":"hi"}', headers: { "Content-Type": "text/plain" } }).then(status), 415);
  assert.equal(await b.w.call(`/portal/api/beta/applications/${id}/notes`, { ...as, body: { text: "hi" }, headers: { Origin: "https://elsewhere.example" } }).then(status), 403);
  assert.equal(await b.w.call("/portal/api/beta/accounts/x/suspend", { ...as, headers: { Origin: SITE, "Content-Type": undefined } }).then(status), 415);
  assert.equal(await b.w.call(`/portal/api/beta/applications/${id}/notes`, { ...as, body: { text: "hi" }, headers: { Origin: SITE } }).then(status), 404, "past the check: no such Application");
});

test("the local-only /admin API, for scripts with the test token, is as before", async () => {
  const w = world();
  const r = await w.call("/admin/channels", { token: TOKEN, method: "POST", body: { name: "kitchen" } });
  assert.equal(r.status, 201);
  const ref = (await r.json()).ref;
  assert.equal(await w.call(`/admin/channels/${ref}`, { token: TOKEN, method: "PATCH", rawBody: '{"archived":true}' }).then(status), 200, "a script's body, with no Content-Type");
  assert.equal(await w.call(`/admin/channels/${ref}`, { token: TOKEN, method: "DELETE" }).then(status), 204);
});

test("a page on this machine gets CORS only when the admin placeholder is on (wrangler dev); the site always does (#571)", async () => {
  const routes = ["/transcribe", "/transcripts", "/radio/pair", "/radio/sign-out", "/radio/channels", "/radio/push", "/beta/apply"];
  const allow = async (w, path, origin) =>
    (await w.call(path, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST" } })).headers.get("Access-Control-Allow-Origin");
  const local = world();
  const deployed = world({ ADMIN_PLACEHOLDER: undefined });
  for (const path of routes) {
    for (const origin of ["http://localhost:8000", "http://127.0.0.1:5500", "http://localhost"]) {
      assert.equal(await allow(local, path, origin), origin, `${path} from ${origin}, in development`);
      assert.equal(await allow(deployed, path, origin), null, `${path} from ${origin}, deployed`);
    }
    assert.equal(await allow(deployed, path, SITE), SITE, `${path} from the site, deployed`);
  }
});
