// The Web Push adapter (#480, RFC 0009, protocol "Each Kind's Request"): one push message
// to a browser's subscription ({{RFC8030}} section 5), with VAPID ({{RFC8292}}) and the
// payload encrypted to the subscription's keys as one aes128gcm record ({{RFC8291}}).
// WebCrypto only, as the Workers runtime has it.
//
// Keys: VAPID_PUBLIC_KEY (base64url of the uncompressed P-256 point, which GET /radio/push
// gives a Radio) and VAPID_PRIVATE_KEY (base64url of its 32-octet private scalar, `d`),
// Worker secrets set by a person, as `npx web-push generate-vapid-keys` makes them. Until
// both are set the adapter is off: GET /radio/push leaves `webpush` out, nothing is sent,
// and that is logged once. VAPID_SUBJECT, the contact the JWT names, is a setting with a
// default. Neither key, the JWT, nor a subscription's endpoint or keys is ever logged.
//
// The endpoint's host was checked against the list of push services when the Radio
// registered (src/push.ts, WEBPUSH_HOSTS), and a redirect is never followed, so the
// service sends to no URL off that list.

import type { KeptPush, WebPushSubscription } from "./radios.ts";
import type { PushAdapter, PushAnswer, PushPayload } from "./notifier.ts";

/** The VAPID secrets and setting. */
export interface VapidConfig {
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT?: string;
}

/** The contact the JWT's `sub` names when VAPID_SUBJECT isn't set ({{RFC8292}} section 2.1). */
export const SUBJECT = "https://popsradio.chrisbarlow.nz";

/** `TTL`: how long a push service holds a push for a browser that is away. One hour. */
export const TTL_S = 3600;

/** A JWT's `exp`: 12 hours ahead, inside RFC 8292's 24. */
export const JWT_S = 12 * 3600;

/** A JWT is made again once it has less than this left, so none goes out about to expire. */
const JWT_LEFT_S = 3600;

/** One aes128gcm record's size, the `rs` in the header. The payload is one record far inside it. */
const RS = 4096;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string): Uint8Array => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
};

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** The server's key for one message: its private half for ECDH, and its uncompressed public point. */
export interface ServerKey {
  privateKey: CryptoKey;
  publicKey: Uint8Array;
}

/**
 * Encrypts `plaintext` to a subscription's keys as one aes128gcm record ({{RFC8291}}
 * section 3, {{RFC8188}}): the 86-octet header (salt, rs, idlen 65, the server's public
 * key) then the record. A fresh salt and server key each time; a test may pass its own.
 */
export async function encrypt(plaintext: Uint8Array, keys: WebPushSubscription["keys"], fixed: { salt?: Uint8Array; server?: ServerKey } = {}): Promise<Uint8Array> {
  const uaPublic = unb64url(keys.p256dh);
  const auth = unb64url(keys.auth);
  const salt = fixed.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const server = fixed.server ?? (await ephemeral());

  const ua = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  // The runtime takes WebCrypto's `public`; workers-types spells it `$public`, so it is cast.
  const ecdhParams = { name: "ECDH", public: ua } as unknown as SubtleCryptoDeriveKeyAlgorithm;
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits(ecdhParams, server.privateKey, 256));
  const ikm = await hkdf(auth, ecdh, concat(enc.encode("WebPush: info\0"), uaPublic, server.publicKey), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // The last (and only) record: the plaintext, then its delimiter, 0x02, and no padding.
  const record = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, RS);
  header[20] = server.publicKey.length;
  return concat(header, server.publicKey, record);
}

/** A fresh ECDH key pair for one message, as RFC 8291 asks. */
async function ephemeral(): Promise<ServerKey> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  return { privateKey: pair.privateKey, publicKey: new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer) };
}

