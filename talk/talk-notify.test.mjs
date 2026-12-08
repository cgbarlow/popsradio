// talk.html's notifications through Web Push (#482, RFC 0009). The words are read from the
// Notifications table in docs/client-behaviour.md, so a word changed there and not here fails.
// The service worker's handling and the page's setting run against stand-ins: the fake
// service (signatures checked as the real one does), a PushManager and the browser's permission.
// Run: node --test talk/talk-notify.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bodyFor, cut, CUT_AT, readPayload, notificationFor, onPush, onClick, pageFor, Notifier, SETTINGS, onSubscriptionChange, pushBody } from "./talk-notify.js";
import { RadioService } from "./talk-pairing.js";
import { fakeService } from "./fake-radio-service.mjs";

// ---- The words, from the doc ----

const doc = readFileSync(new URL("../docs/client-behaviour.md", import.meta.url), "utf8");
const section = doc.slice(doc.indexOf("## Notifications") + "## Notifications".length).split("\n## ")[0];
/** The table's rows: [what the lookup gives, title, body], the body without its quotes. */
const rows = section
  .split("\n")
  .filter((l) => l.startsWith("|") && !l.startsWith("|---"))
  .slice(1)
  .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()))
  .map(([gives, title, body]) => ({ gives, title, body: body.replace(/^"|"$/g, "") }));

/** The doc's example Talker and words, which each row's body is written with. */
const NAME = "Pat";
const TEXT = "Dinner's ready";

/** A Note's rows (RFC 0011): a lookup or push with `note`. */
const NOTE_ROWS = ["`ended`, no `text`, with `note`", "`null`, or the lookup failed, on a `transcript` push with `note`"];

/** What our code answers for one row's "the lookup gives". */
function ours(gives, name = NAME, text = TEXT) {
  if (gives === "`talking`") return bodyFor("turn", { name, state: "talking" });
  if (gives === "`ended`, with `text`") return bodyFor("transcript", { name, state: "ended", at: 1, text });
  if (gives === "`ended`, no `text`") return bodyFor("transcript", { name, state: "ended", at: 1 });
  if (gives === "`ended`, no `text`, with `note`") return bodyFor("transcript", { name, state: "ended", at: 1, note: true });
  const event = /`(turn|transcript)` push/.exec(gives)?.[1];
  assert.ok(event, `a row this test doesn't know: ${gives}`);
  const note = gives.endsWith("with `note`");
  assert.equal(bodyFor(event, null, { note }), bodyFor(event, undefined, { note }), "null and a failed lookup give the same row");
  return bodyFor(event, null, { note });
}

test("the doc's Notifications table has its seven rows, two of them a Note's", () => {
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.slice(5).map((r) => r.gives), NOTE_ROWS);
});

test("each body is the doc's, word for word", () => {
  for (const { gives, body } of rows) assert.equal(ours(gives), body, gives);
});

test("the body takes the Talker's name and words from the lookup", () => {
  for (const { gives, body } of rows) {
    assert.equal(ours(gives, "Nana", "Tea's on"), body.replace(NAME, "Nana").replace(TEXT, "Tea's on"), gives);
  }
});

test("the title is the Channel name, as the doc says", () => {
  for (const { title } of rows) assert.equal(title, "The Channel name");
  const n = notificationFor({ ref: "ab", event: "turn", turn: "01", quiet: false }, "kitchen", { name: NAME, state: "talking" });
  assert.equal(n.title, "kitchen");
});

test(`words are cut at ${CUT_AT} characters with "…", as the doc says`, () => {
  assert.match(section, new RegExp(`cut\\*\\* at ${CUT_AT} characters, with "…"`));
  const long = "a".repeat(250);
  assert.equal([...cut(long)].length, CUT_AT);
  assert.ok(cut(long).endsWith("…"));
  assert.equal(cut("short"), "short");
  assert.equal(cut("x".repeat(CUT_AT)), "x".repeat(CUT_AT), "exactly 200 is not cut");
  const body = bodyFor("transcript", { name: NAME, state: "ended", text: "b".repeat(300) });
  assert.equal(body, `${NAME}: ${"b".repeat(CUT_AT - 1)}…`);
});

