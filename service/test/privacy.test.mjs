// Keeping and logging less (docs/protocol.md "Privacy Considerations", beta.html "What we
// keep"): what the Worker writes to its logs, and how long the directory and each
// Account's register keep the emails and answers they no longer need. Through the real
// Worker, directory and registers (accounts-world.mjs, paired-world.mjs), with the
// stand-in clock for the directory and Date.now moved on for a register.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world as pairedWorld, clock, FIRST, TOKEN } from "./paired-world.mjs";
import { beta, APPLICATION, STEWARD } from "./beta-world.mjs";
import { ipHash } from "../src/radio.ts";

const DAY = 24 * 60 * 60 * 1000;
const OWNER = "chris@example.com";
const PAT = "pat@example.com";

/** Every line written to the console while `fn` runs. */
async function logged(fn) {
  const lines = [];
  const kept = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  for (const k of Object.keys(kept)) console[k] = (...a) => lines.push(a.map(String).join(" "));
  try {
    await fn();
  } finally {
    Object.assign(console, kept);
  }
  return lines;
}

test("the Worker's logs name no email, Member, Radio or Channel, and no token: refs and actions only", async () => {
  const w = await pairedWorld();
  let kitchen, nansR1;
  const lines = await logged(async () => {
    kitchen = await w.make("grannys-kitchen");
    const as = { as: OWNER, headers: { "Pops-Account": FIRST } };
    assert.equal((await w.call("/portal/api/people", { method: "POST", ...as, body: { who: PAT, role: "none", channels: [kitchen.ref] } })).status, 201);
    assert.equal((await w.call(`/portal/api/channels/${kitchen.ref}`, { method: "PATCH", ...as, body: { name: "nanas-kitchen" } })).status, 200);
    assert.equal((await w.call("/portal/api/invites", { method: "POST", ...as, body: { email: "sam@example.com", role: "none", channels: [] } })).status, 201);
    nansR1 = await w.pair("Nan's R1", [kitchen.ref]);
    assert.equal((await w.call(`/portal/api/people/${encodeURIComponent(PAT)}`, { method: "DELETE", ...as })).status, 204);
    // A join by name, and a join by reference offering no subprotocol, both of which log.
    await w.call("/channel/nanas-kitchen/ws?name=Grandad", { token: TOKEN, headers: { Upgrade: "websocket" } });
    await nansR1.call(`/ref/${kitchen.ref}/ws`, { headers: { Upgrade: "websocket" } });
  });
  const all = lines.join("\n");
  for (const secret of ["@example.com", "grannys", "nanas", "Grandad", "Nan's R1", TOKEN]) {
    assert.ok(!all.includes(secret), `no log line holds ${JSON.stringify(secret)}:\n${all}`);
  }
  assert.ok(lines.includes(`portal change: renamed ${kitchen.ref}`), `a change is logged by its action and ref:\n${all}`);
  assert.ok(lines.includes(`joined by name: ref=${kitchen.ref}`), `a join by name is logged by the Channel's ref:\n${all}`);
  assert.ok(lines.includes(`no subprotocol: radio=${nansR1.ref} ref=${kitchen.ref}`), `a Radio offering none is logged by its ref:\n${all}`);
  assert.ok(lines.includes("no subprotocol: by name, ref=" + kitchen.ref), `and a join by name offering none by the Channel's ref:\n${all}`);
});

test("the pairing limit's address hash is keyed: HMAC-SHA-256 with IP_HASH_KEY, not a plain SHA-256 anyone can redo", async () => {
  const from = (ip) => new Request("https://pops-api.chrisbarlow.nz/radio/pair", { headers: { "CF-Connecting-IP": ip } });
  const plain = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("overline-pair:203.0.113.7"))).toString("hex").slice(0, 24);
  const keyA = await ipHash(from("203.0.113.7"), { IP_HASH_KEY: "key-a" });
  assert.notEqual(keyA, plain, "not the old unkeyed hash");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("key-a"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("overline-pair:203.0.113.7"))).toString("hex").slice(0, 24);
  assert.equal(keyA, mac, "the HMAC of the address under the key");
  assert.equal(await ipHash(from("203.0.113.7"), { IP_HASH_KEY: "key-a" }), keyA, "the same address, the same hash: the limit still counts it");
  assert.notEqual(await ipHash(from("203.0.113.8"), { IP_HASH_KEY: "key-a" }), keyA, "addresses told apart");
  assert.notEqual(await ipHash(from("203.0.113.7"), { IP_HASH_KEY: "key-b" }), keyA, "another key, another hash");
  // With no key set (wrangler dev), a key made once for the isolate: still keyed, still steady.
  const unset = await ipHash(from("203.0.113.7"), {});
  assert.notEqual(unset, plain);
  assert.equal(await ipHash(from("203.0.113.7"), {}), unset);
});

