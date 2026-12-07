// Waking and notifying a Radio (#312, RFC 0005; #479, RFC 0009): a paired Radio registers
// its push tokens, and when a Turn is granted or its Transcript is ready the service pushes
// to each Radio that isn't on the Channel.
//
//   POST /radio/push?key=…&ts=…&nonce=…&sig=…       signed as RFC 0003 says
//   {"kind":"apns-ptt","token":"<hex>","env":"production"|"sandbox","ref":"<Channel ref>"}
//   {"kind":"fcm","token":"<token>","refs":["<ref>",…],"notify":"turns"|"words"|"off"}
//   {"kind":"webpush","token":{"endpoint":…,"keys":{…}},"refs":[…]}
//   {"kind":"fcm","token":null}                     clears the notify token
//
//   GET /radio/push?key=…&ts=…&nonce=…&sig=…        {"kinds":[…],"vapid":…}
//
// GET answers 200, or the signature, key and 423 answers, as the spec lists; it has no 429
// and doesn't count against POST's 10 a minute (#526, open question 1: the spec lists no
// limit for it). Every kind the spec names is taken by POST, even one GET leaves out
// because this deployment can't send it yet: such a token is kept, and pushed to once its
// adapter is ready (#480, #481).
//
//   200 {"state":"registered"} or {"state":"cleared"}; 400 Bad push; 400, 401, 403 Not
//   paired, 410 Removed from the signature; 423 Account closed with Retry-After: 60 while
//   the Account is closed (#447); 404 No such Channel for a ref or any of `refs` not on the
//   Radio's list, and nothing is registered; 429 Too many past 10 a minute from a key, with
//   Retry-After.
//
// One token per family: an `apns-ptt` token to wake the Radio for one Channel, and one
// notify token (`apns-alert`, `fcm` or `webpush`) for the Channels in `refs`. A new
// registration replaces its family's token and leaves the other alone.
//
// The tokens are kept with the Radio's record in its Account (src/radios.ts), and forgotten
// when the Radio is removed or signed out, when a Channel leaves its list, and when its kind
// says it is gone. The notifier (src/notifier.ts) sends the pushes themselves.

import type { ApnsEnv } from "./apns.ts";
import { byKey, identify } from "./identity.ts";
import type { NotifySetting, PushKind, PushToken, WebPushSubscription } from "./radios.ts";
import { allowedOrigin } from "./transcribe.ts";
import { accountOf, registerOf } from "./which-account.ts";
import { ACCOUNT_CLOSED, CLOSED_STATUS, RETRY_AFTER } from "./closed.ts";
import { pushKinds, vapidPublicKey } from "./notifier.ts";
import { PUSH_BODY_MOST, readCapped } from "./limits.ts";

/** An `apns-ptt` or `apns-alert` token: the bytes in lowercase hex, 2 to 400 characters. */
const APNS_TOKEN_RE = /^[0-9a-f]{2,400}$/;
const ENVS = new Set(["production", "sandbox"]);
const NOTIFY = new Set<NotifySetting>(["turns", "words", "off"]);
const KINDS = new Set<PushKind>(["apns-ptt", "apns-alert", "fcm", "webpush"]);

/** The fields of the request, and the kinds each belongs to. A field of another kind is 400 Bad push (RFC 0009); a field the spec doesn't name is ignored. */
const FIELDS: Record<string, PushKind[]> = {
  env: ["apns-ptt", "apns-alert"],
  ref: ["apns-ptt"],
  refs: ["apns-alert", "fcm", "webpush"],
  notify: ["apns-alert", "fcm", "webpush"],
};

/** The hosts the service sends Web Push to (RFC 0009): a setting, not anything a Radio names. Hosts ending WEBPUSH_SUFFIX too. */
export const WEBPUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
const WEBPUSH_SUFFIX = ".notify.windows.com";

function cors(request: Request, env: Env): Record<string, string> {
  const origin = allowedOrigin(request.headers.get("Origin"), env);
  return origin
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Expose-Headers": "Date, Retry-After",
        Vary: "Origin",
      }
    : { Vary: "Origin" };
}

