// The Web Push adapter (#480, RFC 0009, protocol "Each Kind's Request"): RFC 8291's
// aes128gcm encryption against the RFC's own example (its Appendix A), the VAPID JWT
// (RFC 8292) against the RFC's example token and our own signing, and a round trip
// through a local push receiver that checks the request and decrypts it with the
// subscription's keys, as a browser would. No browser vendor is needed, and no key is in
// the repo: every key but the RFCs' published examples is made fresh by the test.
import { test } from "node:test";
import assert from "node:assert/strict";

const { encrypt, vapidJwt, webPushSender, WEBPUSH, TTL_S, JWT_S } = await import("../src/webpush.ts");
const { ADAPTERS, pushKinds, vapidPublicKey, notify } = await import("../src/notifier.ts");

const b64 = (s) => new Uint8Array(Buffer.from(s.replace(/\s+/g, ""), "base64url"));
const u64 = (bytes) => Buffer.from(bytes).toString("base64url");
const utf8 = (s) => new TextEncoder().encode(s);
const subtle = crypto.subtle;

// ---- RFC 8291, Appendix A ----

const A = {
  plaintext: "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  header: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z 9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml mlMoZIIgDll6e3vCYLocInmYWAmS6Tlz AC8wEqKK6PBru3jl7A8",
  ciphertext: "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrd irN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs bI_0LpXMuGvnzQ",
};

/** A P-256 private key from its raw `d` and uncompressed public point, as WebCrypto takes it. */
async function privateKey(d, pub, usage) {
  const p = b64(pub);
  const jwk = { kty: "EC", crv: "P-256", d, x: u64(p.slice(1, 33)), y: u64(p.slice(33, 65)) };
  return usage === "ecdh" ? subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]) : subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

test("RFC 8291 Appendix A: the example's keys and salt give the example's message, byte for byte", async () => {
  const server = { privateKey: await privateKey(A.asPrivate, A.asPublic, "ecdh"), publicKey: b64(A.asPublic) };
  const body = await encrypt(b64(A.plaintext), { p256dh: u64(b64(A.uaPublic)), auth: A.auth }, { salt: b64(A.salt), server });
  assert.equal(u64(body.slice(0, 86)), u64(b64(A.header)), "the 86-octet header: salt, rs 4096, idlen 65, the server's key");
  assert.equal(u64(body.slice(86)), u64(b64(A.ciphertext)), "one aes128gcm record");
  assert.equal(u64(body), u64(new Uint8Array([...b64(A.header), ...b64(A.ciphertext)])));
});

// ---- The local push receiver: what a browser does with a push (RFC 8291 section 3, RFC 8188) ----

/** A browser's subscription: its own key pair and auth secret, made fresh. */
async function browser(endpoint = "https://fcm.googleapis.com/fcm/send/eW1Q-test") {
  const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { pair, pub, auth, sub: { endpoint, keys: { p256dh: u64(pub), auth: u64(auth) } } };
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** Decrypts one aes128gcm Web Push message with the browser's keys: the plaintext, or it throws. */
async function decrypt(body, ua) {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  assert.equal(idlen, 65, "keyid is the server's uncompressed P-256 point");
  assert.equal(rs, 4096);
  const record = body.slice(21 + idlen);
  assert.ok(record.length <= rs, "one record");
  const asKey = await subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: asKey }, ua.pair.privateKey, 256));
  const ikm = await hkdf(ua.auth, ecdh, new Uint8Array([...utf8("WebPush: info\0"), ...ua.pub, ...asPublic]), 32);
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const key = await subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const padded = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, record));
  let end = padded.length - 1;
  while (padded[end] === 0) end--;
  assert.equal(padded[end], 2, "the last record's delimiter");
  return new TextDecoder().decode(padded.slice(0, end));
}

/** Checks a VAPID JWT's ES256 signature with the raw public key `k`: its claims, if it verifies. */
async function verifyJwt(t, k) {
  const [h, p, s] = t.split(".");
  const key = await subtle.importKey("raw", b64(k), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64(s), utf8(`${h}.${p}`)), "the JWT's signature verifies with k");
  return { header: JSON.parse(Buffer.from(h, "base64url")), claims: JSON.parse(Buffer.from(p, "base64url")) };
}

/**
 * The local push receiver: a stand-in for fetch that takes each push as a push service
 * would, checks its VAPID, decrypts it with `ua`'s keys, and answers `status`.
 */
function receiver(ua, status = 201) {
  const got = [];
  const fn = async (url, init) => {
    const headers = new Headers(init.headers);
    const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.get("authorization")) ?? [];
    const jwt = await verifyJwt(t, k);
    const body = new Uint8Array(init.body);
    got.push({ url: String(url), method: init.method, redirect: init.redirect, headers, jwt, k, size: body.length, payload: JSON.parse(await decrypt(body, ua)) });
    return new Response(null, { status });
  };
  return { got, fn };
}

// ---- VAPID (RFC 8292) ----