test("a Turn the Radio knows is Private never shows words", () => {
  assert.equal(bodyFor("transcript", { name: NAME, state: "ended", text: TEXT }, { private: true }), rows[2].body);
});

test("the setting is the doc's one control, sent as turns, words and off", () => {
  const line = /\*\*The setting\*\* is one control: "Notify me of: ([^"]+)", sent as ([^.]+)\./.exec(section);
  assert.ok(line, "the setting's line");
  assert.deepEqual(SETTINGS.map((s) => s.words), line[1].split(" / "));
  assert.deepEqual(SETTINGS.map((s) => `\`${s.value}\``), line[2].split(", "));
});

// ---- The notification ----

const KITCHEN = { ref: "3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21", name: "kitchen" };
const FAMILY = { ref: "a01b6c2d8e9f40718293a4b5c6d7e8f9", name: "family" };
const TURN = "9b2e4c1d7a3f5e60";
const BASE = "http://127.0.0.1:8787";
const LIVE = "https://pops-api.chrisbarlow.nz";

test("the payload: ref, event and turn, with quiet; fields it doesn't know are ignored", () => {
  assert.deepEqual(readPayload(JSON.stringify({ ref: KITCHEN.ref, event: "turn", turn: TURN, later: 1 })), { ref: KITCHEN.ref, event: "turn", turn: TURN, quiet: false });
  assert.deepEqual(readPayload({ ref: KITCHEN.ref, event: "transcript", turn: TURN, quiet: true }), { ref: KITCHEN.ref, event: "transcript", turn: TURN, quiet: true });
  for (const bad of ["nope", "{}", JSON.stringify({ ref: KITCHEN.ref, event: "elsewhere", turn: TURN }), JSON.stringify({ ref: "<x>", event: "turn", turn: TURN }), JSON.stringify({ ref: KITCHEN.ref, event: "turn" })]) {
    assert.equal(readPayload(bad), null, bad);
  }
});

test("one notification per Channel: its tag is the ref; a push that isn't quiet alerts, a quiet one replaces it silently", () => {
  const loud = notificationFor({ ref: KITCHEN.ref, event: "turn", turn: TURN, quiet: false }, "kitchen", null);
  assert.equal(loud.options.tag, KITCHEN.ref);
  assert.equal(loud.options.renotify, true);
  assert.equal(loud.options.silent, false);
  const quiet = notificationFor({ ref: KITCHEN.ref, event: "transcript", turn: TURN, quiet: true }, "kitchen", null);
  assert.equal(quiet.options.tag, KITCHEN.ref);
  assert.equal(quiet.options.renotify, false);
  assert.equal(quiet.options.silent, true);
});

test("a tap's page is talk.html on the Channel, keeping a ?base= that isn't the live one", () => {
  assert.equal(pageFor("https://popsradio.chrisbarlow.nz/", "kitchen", LIVE, LIVE), "https://popsradio.chrisbarlow.nz/talk.html?channel=kitchen");
  assert.equal(pageFor("http://127.0.0.1:8091/", "big room", BASE, LIVE), "http://127.0.0.1:8091/talk.html?channel=big+room&base=http%3A%2F%2F127.0.0.1%3A8787");
});

// ---- The service worker's push, against the fake service ----

function memoryStore(v) {
  let kept = v;
  return { get: async () => structuredClone(kept), set: async (x) => { kept = structuredClone(x); }, peek: () => kept };
}

/** A paired Radio on the fake service, with KITCHEN and FAMILY on its list. */
async function paired(list = [KITCHEN, FAMILY]) {
  const service = fakeService();
  const radio = new RadioService({ base: BASE, store: memoryStore(), fetchImpl: service.fetch });
  service.claim((await radio.pair()).code, "Nana's laptop", list);
  return { service, radio };
}