/** Pat applies, a Steward approves and invites, and Pat accepts: the Application's id. */
async function joined(b) {
  assert.equal((await b.apply(APPLICATION)).status, 201);
  const [{ id }] = (await b.steward("/applications")).list;
  await b.steward(`/applications/${id}`, { method: "PATCH", body: { status: "approved" } });
  const made = await (await b.w.call(`/portal/api/beta/applications/${id}/invite`, { method: "POST", as: STEWARD })).json();
  await b.w.env.DIRECTORY.get().firstAccount();
  const token = new URL(made.link).searchParams.get("invite");
  const r = await b.w.call("/portal/api/invites/accept", { method: "POST", as: PAT, body: { token, name: "The Examples", region: "oc" } });
  assert.equal(r.status, 201);
  return id;
}

test("a joined Application is erased 90 days after joining, with its notes and its used Invite; the Steward record keeps its id only", async () => {
  const b = beta();
  const id = await joined(b);
  await b.steward(`/applications/${id}/notes`, { method: "POST", body: { text: "Lovely family" } });
  b.w.clock.ahead += 90 * DAY - 60_000;
  await b.w.env.DIRECTORY.get().alarm();
  assert.equal(b.rows().length, 1, "a minute before 90 days, it is kept");
  b.w.clock.ahead += 60_000;
  await b.w.env.DIRECTORY.get().alarm();
  assert.equal(b.rows().length, 0, "at 90 days it is erased");
  assert.equal(b.w.directorySql().exec("SELECT COUNT(*) AS n FROM beta_notes").one().n, 0, "its notes too");
  assert.equal(b.w.directorySql().exec("SELECT COUNT(*) AS n FROM invites").one().n, 0, "and its Invite, which held the email");
  const last = b.record().at(-1);
  assert.deepEqual([last.by, last.action, last.application], ["service", "erased", id]);
});

test("an Account's Invite is forgotten 30 days after it was used, revoked or expired; the Account's Invites still pending stay", async () => {
  const b = beta();
  await b.w.env.DIRECTORY.get().firstAccount();
  const make = async (email) => (await b.w.call("/portal/api/invites", { method: "POST", as: OWNER, body: { email, role: "none", channels: [] } })).json();
  const used = await make("used@example.com");
  const revoked = await make("revoked@example.com");
  const expired = await make("expired@example.com");
  assert.equal((await b.w.call("/portal/api/invites/accept", { method: "POST", as: "used@example.com", body: { token: new URL(used.link).searchParams.get("invite") } })).status, 200);
  assert.equal((await b.w.call(`/portal/api/invites/${revoked.id}`, { method: "DELETE", as: OWNER })).status, 204);
  const emails = () => b.w.directorySql().exec("SELECT email FROM invites ORDER BY rowid").toArray().map((r) => r.email);
  assert.deepEqual(emails(), ["used@example.com", "revoked@example.com", "expired@example.com"]);

  b.w.clock.ahead += 30 * DAY - 60_000;
  await b.w.env.DIRECTORY.get().alarm();
  assert.deepEqual(emails(), ["used@example.com", "revoked@example.com", "expired@example.com"], "a minute before 30 days, all are kept");
  b.w.clock.ahead += 60_000;
  await b.w.env.DIRECTORY.get().alarm();
  assert.deepEqual(emails(), ["expired@example.com"], "the used and revoked ones go 30 days on");
  const late = await make("late@example.com");
  b.w.clock.ahead += 7 * DAY; // the 7-day Invite has now been expired 30 days, and the late one has just expired
  await b.w.env.DIRECTORY.get().alarm();
  assert.deepEqual(emails(), ["late@example.com"], "an expired one goes 30 days after it expired");
  assert.ok(late.id);
  assert.ok(b.w.alarms.directory !== null, "and the alarm waits for the next one");
});