test("RFC 8292 section 2.4: the example token verifies with its key, and our check reads its claims", async () => {
  const t = "eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1haWx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA";
  const k = "BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs";
  const { header, claims } = await verifyJwt(t, k);
  assert.deepEqual(header, { typ: "JWT", alg: "ES256" });
  assert.deepEqual(claims, { aud: "https://push.example.net", exp: 1453523768, sub: "mailto:push@example.com" });
});

/** A VAPID key pair as the secrets hold it: base64url of the raw public point and of `d`. Made fresh. */
async function vapidKeys() {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await subtle.exportKey("jwk", pair.privateKey);
  return { VAPID_PUBLIC_KEY: u64(new Uint8Array(await subtle.exportKey("raw", pair.publicKey))), VAPID_PRIVATE_KEY: jwk.d };
}

test("the VAPID JWT is ES256, {typ, alg} and {aud origin, exp 12 h, sub}, and verifies with the public key", async () => {
  const keys = await vapidKeys();
  const now = Date.UTC(2026, 11, 7, 9, 0, 0);
  const t = await vapidJwt({ ...keys, VAPID_SUBJECT: "mailto:pops@example.com" }, "https://fcm.googleapis.com", now);
  const { header, claims } = await verifyJwt(t, keys.VAPID_PUBLIC_KEY);
  assert.deepEqual(header, { typ: "JWT", alg: "ES256" });
  assert.deepEqual(claims, { aud: "https://fcm.googleapis.com", exp: now / 1000 + 12 * 3600, sub: "mailto:pops@example.com" });
  assert.equal(JWT_S, 12 * 3600);
  assert.ok(JWT_S <= 24 * 3600, "RFC 8292: at most 24 hours ahead");
});

test("a JWT is reused for each push service's origin, and a new one is made before the old one has an hour left", async () => {
  const keys = await vapidKeys();
  const config = { ...keys, VAPID_SUBJECT: "mailto:pops@example.com" };
  const t0 = Date.UTC(2026, 11, 7, 9, 0, 0);
  const first = await vapidJwt(config, "https://fcm.googleapis.com", t0);
  assert.equal(await vapidJwt(config, "https://fcm.googleapis.com", t0 + 10 * 3600_000), first, "reused 10 hours on");
  assert.notEqual(await vapidJwt(config, "https://updates.push.services.mozilla.com", t0), first, "another push service, another aud");
  const later = await vapidJwt(config, "https://fcm.googleapis.com", t0 + 11.5 * 3600_000);
  assert.notEqual(later, first, "made again with under an hour left");
  assert.equal((await verifyJwt(later, keys.VAPID_PUBLIC_KEY)).claims.exp, (t0 + 11.5 * 3600_000) / 1000 + 12 * 3600);
});

// ---- The request ----

const REF = "3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21";
const TURN = "7b2e4d9a1c3f5e8b0a6d2c4e9f1b3a57";

test("a push is RFC 8030's POST to the endpoint: TTL, Urgency, Topic, aes128gcm, VAPID, and the payload the browser decrypts", async () => {
  const keys = await vapidKeys();
  const ua = await browser();
  const push = receiver(ua);
  const send = webPushSender({ ...keys, VAPID_SUBJECT: "mailto:pops@example.com" }, push.fn);
  assert.deepEqual(await send.send(ua.sub, { ref: REF, event: "turn", turn: TURN }), { status: 201 });
  const [r] = push.got;
  assert.equal(r.url, ua.sub.endpoint);
  assert.equal(r.method, "POST");
  assert.equal(r.redirect, "manual", "never follows a push service elsewhere");
  assert.equal(r.headers.get("ttl"), "3600");
  assert.equal(TTL_S, 3600);
  assert.equal(r.headers.get("urgency"), "high");
  assert.equal(r.headers.get("topic"), REF);
  assert.equal(r.headers.get("content-encoding"), "aes128gcm");
  assert.equal(r.headers.get("content-type"), "application/octet-stream");
  assert.equal(r.k, keys.VAPID_PUBLIC_KEY);
  assert.deepEqual(r.jwt.claims.aud, "https://fcm.googleapis.com", "aud is the endpoint's origin");
  assert.equal(r.jwt.claims.sub, "mailto:pops@example.com");
  assert.deepEqual(r.payload, { ref: REF, event: "turn", turn: TURN }, "the payload, and nothing else");
  assert.ok(r.size < 3993 + 86, "inside RFC 8291's limit");
});

test("a quiet update is Urgency normal, and still carries quiet in the payload", async () => {
  const keys = await vapidKeys();
  const ua = await browser();
  const push = receiver(ua);
  const send = webPushSender({ ...keys, VAPID_SUBJECT: "mailto:pops@example.com" }, push.fn);
  await send.send(ua.sub, { ref: REF, event: "transcript", turn: TURN, quiet: true });
  assert.equal(push.got[0].headers.get("urgency"), "normal");
  assert.deepEqual(push.got[0].payload, { ref: REF, event: "transcript", turn: TURN, quiet: true });
});

