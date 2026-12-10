// The FCM adapter (#481, protocol "Each Kind's Request"): an FCM HTTP v1 send, authorised
// with an OAuth 2.0 access token from the service account (the FCM_SERVICE_ACCOUNT secret),
// against a fake of Google's token endpoint and of FCM (a stand-in for fetch). The keys are
// made here and thrown away.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";

const { fcmSender, serviceAccountOf, fcmGone, TOKEN_URL, SCOPE, fcmAdapter } = await import("../src/fcm.ts");

/** A service account's JSON key, as Google gives it, with a throwaway RSA key. */
function account(more = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const json = {
    type: "service_account",
    project_id: "pops-radio-test",
    private_key_id: "0123456789abcdef",
    private_key: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    client_email: "fcm-sender@pops-radio-test.iam.gserviceaccount.com",
    token_uri: "https://oauth2.googleapis.com/token",
    ...more,
  };
  return { json, text: JSON.stringify(json), publicKey };
}

const DEVICE = "dQw4w9WgXcQ:APA91bH-x7";
const REF = "3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21";
const TURN = "9b2e4c1d7a3f5e60";
const part = (s) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

/**
 * A fake Google: the token endpoint grants `access-<n>` for `expires` seconds, and FCM
 * answers `fcm` (a status and an error body, or a function of the request).
 */
function fakeGoogle({ fcm = { status: 200 }, grant = { status: 200 }, expires = 3599 } = {}) {
  const grants = [];
  const sends = [];
  const fn = async (url, init) => {
    url = String(url);
    if (url === TOKEN_URL) {
      grants.push({ url, method: init.method, headers: new Headers(init.headers), body: String(init.body) });
      if (grant.status !== 200) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: grant.status });
      return Response.json({ access_token: `access-${grants.length}`, expires_in: expires, token_type: "Bearer" });
    }
    const r = { url, method: init.method, headers: new Headers(init.headers), body: JSON.parse(init.body) };
    sends.push(r);
    const a = typeof fcm === "function" ? fcm(r) : fcm;
    if (a.throws) throw new TypeError(a.throws);
    return a.status === 200 ? Response.json({ name: "projects/pops-radio-test/messages/1" }) : new Response(a.body ?? null, { status: a.status });
  };
  return { grants, sends, fn };
}

/** FCM's error body for `status`, with its FcmError code. */
const fcmError = (code, status, errorCode) =>
  JSON.stringify({
    error: { code, message: "Requested entity was not found.", status, details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode }] },
  });

test("a push is a data-only FCM v1 send to the project, high priority, collapsed by the Channel, for an hour", async () => {
  const sa = account();
  const g = fakeGoogle();
  const send = fcmSender(serviceAccountOf(sa.text), g.fn);
  assert.deepEqual(await send.send(DEVICE, { ref: REF, event: "turn", turn: TURN }), { status: 200 });
  const [r] = g.sends;
  assert.equal(r.url, "https://fcm.googleapis.com/v1/projects/pops-radio-test/messages:send");
  assert.equal(r.method, "POST");
  assert.equal(r.headers.get("authorization"), "Bearer access-1");
  assert.equal(r.headers.get("content-type"), "application/json");
  assert.deepEqual(r.body, {
    message: {
      token: DEVICE,
      data: { overline: `{"ref":"${REF}","event":"turn","turn":"${TURN}"}` },
      android: { priority: "HIGH", ttl: "3600s", collapse_key: REF },
    },
  });
  assert.equal(r.body.message.notification, undefined, "data-only: no notification block");
});

test("a quiet update is NORMAL priority and carries quiet in the payload", async () => {
  const g = fakeGoogle();
  await fcmSender(serviceAccountOf(account().text), g.fn).send(DEVICE, { ref: REF, event: "transcript", turn: TURN, quiet: true });
  const m = g.sends[0].body.message;
  assert.equal(m.android.priority, "NORMAL");
  assert.deepEqual(JSON.parse(m.data.overline), { ref: REF, event: "transcript", turn: TURN, quiet: true });
});

test("the token grant is a JWT bearer grant: RS256, signed with the service account's key, for FCM's scope", async () => {
  const sa = account();
  const g = fakeGoogle();
  const now = 1_800_000_000_000;
  await fcmSender(serviceAccountOf(sa.text), g.fn, () => now).send(DEVICE, { ref: REF, event: "turn", turn: TURN });
  const [grant] = g.grants;
  assert.equal(grant.url, "https://oauth2.googleapis.com/token");
  assert.equal(grant.method, "POST");
  assert.equal(grant.headers.get("content-type"), "application/x-www-form-urlencoded");
  const form = new URLSearchParams(grant.body);
  assert.equal(form.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
  const [h, c, s] = form.get("assertion").split(".");
  assert.deepEqual(part(h), { alg: "RS256", typ: "JWT", kid: "0123456789abcdef" });
  assert.deepEqual(part(c), {
    iss: "fcm-sender@pops-radio-test.iam.gserviceaccount.com",
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now / 1000,
    exp: now / 1000 + 3600,
  });
  assert.equal(SCOPE, "https://www.googleapis.com/auth/firebase.messaging");
  assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), sa.publicKey, Buffer.from(s, "base64url")), "the signature verifies with the key's public half");
});

