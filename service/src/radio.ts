// The Radio-facing pairing (RFC 0003): POST /radio/pair, and `pairing(env)`, the check of
// a request signed with a Radio's key, which the identity seam asks (src/identity.ts). No
// route reads a signature: they ask the seam, and the seam asks this.
//
// Per Account (#334): the directory says which Account a key is in, and that Account's own
// register knows the Radio. A key in no Account is `Not paired` (403), whether it is
// waiting for an Admin in the directory or unknown.
//
// Every answer on /radio/ is JSON, errors as {"error": "..."}, and carries Date, which a
// Radio sets its clock by (RFC 0003, "Clocks"). talk.html pairs from the site, so these
// answers carry the same CORS as /transcribe, and expose Date and Retry-After (#284).

import { identify, type RadioCheck } from "./identity.ts";
import { checkSigned } from "./signed.ts";
import { directory, registerOf } from "./which-account.ts";
import { allowedOrigin } from "./transcribe.ts";
import type { PairedRadio } from "./radios.ts";
import { JSON_BODY_MOST, NOT_PAIRED_MOST, NOT_PAIRED_MS, readCapped } from "./limits.ts";

export function cors(request: Request, env: Env): Record<string, string> {
  const origin = allowedOrigin(request.headers.get("Origin"), env);
  return origin
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Expose-Headers": "Date, Retry-After",
        Vary: "Origin",
      }
    : { Vary: "Origin" };
}

const json = (request: Request, env: Env, body: object, status = 200, more: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", Date: new Date().toUTCString(), ...cors(request, env), ...more },
  });

/**
 * Keys this Worker found in no Account lately, each until when it is remembered
 * (NOT_PAIRED_MS). A signed request from one is 403 `Not paired` without asking the one
 * Directory, which every Radio's every request depends on, so a stranger signing with
 * made-up keys reaches it at most once per key in that time. A key is forgotten here as
 * soon as it pairs or signs in through this Worker; elsewhere it is let in once its time is up.
 */
const notPaired = new Map<string, number>();

/** Forgets that `key` was in no Account: it has just paired or signed in. */
export function paired(key: string): void {
  notPaired.delete(key);
}

function rememberNotPaired(key: string): void {
  notPaired.delete(key);
  if (notPaired.size >= NOT_PAIRED_MOST) notPaired.delete(notPaired.keys().next().value!);
  notPaired.set(key, Date.now() + NOT_PAIRED_MS);
}

/**
 * The check of a signed request, all five of RFC 0003's steps: the parameters, the
 * signature, the clock, the key (403 `Not paired` in no Account; then its Account's own:
 * 403 `Not paired` or 410 `Removed`), the nonce. For every route, through the identity
 * seam. A paired Radio comes back as #207's PairedRadio.
 */
export function pairing(env: Env): RadioCheck & {
  verify(request: Request, url: URL, body: Uint8Array | null): Promise<{ radio: PairedRadio; account: string; person: string | null } | { status: number; error: string }>;
} {
  return {
    async verify(request, _url, body) {
      const signed = await checkSigned(request, body);
      if ("status" in signed) return signed;
      if ((notPaired.get(signed.key) ?? 0) > Date.now()) return { status: 403, error: "Not paired" };
      const found = await directory(env).radioOfKey(signed.key);
      if (found === null) {
        rememberNotPaired(signed.key);
        return { status: 403, error: "Not paired" };
      }
      const admitted = await registerOf(env, found.account).admit(signed.key, signed.nonce);
      // The Person is the register's, which the directory only indexes (#320).
      return "radio" in admitted ? { radio: admitted.radio, account: found.account, person: admitted.person } : admitted;
    },
  };
}

/**
 * For POST /radio/pair only: steps 1 to 3, the parameters, the signature and the clock.
 * Steps 4 and 5 are the registration's own (`Directory.pair`, or `Account.pair` for a key
 * in an Account), which takes an unknown key where every other route refuses it.
 */
const registering: RadioCheck = {
  async verify(request, _url, body) {
    const signed = await checkSigned(request, body);
    if ("status" in signed) return signed;
    return { radio: { key: signed.key, nonce: signed.nonce } as { key: string; nonce: string } };
  },
};

/** POST /radio/pair: a Radio registers its key and gets a Pairing code, or hears it has been added. */
export async function radioPair(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(request, env) });
  if (request.method !== "POST") return json(request, env, { error: "Only POST" }, 405, { Allow: "POST, OPTIONS" });
  const body = await readCapped(request, JSON_BODY_MOST);
  if (body === null) return json(request, env, { error: `Bad body: over ${JSON_BODY_MOST} bytes` }, 400);
  const who = await identify(request, env, { body, pairing: registering });
  if (who.kind !== "radio" || who.key === null) {
    if (who.kind === "nobody" && who.refused) return json(request, env, { error: who.refused.error }, who.refused.status);
    return json(request, env, { error: "Sign the request with the Radio's key: key, ts, nonce and sig" }, 400);
  }
  const { nonce } = who.radio as { key: string; nonce: string };

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return json(request, env, { error: "The body is JSON" }, 400);
  }
  const b = parsed as { alg?: unknown; model?: unknown } | null;
  if (!b || typeof b !== "object" || b.alg !== "Ed25519") return json(request, env, { error: "alg is Ed25519" }, 400);
  const model = modelOf(b.model);
  if (model === undefined) return json(request, env, { error: "model is 1 to 32 characters" }, 400);

  // A key in an Account is that Account's to answer; any other waits in the directory.
  const ip = await ipHash(request, env);
  const here = await directory(env).pair(who.key, nonce, model, ip);
  const answer = "account" in here ? await registerOf(env, here.account).pair(who.key, nonce, model, ip) : here;
  if ("state" in answer.body && answer.body.state === "paired") paired(who.key);
  const retry: Record<string, string> = "retryAfter" in answer && answer.retryAfter ? { "Retry-After": String(Math.max(1, answer.retryAfter)) } : {};
  return json(request, env, answer.body, answer.status, retry);
}

/** A request's `model` (RFC 0003): null for none, undefined if it isn't 1 to 32 characters with no control characters. */
export function modelOf(model: unknown): string | null | undefined {
  if (model === undefined || model === null) return null;
  return typeof model === "string" && [...model].length >= 1 && [...model].length <= 32 && !/[\u0000-\u001f\u007f]/.test(model) ? model : undefined;
}

/** The key made for this isolate when IP_HASH_KEY isn't set, as under `wrangler dev`. */
let isolateKey: string | null = null;
const hmacKeys = new Map<string, Promise<CryptoKey>>();

/**
 * The caller's address, hashed: the limit on new keys needs to tell addresses apart, not
 * know them. An HMAC-SHA-256 under the IP_HASH_KEY secret, so a hash kept for the hour
 * can't be turned back into an address by trying every one. With no secret set, a random
 * key made once for the isolate: still keyed, but each isolate then counts on its own.
 */
export async function ipHash(request: Request, env: Env): Promise<string> {
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  let secret = (env as Env & { IP_HASH_KEY?: string }).IP_HASH_KEY;
  if (!secret) {
    if (isolateKey === null) {
      isolateKey = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, "0")).join("");
      console.log("pairing: IP_HASH_KEY unset, so the address hash's key is this isolate's own");
    }
    secret = isolateKey;
  }
  let key = hmacKeys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    hmacKeys.set(secret, key);
  }
  const mac = await crypto.subtle.sign("HMAC", await key, new TextEncoder().encode(`overline-pair:${ip}`));
  return [...new Uint8Array(mac).slice(0, 12)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