test("each push has its own salt and server key, so two of the same payload differ", async () => {
  const keys = await vapidKeys();
  const ua = await browser();
  const bodies = [];
  const send = webPushSender({ ...keys }, async (_u, init) => (bodies.push(u64(new Uint8Array(init.body))), new Response(null, { status: 201 })));
  await send.send(ua.sub, { ref: REF, event: "turn", turn: TURN });
  await send.send(ua.sub, { ref: REF, event: "turn", turn: TURN });
  assert.notEqual(bodies[0].slice(0, 22), bodies[1].slice(0, 22), "salt");
  assert.notEqual(bodies[0], bodies[1]);
});

test("the push service's refusal comes back with its status; an unreachable one is 0, without the endpoint in the reason or the log", async () => {
  const keys = await vapidKeys();
  const ua = await browser("https://updates.push.services.mozilla.com/wpush/v2/gAAAAsecret");
  assert.deepEqual(await webPushSender(keys, async () => new Response("gone", { status: 410 })).send(ua.sub, { ref: REF, event: "turn", turn: TURN }), { status: 410 });
  const logged = [];
  const error = console.error;
  console.error = (...a) => logged.push(a.join(" "));
  try {
    const answer = await webPushSender(keys, async (url) => {
      throw new TypeError(`fetch failed: ${url}`);
    }).send(ua.sub, { ref: REF, event: "turn", turn: TURN });
    assert.equal(answer.status, 0);
    assert.ok(!answer.reason.includes("gAAAAsecret"), answer.reason);
  } finally {
    console.error = error;
  }
  assert.ok(logged.length > 0);
  for (const line of logged) assert.ok(!line.includes("gAAAAsecret") && !line.includes(keys.VAPID_PRIVATE_KEY), line);
});

// ---- The adapter, in the notifier ----

test("the webpush adapter is ready, listed and gives its key only once both VAPID secrets are set; off, it logs once", async () => {
  const keys = await vapidKeys();
  const logged = [];
  const log = console.log;
  console.log = (...a) => logged.push(a.join(" "));
  try {
    assert.equal(ADAPTERS.webpush.ready({}), false);
    assert.equal(ADAPTERS.webpush.ready({ VAPID_PUBLIC_KEY: keys.VAPID_PUBLIC_KEY }), false);
    assert.equal(ADAPTERS.webpush.ready({ VAPID_PRIVATE_KEY: keys.VAPID_PRIVATE_KEY }), false);
    assert.ok(!pushKinds({}).includes("webpush"));
    assert.equal(vapidPublicKey({}), null);
  } finally {
    console.log = log;
  }
  assert.equal(logged.filter((l) => /webpush/.test(l)).length, 1, `logged once: ${logged}`);
  assert.ok(!logged.join("\n").includes(keys.VAPID_PRIVATE_KEY));
  assert.equal(ADAPTERS.webpush.ready(keys), true);
  assert.ok(pushKinds(keys).includes("webpush"));
  assert.equal(vapidPublicKey(keys), keys.VAPID_PUBLIC_KEY);
  assert.equal(ADAPTERS.webpush, WEBPUSH);
});

test("the gone answers are 404 and 410; 400, 413, 429 and 500 keep the subscription", () => {
  for (const status of [404, 410]) assert.equal(ADAPTERS.webpush.gone({ status }), true, String(status));
  for (const status of [0, 400, 403, 413, 429, 500]) assert.equal(ADAPTERS.webpush.gone({ status }), false, String(status));
});

test("a Turn on a Channel reaches a registered browser through the real adapter, which decrypts it; a 410 forgets the subscription", async () => {
  const { world, FIRST } = await import("./paired-world.mjs");
  const w = await world();
  Object.assign(w.env, await vapidKeys(), { VAPID_SUBJECT: "mailto:pops@example.com" });
  const k = await w.make("kitchen");
  const radio = await w.pair("Laptop", [k.ref]);
  const ua = await browser();
  const r = await radio.call("/radio/push", { method: "POST", rawBody: JSON.stringify({ kind: "webpush", token: ua.sub, refs: [k.ref] }), headers: { "Content-Type": "application/json" } });
  assert.equal(r.status, 200);
  const g = await radio.call("/radio/push");
  assert.deepEqual(await g.json(), { kinds: ["webpush"], vapid: w.env.VAPID_PUBLIC_KEY }, "GET /radio/push gives the key");

  const realFetch = globalThis.fetch;
  let push = receiver(ua);
  globalThis.fetch = (u, i) => push.fn(u, i);
  try {
    await notify(w.env, FIRST, { ref: k.ref, event: "turn", turn: TURN, on: [], talker: null });
    assert.equal(push.got.length, 1);
    assert.deepEqual(push.got[0].payload, { ref: k.ref, event: "turn", turn: TURN });
    assert.equal(push.got[0].headers.get("topic"), k.ref);
    assert.equal(w.register(FIRST).pushTokens().length, 1);

    push = receiver(ua, 410);
    await notify(w.env, FIRST, { ref: k.ref, event: "turn", turn: "9".repeat(32), on: [], talker: null });
    assert.equal(push.got.length, 1);
    assert.equal(push.got[0].headers.get("urgency"), "normal", "a second Turn within the minute is a quiet update");
    assert.deepEqual(w.register(FIRST).pushTokens(), [], "the browser dropped it: forgotten");
  } finally {
    globalThis.fetch = realFetch;
  }
});
