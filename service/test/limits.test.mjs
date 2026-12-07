// The service's limits on sizes, rates and counts (src/limits.ts): Persons and Invites per
// Account, request bodies read only up to a size, Pairing codes tried per Account, the
// Access keys fetched again at most once a minute, a key in no Account remembered briefly,
// and Member names that are plain text. The real Worker, directory and registers
// (accounts-world.mjs, paired-world.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { world as accountsWorld, FIRST, TOKEN } from "./accounts-world.mjs";
import { world as pairedWorld } from "./paired-world.mjs";
import { testRadio } from "./pair-radio.mjs";

const { MOST_PERSONS, MOST_INVITES, CODE_MISSES_AN_HOUR, JSON_BODY_MOST, PUSH_BODY_MOST, BETA_BODY_MOST, CERTS_REFETCH_MS, NOT_PAIRED_MS, readCapped } = await import("../src/limits.ts");
const { validName } = await import("../src/params.ts");
const { accessPerson } = await import("../src/access.ts");

const OWNER = "chris@example.com";
const HOST = "https://pops-api.chrisbarlow.nz";
const HOUR = 60 * 60 * 1000;
const json = async (r) => ({ status: r.status, ...(r.status === 204 ? {} : await r.json()) });

/** A body of `size` bytes that streams in 1 KB chunks with no Content-Length, counting what was pulled from it. */
function stream(size) {
  const pulled = { bytes: 0 };
  let left = size;
  const body = new ReadableStream({
    pull(c) {
      if (left <= 0) return c.close();
      const n = Math.min(1024, left);
      left -= n;
      pulled.bytes += n;
      c.enqueue(new Uint8Array(n).fill(0x20));
    },
  });
  return { body, pulled };
}

// Bodies.

test("readCapped reads a body up to its limit, and stops reading one over it", async () => {
  const small = new Request(HOST, { method: "POST", body: "x".repeat(100) });
  assert.equal((await readCapped(small, 100)).byteLength, 100);
  const empty = new Request(HOST, { method: "POST" });
  assert.equal((await readCapped(empty, 100)).byteLength, 0);

  const big = stream(10 * 1024 * 1024);
  assert.equal(await readCapped(new Request(HOST, { method: "POST", body: big.body, duplex: "half" }), 4096), null);
  assert.ok(big.pulled.bytes <= 4096 + 2048, `pulled only ${big.pulled.bytes} bytes of 10 MB`);

  const said = new Request(HOST, { method: "POST", body: "x", headers: { "Content-Length": "999999" } });
  assert.equal(await readCapped(said, 4096), null, "a Content-Length over the limit is refused before reading");
});

test("the Radio routes refuse a body over their limit without reading it all: 400, or 413 for /transcribe", async () => {
  const w = await pairedWorld();
  const radio = await testRadio();
  for (const [path, most] of [["/radio/pair", JSON_BODY_MOST], ["/radio/sign-out", JSON_BODY_MOST], ["/radio/push", PUSH_BODY_MOST]]) {
    const big = stream(5 * 1024 * 1024);
    // Signed over some other body: the size is refused before the signature is checked.
    const url = new URL(await radio.signUrl("POST", HOST + path, "{}"));
    const r = await w.call(url.pathname + url.search, { method: "POST", rawBody: big.body, headers: { "Content-Type": "application/json" } });
    assert.equal(r.status, 400, path);
    assert.match((await r.json()).error, /body/i, path);
    assert.ok(big.pulled.bytes <= most + 2048, `${path} pulled only ${big.pulled.bytes} bytes`);
  }
  // /transcribe, signed, with no Content-Length: 413 once past the longest Turn's WAV.
  const wav = stream(5 * 1024 * 1024);
  const url = new URL(await radio.signUrl("POST", `${HOST}/transcribe`, "", { query: "ref=x&who=1&spurt=1" }));
  const r = await w.call(url.pathname + url.search, { method: "POST", rawBody: wav.body, headers: { "Content-Type": "audio/wav" } });
  assert.equal(r.status, 413);
  assert.ok(wav.pulled.bytes < 4 * 1024 * 1024, `/transcribe pulled only ${wav.pulled.bytes} bytes`);
});

