// talk.html's notifications through Web Push (#482, RFC 0009): the shared Notifications words
// (docs/client-behaviour.md), what the service worker (talk-sw.js, at the site's root so its
// scope covers talk.html) does on a push, a tap and a new subscription, and the page's side:
// the "Notify me of" setting, subscribing with the service's VAPID key and registering it
// with POST /radio/push. No DOM, so node --test checks all of it with stand-ins.
//
// What the worker needs it reads from this browser's IndexedDB, as the page does: the Radio's
// key (talk-key.js, entry `radio`, a non-extractable CryptoKey) and the page's notify state
// (entry `notify`: the service's base, the Channel list, the setting, the VAPID key and what
// was last registered). No token: a signed request is enough for every call here.
//
//   const n = notificationFor(payload, "kitchen", lookup);  // { title, options } to show
//   await onPush(data, { state, channels, lookup, show });  // the worker's push event
//   const notifier = new Notifier({ service, state, push, permission, ask });
//   await notifier.choose("words", refs);  // a tap on the setting; asks permission first
//   await notifier.sync(refs);             // the list changed, a new key, or back in use

/** The setting's choices, as the control shows them and as the wire sends them. */
export const SETTINGS = [
  { value: "turns", words: "each Turn" },
  { value: "words", words: "what was said" },
  { value: "off", words: "nothing" },
];

/** Words are cut here, with "…" (client-behaviour.md, Notifications). */
export const CUT_AT = 200;

/** A registration this old is sent again when the page comes back into use. */
export const REGISTER_AGAIN_MS = 60 * 60 * 1000;

/** The text cut at `n` characters, with "…" in place of the rest. */
export function cut(text, n = CUT_AT) {
  const chars = [...text];
  return chars.length <= n ? text : `${chars.slice(0, n - 1).join("").trimEnd()}…`;
}

/**
 * The body, from the Notifications table: what the lookup gave (`turn`: the Turn, null when
 * the service doesn't know it, undefined when the lookup failed) and the push's event. A Note
 * (RFC 0011) is `note` on the push or on the lookup; where its row and a Turn's both fit, the
 * Note's wins: "wrote", never "spoke".
 */
export function bodyFor(event, turn, { private: priv = false, note = false } = {}) {
  const isNote = note || turn?.note === true;
  if (turn && typeof turn.name === "string") {
    if (turn.state === "talking") return `${turn.name} is talking`;
    if (turn.state === "ended") {
      // A Private Turn never shows words, whatever the lookup gives.
      if (typeof turn.text === "string" && turn.text && !priv) return `${turn.name}: ${cut(turn.text)}`;
      return isNote ? `${turn.name} wrote` : `${turn.name} spoke`;
    }
  }
  if (event === "transcript") return isNote ? "Someone wrote" : "Someone spoke";
  return "Someone is talking";
}