/** The worker's deps, as talk-sw.js wires them. */
function worker(radio, notify) {
  const shown = [];
  return {
    shown,
    deps: {
      state: notify.get,
      keep: notify.set,
      channels: () => radio.channels(),
      lookup: (ref, turn) => radio.lookupTurn(ref, turn),
      show: async (title, options) => shown.push({ title, ...options }),
      scope: "http://127.0.0.1:8091/",
      defaultBase: LIVE,
    },
  };
}

test("a turn push looks the Turn up, signed, and shows the Channel name and who is talking", async () => {
  const { service, radio } = await paired();
  service.turn(KITCHEN.ref, TURN, { name: "Pat", state: "talking" });
  const notify = memoryStore({ base: BASE, list: [KITCHEN, FAMILY] });
  const w = worker(radio, notify);
  await onPush(JSON.stringify({ ref: KITCHEN.ref, event: "turn", turn: TURN }), w.deps);
  assert.equal(w.shown.length, 1);
  assert.equal(w.shown[0].title, "kitchen");
  assert.equal(w.shown[0].body, rows[0].body);
  assert.equal(w.shown[0].tag, KITCHEN.ref);
  assert.equal(w.shown[0].data.url, `http://127.0.0.1:8091/talk.html?channel=kitchen&base=${encodeURIComponent(BASE)}`);
  const lookup = service.calls.find((c) => c.path === "/transcripts");
  assert.match(lookup.url, new RegExp(`^${BASE}/transcripts\\?ref=${KITCHEN.ref}&turn=${TURN}&key=[^&]+&ts=\\d+&nonce=[^&]+&sig=`));
  assert.ok(!/token=/.test(lookup.url), "no test token: the signature is enough");
});

test("a transcript push shows the words, and with none, that they spoke", async () => {
  const { service, radio } = await paired();
  const notify = memoryStore({ base: BASE, list: [KITCHEN, FAMILY] });
  const w = worker(radio, notify);
  service.turn(FAMILY.ref, TURN, { name: "Pat", state: "ended", at: 1, text: "Dinner's ready" });
  await onPush({ ref: FAMILY.ref, event: "transcript", turn: TURN, quiet: true }, w.deps);
  service.turn(FAMILY.ref, "aaaa", { name: "Pat", state: "ended", at: 1 });
  await onPush({ ref: FAMILY.ref, event: "transcript", turn: "aaaa" }, w.deps);
  assert.deepEqual(w.shown.map((n) => [n.title, n.body, n.renotify]), [["family", rows[1].body, false], ["family", rows[2].body, true]]);
});

test("a Turn the service doesn't know, or a failed lookup, is Someone", async () => {
  const { radio } = await paired();
  const notify = memoryStore({ base: BASE, list: [KITCHEN] });
  const w = worker(radio, notify);
  await onPush({ ref: KITCHEN.ref, event: "turn", turn: "bbbb" }, w.deps);
  await onPush({ ref: KITCHEN.ref, event: "transcript", turn: "bbbb" }, { ...w.deps, lookup: async () => { throw new Error("offline"); } });
  await onPush({ ref: KITCHEN.ref, event: "transcript", turn: "bbbb" }, { ...w.deps, lookup: async () => null });
  assert.deepEqual(w.shown.map((n) => n.body), [rows[3].body, rows[4].body, rows[4].body]);
});

test("the payload keeps `note` only when it is true", () => {
  assert.deepEqual(readPayload({ ref: KITCHEN.ref, event: "transcript", turn: TURN, note: true }), { ref: KITCHEN.ref, event: "transcript", turn: TURN, quiet: false, note: true });
  assert.equal(readPayload({ ref: KITCHEN.ref, event: "transcript", turn: TURN, note: "yes" }).note, undefined);
});