test("a body at the limit still reaches the route's own checks", async () => {
  const w = await pairedWorld();
  const radio = await testRadio();
  const body = JSON.stringify({ alg: "Ed25519", model: "R1", pad: "x".repeat(JSON_BODY_MOST - 60) });
  assert.ok(body.length <= JSON_BODY_MOST);
  const url = new URL(await radio.signUrl("POST", `${HOST}/radio/pair`, body));
  const r = await w.call(url.pathname + url.search, { method: "POST", rawBody: body, headers: { "Content-Type": "application/json" } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).state, "waiting");
});

test("the beta form refuses a body over its limit", async () => {
  const w = accountsWorld();
  const big = stream(5 * 1024 * 1024);
  const r = await w.call("/beta/apply", { method: "POST", rawBody: big.body, headers: { "Content-Type": "application/json" } });
  assert.equal(r.status, 413);
  assert.ok(big.pulled.bytes <= BETA_BODY_MOST + 2048, `pulled only ${big.pulled.bytes} bytes`);
});

// Persons and Invites per Account.

/** The first Account, moved in, with `n` Persons in all. */
async function filled(n) {
  const w = accountsWorld();
  assert.equal((await w.call("/admin/channels", { token: TOKEN })).status, 200);
  const reg = w.register(FIRST);
  for (let i = reg.people().length; i < n; i++) assert.equal(typeof reg.add(`p${i}@example.com`, "none", [], OWNER), "object");
  const api = (path, opts = {}) => w.call(`/portal/api${path}`, { as: OWNER, ...opts }).then(json);
  return { w, reg, api };
}

test(`an Account has at most ${MOST_PERSONS} Persons: adding one more is 409, and adds and indexes nothing`, async () => {
  const { reg, api, w } = await filled(MOST_PERSONS - 1);
  assert.equal((await api("/people", { method: "POST", body: { who: "last@example.com", role: "none", channels: [] } })).status, 201);
  const over = await api("/people", { method: "POST", body: { who: "over@example.com", role: "none", channels: [] } });
  assert.equal(over.status, 409);
  assert.match(over.error, new RegExp(`${MOST_PERSONS} Persons`));
  assert.equal(reg.people().length, MOST_PERSONS);
  assert.equal(reg.roleOf("over@example.com"), null);
  assert.equal(w.directorySql().exec("SELECT COUNT(*) AS n FROM persons WHERE who = 'over@example.com'").one().n, 0);
  // Nor can they be invited, since they couldn't join.
  assert.equal((await api("/invites", { method: "POST", body: { email: "over@example.com", role: "none", channels: [] } })).status, 409);
});

test("an Invite accepted into a full Account is refused, and stays pending", async () => {
  const { reg, api, w } = await filled(MOST_PERSONS - 1);
  const made = await api("/invites", { method: "POST", body: { email: "inv@example.com", role: "none", channels: [] } });
  assert.equal(made.status, 201);
  reg.add("filler@example.com", "none", [], OWNER);
  const token = new URL(made.link).searchParams.get("invite");
  const accepted = await w.call("/portal/api/invites/accept", { method: "POST", as: "inv@example.com", body: { token } }).then(json);
  assert.equal(accepted.status, 409);
  assert.equal(reg.roleOf("inv@example.com"), null);
  assert.deepEqual((await api("/invites")).list.map((i) => i.email), ["inv@example.com"], "the Invite still works once there's room");
});

