// The FCM adapter (#481, RFC 0009, protocol "Each Kind's Request"): one notification to one
// Android phone, as an FCM HTTP v1 send.
//
// Auth is an OAuth 2.0 access token for FCM's scope, from the service account whose JSON
// key is the FCM_SERVICE_ACCOUNT secret: a JWT signed RS256 with the account's key, traded
// at Google's token endpoint (the JWT bearer grant, RFC 7523). Google's tokens last an
// hour, so one is kept in the isolate and reused until five minutes before it expires, and
// granted again at once if FCM refuses it (401). Pushes sent together share one grant. The
// key, the JWT and the access token are never logged, and nor is a device token.
//
// The message is data-only: one key, `overline`, whose value is the payload as a JSON
// string. HIGH priority, or NORMAL for a quiet update; `collapse_key` is the Channel's ref,
// and `ttl` an hour.
//
// fcmSender() takes a stand-in for fetch and a clock, so test/fcm.test.mjs tests it against
// a fake Google. Without the secret, or with one that isn't a service account's key, the
// adapter is off (not ready), and says so once in the log.

import type { PushAdapter, PushAnswer, PushPayload } from "./notifier.ts";

/** Google's OAuth 2.0 token endpoint, also the JWT's audience. */
export const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** The scope FCM's send needs. */
export const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

const FCM = "https://fcm.googleapis.com/v1/projects";

/** How long before its expiry an access token is granted again. */
const MARGIN_MS = 5 * 60 * 1000;

/** The JWT's own lifetime: Google's longest, an hour. */
const JWT_S = 3600;

/** The parts of a service account's JSON key the adapter uses. */
export interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string; // PKCS #8 PEM
  keyId?: string;
}