test("a Note's push: its words, Pat wrote with none, and Someone wrote when the lookup fails", async () => {
  const { service, radio } = await paired();
  const w = worker(radio, memoryStore({ base: BASE, list: [KITCHEN] }));
  service.turn(KITCHEN.ref, TURN, { name: "Pat", state: "ended", at: 1, text: "Dinner's ready", note: true });
  await onPush({ ref: KITCHEN.ref, event: "transcript", turn: TURN, note: true }, w.deps);
  service.turn(KITCHEN.ref, "aaaa", { name: "Pat", state: "ended", at: 2, note: true }); // a Private Channel's Note
  await onPush({ ref: KITCHEN.ref, event: "transcript", turn: "aaaa", note: true }, w.deps);
  await onPush({ ref: KITCHEN.ref, event: "transcript", turn: "bbbb", note: true }, w.deps);
  await onPush({ ref: KITCHEN.ref, event: "transcript", turn: "bbbb", note: true }, { ...w.deps, lookup: async () => { throw new Error("offline"); } });
  assert.deepEqual(w.shown.map((n) => n.body), [rows[1].body, rows[5].body, rows[6].body, rows[6].body]);
});

test("where a Note's row and a Turn's both fit, the Note's wins", () => {
  // The lookup says Note though the push didn't: still "wrote", never "spoke".
  assert.equal(bodyFor("transcript", { name: NAME, state: "ended", at: 1, note: true }), rows[5].body);
  assert.equal(bodyFor("transcript", { name: NAME, state: "ended", at: 1 }, { note: true }), rows[5].body);
  assert.equal(bodyFor("transcript", { name: NAME, state: "ended", text: TEXT, note: true }, { private: true }), rows[5].body);
});

test("a ref not on the kept list: the worker fetches the list; still not there, it shows nothing", async () => {
  const { radio } = await paired([KITCHEN, FAMILY]);
  const notify = memoryStore({ base: BASE, list: [KITCHEN] });
  const w = worker(radio, notify);
  await onPush({ ref: FAMILY.ref, event: "turn", turn: TURN }, w.deps);
  assert.equal(w.shown.length, 1, "FAMILY was added since: the new list has it");
  assert.deepEqual(notify.peek().list, [KITCHEN, FAMILY], "and keeps the new list");
  await onPush({ ref: "c".repeat(32), event: "turn", turn: TURN }, w.deps);
  assert.equal(w.shown.length, 1, "not on its list: nothing");
});

test("a push that isn't one of ours shows nothing", async () => {
  const { radio } = await paired();
  const w = worker(radio, memoryStore({ base: BASE, list: [KITCHEN] }));
  assert.equal(await onPush("not json", w.deps), null);
  assert.equal(w.shown.length, 0);
});

test("a tap focuses an open talk.html and takes it to the Channel, or opens one", async () => {
  const url = "http://127.0.0.1:8091/talk.html?channel=kitchen";
  const went = [];
  const page = { url: "http://127.0.0.1:8091/talk.html?channel=family", focus: async () => page, navigate: async (u) => (went.push(u), page) };
  await onClick({ url }, { windows: [{ url: "http://127.0.0.1:8091/portal/", focus: async () => assert.fail("not the Portal") }, page], open: () => assert.fail("one is open") });
  assert.deepEqual(went, [url]);
  const opened = [];
  await onClick({ url }, { windows: [], open: async (u) => opened.push(u) });
  assert.deepEqual(opened, [url]);
});

// ---- The page's setting ----

/** A PushManager stand-in: one subscription at a time, made with the key it was given. */
function pushManager() {
  let sub = null;
  const made = [];
  const pm = {
    made,
    getSubscription: async () => sub,
    subscribe: async ({ userVisibleOnly, applicationServerKey }) => {
      assert.equal(userVisibleOnly, true);
      const n = made.length;
      const s = {
        options: { applicationServerKey: new Uint8Array(applicationServerKey).buffer },
        toJSON: () => ({ endpoint: `https://fcm.googleapis.com/fcm/send/sub-${n}`, expirationTime: null, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } }),
        unsubscribe: async () => { if (sub === s) sub = null; s.gone = true; return true; },
      };
      made.push(s);
      sub = s;
      return s;
    },
  };
  return pm;
}

const VAPID = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";