test("the access token is reused until shortly before it expires, then granted again", async () => {
  const sa = account();
  const g = fakeGoogle({ expires: 3599 });
  let now = 1_800_000_000_000;
  const send = fcmSender(serviceAccountOf(sa.text), g.fn, () => now);
  const p = { ref: REF, event: "turn", turn: TURN };
  await send.send(DEVICE, p);
  now += 50 * 60 * 1000;
  await send.send(DEVICE, p);
  assert.equal(g.grants.length, 1, "the same token 50 minutes on");
  now += 9 * 60 * 1000; // 59 minutes: within the last minutes of its hour
  await send.send(DEVICE, p);
  assert.equal(g.grants.length, 2, "a new one before it expires");
  assert.deepEqual(g.sends.map((r) => r.headers.get("authorization")), ["Bearer access-1", "Bearer access-1", "Bearer access-2"]);
});

test("pushes sent at once share one grant", async () => {
  const g = fakeGoogle();
  const send = fcmSender(serviceAccountOf(account().text), g.fn);
  const p = { ref: REF, event: "turn", turn: TURN };
  await Promise.all([send.send(DEVICE, p), send.send(`${DEVICE}2`, p), send.send(`${DEVICE}3`, p)]);
  assert.equal(g.grants.length, 1);
  assert.equal(g.sends.length, 3);
});

test("a token FCM refuses (401) is granted again for the next push", async () => {
  let refuse = true;
  const g = fakeGoogle({ fcm: () => (refuse ? { status: 401, body: JSON.stringify({ error: { code: 401, status: "UNAUTHENTICATED" } }) } : { status: 200 }) });
  const send = fcmSender(serviceAccountOf(account().text), g.fn);
  const p = { ref: REF, event: "turn", turn: TURN };
  assert.deepEqual(await send.send(DEVICE, p), { status: 401, reason: "UNAUTHENTICATED" });
  refuse = false;
  assert.deepEqual(await send.send(DEVICE, p), { status: 200 });
  assert.equal(g.grants.length, 2);
});

test("a refused grant sends nothing, comes back as status 0, and is tried again next time", async () => {
  const g = fakeGoogle({ grant: { status: 400 } });
  const send = fcmSender(serviceAccountOf(account().text), g.fn);
  const logged = [];
  const error = console.error;
  console.error = (...a) => logged.push(a.join(" "));
  try {
    const a = await send.send(DEVICE, { ref: REF, event: "turn", turn: TURN });
    assert.equal(a.status, 0);
    assert.match(a.reason, /token grant 400/);
    await send.send(DEVICE, { ref: REF, event: "turn", turn: TURN });
  } finally {
    console.error = error;
  }
  assert.equal(g.sends.length, 0);
  assert.equal(g.grants.length, 2);
});

test("FCM's answers come back with its error code; UNREGISTERED and SENDER_ID_MISMATCH are gone, 400, 429 and 5xx aren't", async () => {
  const cases = [
    [{ status: 404, body: fcmError(404, "NOT_FOUND", "UNREGISTERED") }, { status: 404, reason: "UNREGISTERED" }, true],
    [{ status: 403, body: fcmError(403, "PERMISSION_DENIED", "SENDER_ID_MISMATCH") }, { status: 403, reason: "SENDER_ID_MISMATCH" }, true],
    [{ status: 400, body: fcmError(400, "INVALID_ARGUMENT", "INVALID_ARGUMENT") }, { status: 400, reason: "INVALID_ARGUMENT" }, false],
    [{ status: 429, body: fcmError(429, "RESOURCE_EXHAUSTED", "QUOTA_EXCEEDED") }, { status: 429, reason: "QUOTA_EXCEEDED" }, false],
    [{ status: 503, body: fcmError(503, "UNAVAILABLE", "UNAVAILABLE") }, { status: 503, reason: "UNAVAILABLE" }, false],
    [{ status: 500, body: "<html>oops</html>" }, { status: 500 }, false],
    [{ status: 404 }, { status: 404 }, false],
  ];
  for (const [fcm, want, gone] of cases) {
    const answer = await fcmSender(serviceAccountOf(account().text), fakeGoogle({ fcm }).fn).send(DEVICE, { ref: REF, event: "turn", turn: TURN });
    assert.deepEqual(answer, want);
    assert.equal(fcmGone(answer), gone, `${want.status} ${want.reason ?? ""}`);
  }
  // Without the FcmError detail, the status's own name stands.
  const bare = await fcmSender(serviceAccountOf(account().text), fakeGoogle({ fcm: { status: 404, body: JSON.stringify({ error: { code: 404, status: "NOT_FOUND" } }) } }).fn).send(DEVICE, {
    ref: REF,
    event: "turn",
    turn: TURN,
  });
  assert.deepEqual(bare, { status: 404, reason: "NOT_FOUND" });
  assert.equal(fcmGone(bare), false);
});

