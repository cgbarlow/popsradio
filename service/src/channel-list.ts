// A paired Radio's Channel list (#207, RFC 0004 "The Channel list"), and telling it
// when its list changes ("Learning that the list changed").
//
//   GET /radio/channels?key=…&ts=…&nonce=…&sig=…     signed as RFC 0003 says
//   If-None-Match: "<etag>"
//
//   200 {"radio": <its name>, "list": [{"ref","name"}, …]} with an ETag
//   304 unchanged; 400, 401, 403 `Not paired`, 410 `Removed` from the signature;
//   423 `Account closed` with Retry-After: 60 in place of the list while the Account is
//   closed (#447); 429 more than one a second for a key, with Retry-After. Errors are {"error": …}.
//
// talk.html pairs and lists from the site (#284), so every answer carries the same CORS
// as /radio/pair, refusals included, and exposes ETag, Date and Retry-After. If-None-Match
// isn't a header a page may send without asking, so OPTIONS answers the preflight, 204.
// (Joining by reference is a WebSocket, which a browser opens without CORS.)
//
// The identity seam checks the signature (src/identity.ts), and the directory says which
// Account has the key (#334): the list is that Account's order with only the Radio's
// Channels, archived ones left out. The ETag is a hash of the answer, so it changes
// whenever anything in it does.
//
// When an Admin's change in an Account alters any of its paired Radios' answers, every
// connection that Radio has open by reference, on any of that Account's Channels, hears
// {"t":"channels"} (changed(), below). So a Radio just taken off a Channel hears it on
// that Channel too, and is then disconnected from it, with the reason `deleted`. No other
// Account's Radios or Channels are asked.

import type { ChannelEntry } from "./account.ts";
import { byKey, identify } from "./identity.ts";
import type { PairedRadio } from "./radios.ts";
import { accountOf, registerOf } from "./which-account.ts";
import { allowedOrigin } from "./transcribe.ts";
import { ACCOUNT_CLOSED, CLOSED_STATUS, RETRY_AFTER } from "./closed.ts";

/** RFC 0004: at most one list a second per key. */
const LIST_MS = 1000;

export interface ChannelList {
  radio: string;
  list: { ref: string; name: string }[];
}

/** CORS for the site's pages, as /radio/pair has it (src/radio.ts). */
function cors(request: Request, env: Env): Record<string, string> {
  const origin = allowedOrigin(request.headers.get("Origin"), env);
  return origin
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "If-None-Match",
        "Access-Control-Expose-Headers": "ETag, Date, Retry-After",
        Vary: "Origin",
      }
    : { Vary: "Origin" };
}

const json = (request: Request, env: Env, body: object, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(request, env), ...headers } });

/** The Radio's answer, given its Account's Channels in order. */
export function listFor(radio: PairedRadio, channels: ChannelEntry[]): ChannelList {
  const mine = new Set(radio.channels);
  return { radio: radio.name, list: channels.filter((c) => mine.has(c.ref) && !c.archived).map(({ ref, name }) => ({ ref, name })) };
}

/** A strong ETag: the answer's SHA-256, base64url, cut to 22 characters (132 bits). */
async function etagOf(list: ChannelList): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(list))));
  return `"${btoa(String.fromCharCode(...hash)).replace(/\+/g, "-").replace(/\//g, "_").slice(0, 22)}"`;
}

/** If-None-Match names this ETag (compared weakly, as RFC 9110 has it for If-None-Match). */
function unchanged(ifNoneMatch: string | null, etag: string): boolean {
  if (ifNoneMatch === null) return false;
  return ifNoneMatch.split(",").some((t) => {
    const tag = t.trim().replace(/^W\//, "");
    return tag === "*" || tag === etag;
  });
}

/** Each of the Account's paired Radios, by its reference: its answer's ETag, and its Channels. */
async function lists(env: Env, account: string): Promise<Map<string, { etag: string; channels: string[] }>> {
  const reg = registerOf(env, account);
  const radios = await reg.pairedRadios();
  if (radios.length === 0) return new Map();
  const channels = await reg.list();
  return new Map(await Promise.all(radios.map(async (r) => [r.ref, { etag: await etagOf(listFor(r, channels)), channels: r.channels }] as const)));
}

/**
 * Runs an Admin's change in `account`, then tells each of that Account's paired Radios
 * whose answer it altered: on every one of the Account's Channels in use, each connection
 * that Radio joined by reference hears {"t":"channels"}. Every Channel, not only those on
 * its lists, so a Radio just taken off one hears it there; and then its connections to a
 * Channel it was taken off are closed, with the reason `deleted`. An archived Channel has
 * closed its Members already, and a removed Radio is closed by its removal. It also forgets
 * each Push token whose Channel the change took off its Radio's list (#312). Returns the
 * change's answer.
 */
export async function changed(env: Env, account: string, change: () => Promise<Response>): Promise<Response> {
  const before = await lists(env, account);
  const answer = await change();
  const reg = registerOf(env, account);
  // A Channel that left a Radio's list takes its Push token with it (#312, RFC 0005).
  await reg.prunePush();
  const after = await lists(env, account);
  const radios = [...new Set([...before.keys(), ...after.keys()])].filter((r) => before.get(r)?.etag !== after.get(r)?.etag);
  if (radios.length === 0) return answer;
  const objects = await reg.objectsInUse();
  await Promise.all(
    objects.map(async (object) => {
      try {
        await env.CHANNEL.get(env.CHANNEL.idFromName(object)).channels(radios);
      } catch (e) {
        console.error("channels not sent", object, e); // the change stands; the hourly fetch catches it up
      }
    }),
  );
  // A Radio reaches only the Channels on its list, so it leaves those it was taken off.
  const lost = radios.flatMap((r) => {
    const now = after.get(r)?.channels;
    return now === undefined ? [] : (before.get(r)?.channels ?? []).filter((c) => !now.includes(c)).map((ref) => ({ radio: r, ref }));
  });
  await Promise.all(
    lost.map(async ({ radio, ref }) => {
      const found = await reg.resolveRef(ref);
      if (typeof found === "string") return; // archived, deleted or closed: its Members are closed already
      try {
        await env.CHANNEL.get(env.CHANNEL.idFromName(found.object)).closeRadio(radio, "deleted");
      } catch (e) {
        console.error("not closed on a Channel it left", found.object, e);
      }
    }),
  );
  return answer;
}

/** GET /radio/channels: the signed Radio's Channel list, from its own Account. */
export async function radioChannels(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(request, env) });
  if (request.method !== "GET") return json(request, env, { error: "GET only" }, 405, { Allow: "GET, OPTIONS" });
  const signed = byKey(await identify(request, env));
  if ("error" in signed) return json(request, env, { error: signed.error }, signed.status);
  const account = await accountOf(signed.who, env);
  if (account === null) return json(request, env, { error: "Not paired" }, 403); // the key left its Account since the check
  const reg = registerOf(env, account);
  // In place of the list, never 404 or `archived` (#447, RFC 0008): the Radio keeps its list and waits.
  if (await reg.closed()) return json(request, env, { error: ACCOUNT_CLOSED }, CLOSED_STATUS, RETRY_AFTER);
  if (!(await reg.allowList(signed.who.key, LIST_MS))) return json(request, env, { error: "Too many" }, 429, { "Retry-After": "1" });
  const answer = listFor(signed.radio, await reg.list());
  const etag = await etagOf(answer);
  if (unchanged(request.headers.get("If-None-Match"), etag)) return new Response(null, { status: 304, headers: { ETag: etag, ...cors(request, env) } });
  return json(request, env, answer, 200, { ETag: etag });
}