async function page({ permission = "default", answer = "granted", vapid = VAPID } = {}) {
  const p = await paired();
  if (vapid) p.service.sendWebPush(vapid);
  const pm = pushManager();
  const state = memoryStore();
  const perm = { now: permission, asked: 0 };
  let clock = 1_000_000;
  const notifier = new Notifier({
    service: p.radio,
    state,
    push: async () => pm,
    permission: () => perm.now,
    ask: async () => (perm.asked++, (perm.now = answer)),
    now: () => clock,
  });
  return { ...p, pm, state, perm, notifier, tick: (ms) => (clock += ms) };
}

test("off until chosen: nothing is asked, subscribed or registered", async () => {
  const t = await page();
  assert.equal(await t.notifier.setting(), "off");
  assert.deepEqual(await t.notifier.sync([KITCHEN.ref]), { state: "off" });
  assert.equal(t.perm.asked, 0);
  assert.equal(t.pm.made.length, 0);
  assert.equal(t.service.pushBodies().length, 0);
});

test("choosing asks permission, subscribes with the service's VAPID key and registers webpush with every ref and the setting", async () => {
  const t = await page();
  assert.deepEqual(await t.notifier.choose("words", [KITCHEN.ref, FAMILY.ref]), { state: "on" });
  assert.equal(t.perm.asked, 1);
  assert.equal(t.pm.made.length, 1);
  assert.equal(Buffer.from(t.pm.made[0].options.applicationServerKey).toString("base64url"), VAPID);
  const pub = (await t.radio.key()).pub;
  assert.deepEqual(t.service.pushToken(pub), {
    kind: "webpush",
    token: { endpoint: "https://fcm.googleapis.com/fcm/send/sub-0", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } },
    refs: [KITCHEN.ref, FAMILY.ref],
    notify: "words",
  });
  assert.equal(await t.notifier.setting(), "words");
  assert.ok(!("expirationTime" in t.service.pushToken(pub).token), "only endpoint and keys");
});

test("a person who says no: nothing is subscribed or registered", async () => {
  const t = await page({ answer: "denied" });
  assert.deepEqual(await t.notifier.choose("turns", [KITCHEN.ref]), { state: "denied" });
  assert.equal(t.pm.made.length, 0);
  assert.equal(t.service.pushBodies().length, 0);
  assert.equal(await t.notifier.setting(), "off");
});

test("a service that sends no Web Push: unavailable", async () => {
  const t = await page({ vapid: null });
  assert.deepEqual(await t.notifier.choose("turns", [KITCHEN.ref]), { state: "unavailable" });
  assert.equal(t.pm.made.length, 0);
});

test("changing the setting registers the same subscription again with the new one", async () => {
  const t = await page();
  await t.notifier.choose("turns", [KITCHEN.ref]);
  await t.notifier.choose("words", [KITCHEN.ref]);
  assert.equal(t.pm.made.length, 1, "subscribed once");
  assert.deepEqual(t.service.pushBodies().map((b) => b.body.notify), ["turns", "words"]);
});

test("turning off clears the token at the service and unsubscribes", async () => {
  const t = await page();
  await t.notifier.choose("turns", [KITCHEN.ref]);
  const pub = (await t.radio.key()).pub;
  assert.deepEqual(await t.notifier.choose("off", [KITCHEN.ref]), { state: "off" });
  assert.deepEqual(t.service.pushBodies().at(-1).body, { kind: "webpush", token: null });
  assert.equal(t.service.pushToken(pub), null);
  assert.equal(t.pm.made[0].gone, true);
  assert.equal(await t.notifier.setting(), "off");
});

test("sync registers again only when something changed, or an hour on", async () => {
  const t = await page();
  await t.notifier.choose("turns", [KITCHEN.ref]);
  await t.notifier.sync([KITCHEN.ref]);
  assert.equal(t.service.pushBodies().length, 1, "the same: not sent again");
  await t.notifier.sync([KITCHEN.ref, FAMILY.ref]);
  assert.deepEqual(t.service.pushBodies().at(-1).body.refs, [KITCHEN.ref, FAMILY.ref], "the list changed");
  t.tick(61 * 60 * 1000);
  await t.notifier.sync([KITCHEN.ref, FAMILY.ref]);
  assert.equal(t.service.pushBodies().length, 3, "an hour on");
});