test("a failed fetch is status 0, logged without the device token", async () => {
  const logged = [];
  const error = console.error;
  console.error = (...a) => logged.push(a.join(" "));
  try {
    const g = fakeGoogle({ fcm: { throws: `network lost sending to ${DEVICE}` } });
    assert.deepEqual(await fcmSender(serviceAccountOf(account().text), g.fn).send(DEVICE, { ref: REF, event: "turn", turn: TURN }), {
      status: 0,
      reason: "network lost sending to <token>",
    });
  } finally {
    console.error = error;
  }
  assert.equal(logged.length, 1);
  assert.ok(!logged[0].includes(DEVICE));
});

test("nothing logged carries the key, the JWT or the access token", async () => {
  const sa = account();
  const logged = [];
  const [log, error, warn] = [console.log, console.error, console.warn];
  console.log = console.error = console.warn = (...a) => logged.push(a.map(String).join(" "));
  const g = fakeGoogle({ fcm: { status: 401, body: "{}" } });
  try {
    await fcmSender(serviceAccountOf(sa.text), g.fn).send(DEVICE, { ref: REF, event: "turn", turn: TURN });
    await fcmSender(serviceAccountOf(sa.text), fakeGoogle({ grant: { status: 401 } }).fn).send(DEVICE, { ref: REF, event: "turn", turn: TURN });
  } finally {
    [console.log, console.error, console.warn] = [log, error, warn];
  }
  const jwt = new URLSearchParams(g.grants[0].body).get("assertion");
  const body = sa.json.private_key.split("\n")[1];
  for (const l of logged) {
    assert.ok(!l.includes(jwt.split(".")[2]), "no JWT");
    assert.ok(!l.includes(body), "no key");
    assert.ok(!l.includes("access-"), "no access token");
  }
});

test("the service account is read from its JSON; anything else is no account", () => {
  const sa = account();
  assert.deepEqual(serviceAccountOf(sa.text), { projectId: "pops-radio-test", clientEmail: sa.json.client_email, privateKey: sa.json.private_key, keyId: "0123456789abcdef" });
  for (const bad of [undefined, "", "not json", "{}", JSON.stringify({ ...sa.json, private_key: "" }), JSON.stringify({ ...sa.json, project_id: 7 }), JSON.stringify({ ...sa.json, client_email: undefined })]) {
    assert.equal(serviceAccountOf(bad), null, String(bad));
  }
  // A key id is optional.
  assert.equal(serviceAccountOf(JSON.stringify({ ...sa.json, private_key_id: undefined })).keyId, undefined);
});

test("the adapter is off without the secret, and says so once", async () => {
  const logged = [];
  const log = console.log;
  console.log = (...a) => logged.push(a.join(" "));
  try {
    assert.equal(fcmAdapter.ready({}), false);
    assert.equal(fcmAdapter.ready({}), false);
    assert.equal(fcmAdapter.ready({ FCM_SERVICE_ACCOUNT: "not json" }), false);
    assert.equal(fcmAdapter.ready({ FCM_SERVICE_ACCOUNT: account().text }), true);
  } finally {
    console.log = log;
  }
  assert.equal(logged.filter((l) => l.includes("FCM_SERVICE_ACCOUNT")).length, 1, logged.join("\n"));
  assert.ok(!logged.some((l) => l.includes("not json")), "never the secret's contents");
});

test("the adapter sends through the secret's account, to the Radio's token", async () => {
  const sa = account();
  const g = fakeGoogle({ fcm: { status: 404, body: fcmError(404, "NOT_FOUND", "UNREGISTERED") } });
  const real = globalThis.fetch;
  globalThis.fetch = g.fn;
  try {
    const answer = await fcmAdapter.send({ FCM_SERVICE_ACCOUNT: sa.text }, { radio: "r1", kind: "fcm", token: DEVICE, refs: [REF], notify: "turns" }, { ref: REF, event: "turn", turn: TURN });
    assert.deepEqual(answer, { status: 404, reason: "UNREGISTERED" });
    assert.ok(fcmAdapter.gone(answer));
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(g.sends[0].body.message.token, DEVICE);
});