/** The push payload (protocol, "The Push Payload"), or null if it isn't one. Fields it doesn't know are ignored. */
export function readPayload(data) {
  let p = data;
  if (typeof data === "string") {
    try {
      p = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (typeof p?.ref !== "string" || !/^[0-9a-f]{1,64}$/.test(p.ref)) return null;
  if (p.event !== "turn" && p.event !== "transcript") return null;
  if (typeof p.turn !== "string" || !/^[0-9a-f]{1,64}$/.test(p.turn)) return null;
  const payload = { ref: p.ref, event: p.event, turn: p.turn, quiet: p.quiet === true };
  if (p.note === true) payload.note = true; // a Note's push (RFC 0011)
  return payload;
}

/** The page a tap opens: talk.html on the Channel, by its name (a Channel link joins it at once, #521). */
export function pageFor(scope, name, base, defaultBase) {
  const u = new URL("talk.html", scope);
  u.searchParams.set("channel", name);
  if (base && base !== defaultBase) u.searchParams.set("base", base);
  return u.href;
}

/**
 * What to show: the title is the Channel name, one notification per Channel (its tag is the
 * ref), and a quiet update replaces it without alerting (renotify false, and silent).
 */
export function notificationFor(payload, name, turn, { url = null, private: priv = false } = {}) {
  return {
    title: name,
    options: {
      body: bodyFor(payload.event, turn, { private: priv, note: payload.note === true }),
      tag: payload.ref,
      renotify: !payload.quiet,
      silent: payload.quiet,
      data: { ref: payload.ref, name, url },
    },
  };
}

/**
 * The worker's push event. `state()` gives the page's notify state; `channels()` fetches the
 * Channel list again ({ state: "list", list } or anything else); `lookup(ref, turn)` the Turn
 * ({ turn } or null when it failed); `show(title, options)` shows it; `keep(state)` keeps a
 * new list. A ref not on the Radio's list, even after fetching it again, shows nothing.
 * Answers what it showed, or null.
 */
export async function onPush(data, { state, channels, lookup, show, keep = async () => {}, scope = "/", defaultBase = null }) {
  const payload = readPayload(data);
  if (!payload) return null;
  const s = (await state().catch(() => null)) ?? {};
  let channel = s.list?.find((c) => c.ref === payload.ref);
  if (!channel) {
    const got = await channels().catch(() => null);
    if (got?.state === "list") {
      await keep({ ...s, list: got.list }).catch(() => {});
      channel = got.list.find((c) => c.ref === payload.ref);
    }
  }
  if (!channel) return null;
  const answer = await lookup(payload.ref, payload.turn).catch(() => null);
  const turn = answer ? answer.turn : undefined;
  const n = notificationFor(payload, channel.name, turn, { url: pageFor(scope, channel.name, s.base, defaultBase) });
  await show(n.title, n.options);
  return n;
}

/**
 * The worker's notificationclick: focuses a talk.html window on that Channel, or opens one.
 * `windows` are the worker's window clients ({ url, focus(), navigate(url) }).
 */
export async function onClick(data, { windows, open }) {
  const url = data?.url;
  if (!url) return null;
  const page = windows.find((w) => new URL(w.url).pathname === new URL(url).pathname);
  if (!page) return open(url);
  const focused = await page.focus();
  return (await focused.navigate?.(url)) ?? focused;
}

/** The registration's body: the subscription as toJSON() gives it, and the setting. */
export function pushBody(subscription, refs, notify) {
  const { endpoint, keys } = subscription.toJSON();
  return { kind: "webpush", token: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }, refs: refs.slice(0, 100), notify };
}

/** Whether a subscription was made with this VAPID key (base64url of the raw point). */
export function sameKey(subscription, vapid) {
  const k = subscription?.options?.applicationServerKey;
  if (!k) return false;
  let s = "";
  for (const b of new Uint8Array(k)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") === vapid;
}

/** The VAPID public key as the PushManager takes it. */
export function keyBytes(vapid) {
  const s = atob(vapid.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (vapid.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/**
 * The page's side. `service`: a RadioService. `state`: { get, set }, the notify entry.
 * `push()`: the PushManager of the worker's registration (registering it if need be).
 * `permission()`: Notification.permission. `ask()`: Notification.requestPermission().
 * Each answers { state }: "on", "off", "denied" (the browser said no), "unavailable" (no
 * Web Push here, or the service sends none), "stale" (a ref isn't on the list: fetch it
 * again), "removed" (410: a new key was made), or "problem" with why.
 */
export class Notifier {
  constructor({ service, state, push, permission, ask, now = () => Date.now() }) {
    Object.assign(this, { service, state, push, permission, ask, now });
  }

  async #state() {
    return (await this.state.get().catch(() => null)) ?? {};
  }

  async #keep(change) {
    const s = await this.#state();
    await this.state.set({ ...s, ...change });
  }

  /** The setting as kept: "turns", "words" or "off". */
  async setting() {
    const s = await this.#state();
    return SETTINGS.some((x) => x.value === s.setting) ? s.setting : "off";
  }

  /** The page's list and base, for the worker. */
  async remember({ base, list }) {
    await this.#keep({ base, list: list.map(({ ref, name }) => ({ ref, name })) });
  }

  /**
   * A tap on the setting. Asks the browser's permission first, while the tap still counts,
   * and only for "turns" or "words". "off" unsubscribes and clears the token.
   */
  async choose(setting, refs) {
    if (setting === "off") return this.off();
    const asked = this.ask(); // first: the tap must still count when the browser asks
    const permission = await asked;
    if (permission !== "granted") return { state: "denied" };
    await this.#keep({ setting });
    return this.#register(refs, { force: true });
  }

  /** Turns notifications off: the service forgets the token, and the browser the subscription. */
  async off() {
    await this.#keep({ setting: "off", registered: null });
    const pm = await this.push().catch(() => null);
    const sub = await pm?.getSubscription().catch(() => null);
    const a = await this.service.registerPush({ kind: "webpush", token: null });
    await sub?.unsubscribe().catch(() => {});
    if (a.state === "removed") return { state: "removed" };
    return { state: "off" };
  }

  /**
   * The list changed, a new key was made, or the page is back in use: registers again if
   * anything differs from what was last registered, or it was over an hour ago. Turned off at
   * the browser (permission no longer granted), it clears the token.
   */
  async sync(refs, { force = false } = {}) {
    if ((await this.setting()) === "off") return { state: "off" };
    if (this.permission() !== "granted") return this.off();
    return this.#register(refs, { force });
  }

  async #register(refs, { force }) {
    if (!refs.length) return { state: "off" };
    const pm = await this.push().catch(() => null);
    if (!pm) return { state: "unavailable" };
    const kinds = await this.service.pushKinds();
    if (kinds.state !== "kinds") return kinds.state === "removed" ? { state: "removed" } : { state: "problem", why: kinds.why };
    if (!kinds.kinds.includes("webpush") || !kinds.vapid) return { state: "unavailable" };
    let sub = await pm.getSubscription();
    if (sub && !sameKey(sub, kinds.vapid)) {
      await sub.unsubscribe().catch(() => {}); // the service's key changed: the old subscription is no use
      sub = null;
    }
    try {
      sub ??= await pm.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(kinds.vapid) });
    } catch (e) {
      return { state: "problem", why: `can't subscribe: ${e.message || e}` };
    }
    const s = await this.#state();
    const body = pushBody(sub, refs, s.setting);
    const key = (await this.service.key()).pub;
    const what = { pub: key, endpoint: body.token.endpoint, refs: body.refs.join(","), notify: body.notify };
    const last = s.registered;
    const same = last && Object.keys(what).every((k) => last[k] === what[k]) && this.now() - last.at < REGISTER_AGAIN_MS;
    if (same && !force) return { state: "on" };
    const a = await this.service.registerPush(body);
    if (a.state === "registered") {
      await this.#keep({ vapid: kinds.vapid, registered: { ...what, at: this.now() } });
      return { state: "on" };
    }
    if (a.state === "no-channel") return { state: "stale" };
    if (a.state === "removed") return { state: "removed" };
    return { state: "problem", why: a.why };
  }
}

/**
 * The worker's pushsubscriptionchange: subscribes again with the kept VAPID key if the browser
 * gave no new subscription, and registers it with the kept list and setting.
 */
export async function onSubscriptionChange(newSubscription, { state, service, push }) {
  const s = (await state.get().catch(() => null)) ?? {};
  if (!s.setting || s.setting === "off" || !s.list?.length || !s.vapid) return null;
  const sub = newSubscription ?? (await push.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(s.vapid) }));
  const a = await service.registerPush(pushBody(sub, s.list.map((c) => c.ref), s.setting));
  if (a.state === "registered") {
    const pub = (await service.key()).pub;
    await state.set({ ...s, registered: { pub, endpoint: sub.toJSON().endpoint, refs: s.list.map((c) => c.ref).slice(0, 100).join(","), notify: s.setting, at: Date.now() } });
  }
  return a;
}