test("a Radio given a new key registers its subscription again with it", async () => {
  const t = await page();
  await t.notifier.choose("turns", [KITCHEN.ref]);
  const old = (await t.radio.key()).pub;
  t.service.remove(old);
  assert.deepEqual(await t.notifier.sync([KITCHEN.ref], { force: true }), { state: "removed" }, "410: the new key isn't paired yet");
  const fresh = (await t.radio.key()).pub;
  assert.notEqual(fresh, old);
  t.service.claim((await t.radio.pair()).code, "Nana's laptop", [KITCHEN]);
  assert.deepEqual(await t.notifier.sync([KITCHEN.ref]), { state: "on" });
  assert.equal(t.service.pushToken(fresh).refs[0], KITCHEN.ref);
  assert.equal(t.pm.made.length, 1, "the same subscription");
});

test("turned off at the browser (permission no longer granted): the token is cleared", async () => {
  const t = await page();
  await t.notifier.choose("turns", [KITCHEN.ref]);
  t.perm.now = "denied";
  assert.deepEqual(await t.notifier.sync([KITCHEN.ref]), { state: "off" });
  assert.deepEqual(t.service.pushBodies().at(-1).body, { kind: "webpush", token: null });
});

test("a ref the service doesn't list: stale, so the page fetches its list", async () => {
  const t = await page();
  assert.deepEqual(await t.notifier.choose("turns", ["d".repeat(32)]), { state: "stale" });
});

test("a subscription made with another VAPID key is replaced", async () => {
  const t = await page();
  await t.notifier.choose("turns", [KITCHEN.ref]);
  const other = Buffer.from(new Uint8Array(65).fill(4)).toString("base64url");
  t.service.sendWebPush(other);
  await t.notifier.sync([KITCHEN.ref], { force: true });
  assert.equal(t.pm.made.length, 2);
  assert.equal(t.pm.made[0].gone, true);
  assert.equal(t.service.pushToken((await t.radio.key()).pub).token.endpoint, "https://fcm.googleapis.com/fcm/send/sub-1");
});

test("the worker's pushsubscriptionchange registers the new subscription with the kept list and setting", async () => {
  const t = await page();
  await t.notifier.remember({ base: BASE, list: [KITCHEN, FAMILY] });
  await t.notifier.choose("words", [KITCHEN.ref, FAMILY.ref]);
  const pm = pushManager();
  const a = await onSubscriptionChange(null, { state: t.state, service: t.radio, push: pm });
  assert.deepEqual(a, { state: "registered" });
  const token = t.service.pushToken((await t.radio.key()).pub);
  assert.equal(token.token.endpoint, "https://fcm.googleapis.com/fcm/send/sub-0");
  assert.equal(pm.made.length, 1, "subscribed again with the kept key");
  assert.equal(Buffer.from(pm.made[0].options.applicationServerKey).toString("base64url"), VAPID);
  assert.deepEqual([token.refs, token.notify], [[KITCHEN.ref, FAMILY.ref], "words"]);
});

test("the registration body is RFC 0009's: kind, token {endpoint, keys}, refs (at most 100) and notify", () => {
  const sub = { toJSON: () => ({ endpoint: "https://e", expirationTime: 5, keys: { p256dh: "p", auth: "a", extra: 1 } }) };
  const refs = Array.from({ length: 120 }, (_, i) => i.toString(16).padStart(32, "0"));
  const b = pushBody(sub, refs, "turns");
  assert.deepEqual(Object.keys(b), ["kind", "token", "refs", "notify"]);
  assert.deepEqual(b.token, { endpoint: "https://e", keys: { p256dh: "p", auth: "a" } });
  assert.equal(b.refs.length, 100);
});