test("an expired Invite of an Application still invited stays, so a Steward can resend or revoke it", async () => {
  const b = beta();
  assert.equal((await b.apply(APPLICATION)).status, 201);
  const [{ id }] = (await b.steward("/applications")).list;
  await b.steward(`/applications/${id}`, { method: "PATCH", body: { status: "approved" } });
  await b.w.call(`/portal/api/beta/applications/${id}/invite`, { method: "POST", as: STEWARD });
  b.w.clock.ahead += 60 * DAY;
  await b.w.env.DIRECTORY.get().alarm();
  assert.equal((await b.steward(`/applications/${id}`)).invite?.state, "expired");
});

test("an `access synced` entry keeps the emails it added and removed for 30 days, then only that it synced", async () => {
  const b = beta();
  const dir = b.w.env.DIRECTORY.get();
  const t0 = b.w.env.CLOCK();
  b.w.directorySql().exec(
    "INSERT INTO steward_record (at, by, action, application, emails) VALUES (?, 'service', 'access synced', '', ?)",
    t0, JSON.stringify({ added: ["nan@example.com"], removed: ["old@example.com"] }),
  );
  b.w.clock.ahead += 30 * DAY - 60_000;
  await dir.alarm();
  let [entry] = (await b.steward("/record")).list;
  assert.deepEqual(entry.added, ["nan@example.com"], "kept a minute before 30 days");
  b.w.clock.ahead += 60_000;
  await dir.alarm();
  [entry] = (await b.steward("/record")).list;
  assert.deepEqual(entry, { at: entry.at, by: "service", action: "access synced" }, "then no emails");
  assert.equal(b.w.directorySql().exec("SELECT emails FROM steward_record").one().emails, null);
});

test("a departed Person's email leaves the record of changes 30 days after each entry; those still in it are kept", async () => {
  const time = clock();
  try {
    const w = await pairedWorld();
    const as = { as: OWNER, headers: { "Pops-Account": FIRST } };
    const kitchen = await w.make("kitchen");
    assert.equal((await w.call("/portal/api/people", { method: "POST", ...as, body: { who: PAT, role: "admin", channels: [] } })).status, 201);
    assert.equal((await w.call(`/portal/api/channels/${kitchen.ref}`, { method: "PATCH", as: PAT, headers: { "Pops-Account": FIRST }, body: { name: "pantry" } })).status, 200);
    assert.equal((await w.call("/portal/api/invites", { method: "POST", ...as, body: { email: "never@example.com", role: "none", channels: [] } })).status, 201);
    assert.equal((await w.call(`/portal/api/people/${encodeURIComponent(PAT)}`, { method: "DELETE", ...as })).status, 204);
    const reg = w.register(FIRST);
    const at = w.alarms.accounts.get(FIRST);
    assert.ok(at !== undefined && Math.abs(at - (Date.now() + 30 * DAY)) < 60_000, "an alarm for when the emails are due to go");
    const text = () => JSON.stringify(reg.changes(500));
    assert.ok(text().includes(PAT) && text().includes("never@example.com"));

    time.tick(30 * DAY - 60_000);
    await reg.alarm();
    assert.ok(text().includes(PAT), "a minute before 30 days, kept");
    time.tick(60_000);
    await reg.alarm();
    const after = reg.changes(500);
    assert.ok(!text().includes(PAT), `Pat, who left, is gone:\n${text()}`);
    assert.ok(!text().includes("never@example.com"), "and an Invite's email for someone who never joined");
    assert.ok(text().includes(OWNER), "the Owner, still in the Account, stays");
    const renamed = after.find((e) => e.action === "renamed");
    assert.equal(renamed.admin, "a former Person", "who did it is now a former Person");
    assert.equal(renamed.name, "pantry", "and what was done is kept");
    assert.equal(after.find((e) => e.action === "removed").name, "a former Person");
  } finally {
    time.restore();
  }
});