test(`an Account has at most ${MOST_INVITES} pending Invites: one more is 409 until one is revoked`, async () => {
  const { api } = await filled(2);
  const ids = [];
  for (let i = 0; i < MOST_INVITES; i++) {
    const made = await api("/invites", { method: "POST", body: { email: `i${i}@example.com`, role: "none", channels: [] } });
    assert.equal(made.status, 201, `Invite ${i}`);
    ids.push(made.id);
  }
  const over = await api("/invites", { method: "POST", body: { email: "over@example.com", role: "none", channels: [] } });
  assert.equal(over.status, 409);
  assert.match(over.error, new RegExp(`${MOST_INVITES} pending Invites`));
  assert.equal((await api("/invites")).list.length, MOST_INVITES);
  assert.equal((await api(`/invites/${ids[0]}`, { method: "DELETE" })).status, 204);
  assert.equal((await api("/invites", { method: "POST", body: { email: "over@example.com", role: "none", channels: [] } })).status, 201);
});

// Pairing codes.

test(`an Account's Admins may try ${CODE_MISSES_AN_HOUR} codes an hour that match no Radio; then every code is 429 for the hour`, async () => {
  const w = await pairedWorld();
  const kitchen = await w.make("kitchen");
  const portal = (path, opts = {}) => w.call(`/portal/api${path}`, { as: OWNER, ...opts });
  const radio = await testRadio();
  const body = JSON.stringify({ alg: "Ed25519", model: "R1" });
  const url = new URL(await radio.signUrl("POST", `${HOST}/radio/pair`, body));
  const { code } = await (await w.call(url.pathname + url.search, { method: "POST", rawBody: body, headers: { "Content-Type": "application/json" } })).json();

  // A code that isn't well formed matches nothing, and costs nothing.
  for (let i = 0; i < 30; i++) assert.equal((await portal("/radios/code/0O1IL0")).status, 400);
  const wrong = code === "222222" ? "333333" : "222222";
  for (let i = 0; i < CODE_MISSES_AN_HOUR / 2; i++) assert.equal((await portal(`/radios/code/${wrong}`)).status, 404);
  for (let i = 0; i < CODE_MISSES_AN_HOUR / 2; i++) {
    assert.equal((await portal("/radios", { method: "POST", body: { code: wrong, name: "Kitchen R1", channels: [kitchen.ref] } })).status, 404);
  }
  const looked = await portal(`/radios/code/${code}`);
  assert.equal(looked.status, 429, "even the right code, once over");
  assert.ok(Number(looked.headers.get("Retry-After")) > 0);
  assert.match((await looked.json()).error, /codes/);
  assert.equal((await portal("/radios", { method: "POST", body: { code, name: "Kitchen R1", channels: [kitchen.ref] } })).status, 429);
  // Bea's Account is its own.
  assert.equal((await w.call(`/portal/api/radios/code/${code}`, { as: "bea@example.com" })).status, 200);

  // An hour on it's open again. (The stand-in clock moves the Account's hour, not the code's ten minutes.)
  w.clock.ahead += HOUR;
  assert.equal((await portal(`/radios/code/${code}`)).status, 200);
});

// The Access team's keys.

test("a token with a key id Access doesn't publish fetches the keys again at most once a minute", async () => {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const team = `refetch-${Math.random().toString(36).slice(2)}.cloudflareaccess.com`;
  const env = { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: "aud" };
  let published = [{ ...jwk, kid: "k1" }];
  let fetches = 0;
  const real = { fetch: globalThis.fetch, now: Date.now };
  let ahead = 0;
  globalThis.fetch = async () => (fetches++, Response.json({ keys: published }));
  Date.now = () => real.now() + ahead;
  try {
    const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const token = async (kid) => {
      const now = Math.floor(Date.now() / 1000);
      const head = `${part({ alg: "RS256", kid })}.${part({ aud: ["aud"], iss: `https://${team}`, email: "a@example.com", iat: now, exp: now + 3600 })}`;
      const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(head));
      return `${head}.${Buffer.from(sig).toString("base64url")}`;
    };
    assert.equal(await accessPerson(await token("k1"), env), "a@example.com");
    assert.equal(fetches, 1);
    for (let i = 0; i < 20; i++) assert.equal(await accessPerson(await token(`made-up-${i}`), env), null);
    assert.equal(fetches, 1, "unknown key ids inside the minute fetch nothing");

    // Access publishes a new key: a token signed with it is let in once the minute is up.
    published = [...published, { ...jwk, kid: "k2" }];
    ahead += CERTS_REFETCH_MS + 1;
    assert.equal(await accessPerson(await token("k2"), env), "a@example.com");
    assert.equal(fetches, 2);
  } finally {
    globalThis.fetch = real.fetch;
    Date.now = real.now;
  }
});