const json = (request: Request, env: Env, body: object, status = 200, more: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", Date: new Date().toUTCString(), ...cors(request, env), ...more } });

/** Base64url's bytes, or null if `text` isn't base64url. */
function b64urlBytes(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(text)) return null;
  try {
    const padded = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** A Web Push subscription, as `PushSubscription.toJSON()` gives it, if it breaks none of RFC 0009's rules. */
function webPushToken(token: unknown): WebPushSubscription | undefined {
  if (!token || typeof token !== "object") return undefined;
  const { endpoint, keys } = token as { endpoint?: unknown; keys?: unknown };
  if (typeof endpoint !== "string" || endpoint.length > 2048) return undefined;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return undefined;
  }
  const host = url.hostname;
  const allowed = WEBPUSH_HOSTS.includes(host) || host.endsWith(WEBPUSH_SUFFIX);
  if (url.protocol !== "https:" || url.port !== "" || !allowed) return undefined;
  if (url.username !== "" || url.password !== "") return undefined; // no userinfo: a push service's own endpoint has none (#571)
  if (!keys || typeof keys !== "object") return undefined;
  const { p256dh, auth } = keys as { p256dh?: unknown; auth?: unknown };
  if (typeof p256dh !== "string" || typeof auth !== "string") return undefined;
  const point = b64urlBytes(p256dh);
  const secret = b64urlBytes(auth);
  if (!point || point.length !== 65 || point[0] !== 0x04) return undefined;
  if (!secret || secret.length !== 16) return undefined;
  return { endpoint, keys: { p256dh, auth } };
}

/** A kind's token, if it is the shape that kind takes. */
function tokenOf(kind: PushKind, token: unknown): string | WebPushSubscription | undefined {
  if (kind === "apns-ptt" || kind === "apns-alert") return typeof token === "string" && APNS_TOKEN_RE.test(token) ? token : undefined;
  if (kind === "fcm") return typeof token === "string" && token.length >= 1 && token.length <= 4096 && !/[\s\u0000-\u001f\u007f-\u009f]/.test(token) ? token : undefined;
  return webPushToken(token);
}

/** The Channels a notify token names: 1 to 100, each once. */
function refsOf(refs: unknown): string[] | undefined {
  if (!Array.isArray(refs) || refs.length < 1 || refs.length > 100) return undefined;
  if (!refs.every((r) => typeof r === "string")) return undefined;
  return new Set(refs).size === refs.length ? (refs as string[]) : undefined;
}

/** The registration a body asks for: a token, null to clear its family, or undefined if it breaks a rule. */
export function parsePush(body: Uint8Array): PushToken | { kind: PushKind; token: null } | undefined {
  let b: unknown;
  try {
    b = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
  if (!b || typeof b !== "object" || Array.isArray(b)) return undefined;
  const fields = b as Record<string, unknown>;
  const { kind, token } = fields;
  if (typeof kind !== "string" || !KINDS.has(kind as PushKind)) return undefined;
  const k = kind as PushKind;
  if (token === null) return { kind: k, token: null }; // only `kind` is needed; any other field is ignored
  // A field of another kind is 400.
  if (Object.keys(fields).some((f) => FIELDS[f] !== undefined && !FIELDS[f].includes(k))) return undefined;
  const value = tokenOf(k, token);
  if (value === undefined) return undefined;
  if (k === "apns-ptt") {
    if (typeof fields.env !== "string" || !ENVS.has(fields.env) || typeof fields.ref !== "string") return undefined;
    return { kind: k, token: value, env: fields.env as ApnsEnv, ref: fields.ref };
  }
  const refs = refsOf(fields.refs);
  if (refs === undefined) return undefined;
  const notify = fields.notify === undefined ? "turns" : fields.notify;
  if (typeof notify !== "string" || !NOTIFY.has(notify as NotifySetting)) return undefined;
  const env = k === "apns-alert" ? fields.env : undefined;
  if (k === "apns-alert" && (typeof env !== "string" || !ENVS.has(env))) return undefined;
  return { kind: k, token: value, ...(env !== undefined && { env: env as ApnsEnv }), refs, notify: notify as NotifySetting };
}

/** GET /radio/push: the kinds this service takes, and the VAPID key when it takes webpush. */
async function ask(request: Request, env: Env): Promise<Response> {
  const signed = byKey(await identify(request, env));
  if ("error" in signed) return json(request, env, { error: signed.error }, signed.status);
  const account = await accountOf(signed.who, env);
  if (account === null) return json(request, env, { error: "Not paired" }, 403);
  const reg = registerOf(env, account);
  if (await reg.closed()) return json(request, env, { error: ACCOUNT_CLOSED }, CLOSED_STATUS, RETRY_AFTER);
  const kinds = pushKinds(env);
  const vapid = kinds.includes("webpush") ? vapidPublicKey(env) : null;
  return json(request, env, { kinds, ...(vapid !== null && { vapid }) });
}

/** POST /radio/push: the signed Radio registers or clears one of its tokens. */
export async function radioPush(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(request, env) });
  if (request.method === "GET") return ask(request, env);
  if (request.method !== "POST") return json(request, env, { error: "Only GET or POST" }, 405, { Allow: "GET, POST, OPTIONS" });
  const body = await readCapped(request, PUSH_BODY_MOST);
  if (body === null) return json(request, env, { error: `Bad body: over ${PUSH_BODY_MOST} bytes` }, 400);
  const signed = byKey(await identify(request, env, { body }));
  if ("error" in signed) return json(request, env, { error: signed.error }, signed.status);
  const account = await accountOf(signed.who, env);
  if (account === null) return json(request, env, { error: "Not paired" }, 403); // the key left its Account since the check
  const reg = registerOf(env, account);
  if (await reg.closed()) return json(request, env, { error: ACCOUNT_CLOSED }, CLOSED_STATUS, RETRY_AFTER);
  const push = parsePush(body);
  if (push === undefined) return json(request, env, { error: "Bad push" }, 400);
  const done = await reg.registerPush(signed.radio.ref, signed.who.key, push);
  if (typeof done === "object") return json(request, env, { error: "Too many" }, 429, { "Retry-After": String(done.retryAfter) });
  if (done === "no channel") return json(request, env, { error: "No such Channel" }, 404);
  if (done === "unknown") return json(request, env, { error: "Not paired" }, 403); // removed since the check
  return json(request, env, { state: done });
}