/** The VAPID signing key, from the raw `d` and the public point that goes with it. */
async function signingKey(config: VapidConfig): Promise<CryptoKey> {
  const p = unb64url(config.VAPID_PUBLIC_KEY);
  const jwk = { kty: "EC", crv: "P-256", d: config.VAPID_PRIVATE_KEY, x: b64url(p.slice(1, 33)), y: b64url(p.slice(33, 65)), ext: false };
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/** JWTs in use in this isolate, by key and audience. */
const jwts = new Map<string, { jwt: string; exp: number }>();

const part = (o: object): string => b64url(enc.encode(JSON.stringify(o)));

/**
 * The VAPID JWT for a push service's origin ({{RFC8292}} section 2): ES256, `aud` the
 * origin, `exp` 12 hours ahead, `sub` the contact. Reused until it has an hour left.
 */
export async function vapidJwt(config: VapidConfig, aud: string, now: number = Date.now()): Promise<string> {
  const id = `${config.VAPID_PUBLIC_KEY}\n${config.VAPID_PRIVATE_KEY}\n${config.VAPID_SUBJECT ?? ""}\n${aud}`;
  const at = Math.floor(now / 1000);
  const kept = jwts.get(id);
  if (kept && kept.exp - at > JWT_LEFT_S) return kept.jwt;
  const exp = at + JWT_S;
  const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud, exp, sub: config.VAPID_SUBJECT || SUBJECT })}`;
  // WebCrypto's ECDSA signature is r and s side by side, as JWS's ES256 wants.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await signingKey(config), enc.encode(head)));
  const jwt = `${head}.${b64url(sig)}`;
  jwts.set(id, { jwt, exp });
  return jwt;
}

/** Sends one push to one subscription. Never throws: a push that couldn't go is status 0. */
export interface WebPushSender {
  send(sub: WebPushSubscription, payload: PushPayload): Promise<PushAnswer>;
}

/** A sender with `config`'s keys that sends with `fetchFn` (the runtime's fetch by default). */
export function webPushSender(config: VapidConfig, fetchFn: Fetch = (u, i) => fetch(u, i), now: () => number = Date.now): WebPushSender {
  return {
    async send(sub, payload) {
      try {
        const aud = new URL(sub.endpoint).origin;
        const body = await encrypt(enc.encode(JSON.stringify(payload)), sub.keys);
        const r = await fetchFn(sub.endpoint, {
          method: "POST",
          redirect: "manual",
          headers: {
            TTL: String(TTL_S),
            Urgency: payload.quiet ? "normal" : "high",
            Topic: payload.ref,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            Authorization: `vapid t=${await vapidJwt(config, aud, now())}, k=${config.VAPID_PUBLIC_KEY}`,
          },
          body,
        });
        await r.body?.cancel();
        return { status: r.status };
      } catch (e) {
        // A runtime may put the URL, and so the subscription, in the message: never logged.
        const reason = (e instanceof Error ? e.message : String(e)).split(sub.endpoint).join("<endpoint>");
        console.error(`push: Web Push unreachable: ${reason}`);
        return { status: 0, reason };
      }
    },
  };
}

/** The VAPID config in `env`, or null while either key is unset. */
function configOf(env: Env): VapidConfig | null {
  const e = env as Env & Partial<VapidConfig>;
  if (!e.VAPID_PUBLIC_KEY || !e.VAPID_PRIVATE_KEY) return null;
  return { VAPID_PUBLIC_KEY: e.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: e.VAPID_PRIVATE_KEY, ...(e.VAPID_SUBJECT && { VAPID_SUBJECT: e.VAPID_SUBJECT }) };
}

let saidOff = false;

/** The `webpush` adapter for the notifier (src/notifier.ts, ADAPTERS). */
export const WEBPUSH: PushAdapter = {
  ready(env) {
    const on = configOf(env) !== null;
    if (!on && !saidOff) {
      saidOff = true;
      console.log("push: webpush off (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY unset)");
    }
    return on;
  },
  async send(env, to: KeptPush, payload) {
    const config = configOf(env);
    if (!config) return { status: 0, reason: "VAPID keys unset" };
    return webPushSender(config).send(to.token as WebPushSubscription, payload);
  },
  // 404 for an expired subscription ({{RFC8030}} section 7.3), 410 for one the browser dropped.
  gone: (a) => a.status === 404 || a.status === 410,
  publicKey: (env) => configOf(env)?.VAPID_PUBLIC_KEY ?? null,
};