/** Sends one data message to one registration token. Never throws. */
export interface FcmSender {
  send(token: string, payload: PushPayload): Promise<PushAnswer>;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The service account in FCM_SERVICE_ACCOUNT's JSON, or null if it isn't one. */
export function serviceAccountOf(json: string | undefined): ServiceAccount | null {
  if (!json) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(json);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object") return null;
  const { project_id, client_email, private_key, private_key_id } = o;
  if (typeof project_id !== "string" || !project_id || typeof client_email !== "string" || !client_email) return null;
  if (typeof private_key !== "string" || !private_key.includes("PRIVATE KEY")) return null;
  return { projectId: project_id, clientEmail: client_email, privateKey: private_key, ...(typeof private_key_id === "string" && private_key_id && { keyId: private_key_id }) };
}

/** Access tokens in use in this isolate, by the account they were granted to. */
const tokens = new Map<string, { token: Promise<string>; until: number }>();

const accountKey = (a: ServiceAccount): string => `${a.clientEmail}\n${a.privateKey}`;

/** An access token for `a`: the kept one if it has more than MARGIN_MS left, otherwise a new grant. */
function accessToken(a: ServiceAccount, fetchFn: Fetch, at: number): Promise<string> {
  const id = accountKey(a);
  const kept = tokens.get(id);
  if (kept && at < kept.until) return kept.token;
  const entry = { token: Promise.resolve(""), until: Infinity }; // until the grant says how long
  entry.token = grant(a, fetchFn, at).then(
    ({ token, expiresIn }) => {
      entry.until = at + expiresIn * 1000 - MARGIN_MS;
      return token;
    },
    (e) => {
      if (tokens.get(id) === entry) tokens.delete(id);
      throw e;
    },
  );
  tokens.set(id, entry);
  return entry.token;
}

/** The JWT bearer grant: a signed assertion traded for an access token. Throws on a refusal. */
async function grant(a: ServiceAccount, fetchFn: Fetch, at: number): Promise<{ token: string; expiresIn: number }> {
  const assertion = await signJwt(a, at);
  const r = await fetchFn(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
  });
  if (r.status !== 200) throw new GrantError(`token grant ${r.status}`);
  const got = (await r.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null;
  if (typeof got?.access_token !== "string" || !got.access_token) throw new GrantError("token grant gave no token");
  const expiresIn = typeof got.expires_in === "number" && got.expires_in > 0 ? got.expires_in : JWT_S;
  return { token: got.access_token, expiresIn };
}

/** A refused or broken grant: its message is safe to log. */
class GrantError extends Error {}

/** A sender for `account`, sending with `fetchFn` (the runtime's fetch by default), timed by `now`. */
export function fcmSender(account: ServiceAccount, fetchFn: Fetch = (u, i) => fetch(u, i), now: () => number = Date.now): FcmSender {
  const url = `${FCM}/${encodeURIComponent(account.projectId)}/messages:send`;
  return {
    async send(token, payload) {
      try {
        const bearer = await accessToken(account, fetchFn, now());
        const r = await fetchFn(url, {
          method: "POST",
          headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
          body: JSON.stringify(messageOf(token, payload)),
        });
        if (r.status >= 200 && r.status < 300) return { status: r.status };
        if (r.status === 401) tokens.delete(accountKey(account)); // expired or revoked: a new one next time
        const reason = await reasonOf(r);
        return reason === undefined ? { status: r.status } : { status: r.status, reason };
      } catch (e) {
        // Only a GrantError's message is ours; a runtime's may name the token, so it is scrubbed.
        const reason = (e instanceof Error ? e.message : String(e)).split(token).join("<token>");
        console.error(`push: FCM not reached: ${reason}`);
        return { status: 0, reason };
      }
    },
  };
}

/** The FCM v1 message: data-only, the payload as one string, by priority, collapsed per Channel. */
function messageOf(token: string, payload: PushPayload): object {
  return {
    message: {
      token,
      data: { overline: JSON.stringify(payload) },
      android: { priority: payload.quiet ? "NORMAL" : "HIGH", ttl: "3600s", collapse_key: payload.ref },
    },
  };
}

/** FCM's reason: the FcmError code in its details if there is one, otherwise its status's name. */
async function reasonOf(r: Response): Promise<string | undefined> {
  try {
    const got = (await r.json()) as { error?: { status?: unknown; details?: { "@type"?: unknown; errorCode?: unknown }[] } };
    const code = got?.error?.details?.find((d) => typeof d?.errorCode === "string")?.errorCode;
    if (typeof code === "string") return code;
    return typeof got?.error?.status === "string" ? got.error.status : undefined;
  } catch {
    return undefined;
  }
}

/** FCM's answers that mean the token is gone (protocol, "When the service forgets a token"). Not 400, which is usually ours. */
export const fcmGone = (a: PushAnswer): boolean => (a.status === 404 && a.reason === "UNREGISTERED") || (a.status === 403 && a.reason === "SENDER_ID_MISMATCH");

const b64url = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const part = (o: object): string => b64url(new TextEncoder().encode(JSON.stringify(o)));

/** The grant's assertion: {alg RS256, typ, kid} and {iss, scope, aud, iat, exp}, signed with the account's key. */
async function signJwt(a: ServiceAccount, at: number): Promise<string> {
  let key: CryptoKey;
  try {
    const der = Uint8Array.from(atob(a.privateKey.replace(/-----[^-]+-----/g, "").replace(/\\n|\s+/g, "")), (c) => c.charCodeAt(0));
    key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  } catch {
    throw new GrantError("FCM_SERVICE_ACCOUNT's private_key isn't an RSA key");
  }
  const iat = Math.floor(at / 1000);
  const head = `${part({ alg: "RS256", typ: "JWT", ...(a.keyId && { kid: a.keyId }) })}.${part({ iss: a.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + JWT_S })}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head)));
  return `${head}.${b64url(sig)}`;
}

/** Whether "fcm is off" has been logged in this isolate. */
let saidOff = false;

const accountIn = (env: Env): ServiceAccount | null => {
  const json = (env as Env & { FCM_SERVICE_ACCOUNT?: string }).FCM_SERVICE_ACCOUNT;
  const a = serviceAccountOf(json);
  if (!a && !saidOff) {
    saidOff = true;
    console.log(json ? "push: fcm off, FCM_SERVICE_ACCOUNT isn't a service account's JSON key" : "push: fcm off, FCM_SERVICE_ACCOUNT unset");
  }
  return a;
};

/** The `fcm` kind's adapter: ready when FCM_SERVICE_ACCOUNT holds a service account's key. */
export const fcmAdapter: PushAdapter = {
  ready: (env) => accountIn(env) !== null,
  async send(env, to, payload) {
    const a = accountIn(env);
    if (!a) return { status: 0, reason: "fcm off" };
    return fcmSender(a).send(to.token as string, payload);
  },
  gone: fcmGone,
};