// A key in no Account.

test("a key in no Account is remembered briefly, so its requests don't all reach the Directory", async () => {
  const w = await pairedWorld();
  const dir = w.env.DIRECTORY.get();
  const asked = [];
  const real = dir.radioOfKey.bind(dir);
  dir.radioOfKey = async (key) => (asked.push(key), real(key));
  const stranger = await testRadio();
  const get = async (radio) => {
    const url = new URL(await radio.signUrl("GET", `${HOST}/radio/channels`));
    return w.call(url.pathname + url.search);
  };
  for (let i = 0; i < 5; i++) {
    const r = await get(stranger);
    assert.equal(r.status, 403);
    assert.deepEqual(await r.json(), { error: "Not paired" });
  }
  assert.equal(asked.filter((k) => k === stranger.key).length, 1);

  // A Radio that hears it was paired reaches its Channels at once.
  const kitchen = await w.make("kitchen");
  const radio = await testRadio();
  const body = JSON.stringify({ alg: "Ed25519", model: "R1" });
  const pairOnce = async () => {
    const url = new URL(await radio.signUrl("POST", `${HOST}/radio/pair`, body));
    return (await w.call(url.pathname + url.search, { method: "POST", rawBody: body, headers: { "Content-Type": "application/json" } })).json();
  };
  const { code } = await pairOnce();
  assert.equal((await get(radio)).status, 403);
  assert.equal((await w.call("/portal/api/radios", { method: "POST", as: OWNER, body: { code, name: "Kitchen R1", channels: [kitchen.ref] } })).status, 201);
  await sleep(2001); // past /radio/pair's one every 2 s
  assert.equal((await pairOnce()).state, "paired");
  assert.equal((await get(radio)).status, 200, "inside NOT_PAIRED_MS, as /radio/pair said it is paired");
  assert.ok(NOT_PAIRED_MS <= 30_000);
});

// Names.

test("a Member name is plain text: no controls, zero-width or bidi characters, or line separators", () => {
  for (const good of ["Mum", "Grandma's R1", "Ngā mihi", "李雷", "Café", "👨\u200d👩\u200d👧 Kitchen", "👍🏽", "🏳️\u200d🌈", "x".repeat(32)]) assert.ok(validName(good), good);
  for (const bad of [
    "",
    "x".repeat(33),
    "Mum\u0000",
    "Mum\n",
    "Mum\u007f",
    "Mum\u0085",
    "Mu\u200bm",
    "Mum\u200d",
    "\u200dMum",
    "Mum\u2060",
    "\ufeffMum",
    "\u202eMum",
    "Mum\u2066",
    "Mum\u200e",
    "Mum\u2028",
    "Mum\u2029",
    "Mum\u00ad",
    "Mum\ud800",
  ]) {
    assert.ok(!validName(bad), JSON.stringify(bad));
  }
});

test("joining by name and an Admin naming a Radio take the same rule", async () => {
  const a = accountsWorld();
  assert.equal(await a.join("family", encodeURIComponent("Mu\u200bm")), "400 Bad channel or name");
  assert.equal(await a.join("family", encodeURIComponent("Mum")), "family");
  const w = await pairedWorld();

  const kitchen = await w.make("kitchen");
  const radio = await testRadio();
  const body = JSON.stringify({ alg: "Ed25519", model: "R1" });
  const url = new URL(await radio.signUrl("POST", `${HOST}/radio/pair`, body));
  const { code } = await (await w.call(url.pathname + url.search, { method: "POST", rawBody: body, headers: { "Content-Type": "application/json" } })).json();
  const named = await w.call("/portal/api/radios", { method: "POST", as: OWNER, body: { code, name: "Kitchen\u202e R1", channels: [kitchen.ref] } });
  assert.equal(named.status, 400);
});
