// The notifier (#479, RFC 0009, protocol "When the Service Pushes"): one place that sends
// every push, with one adapter per kind.
//
// A Turn sends two events. `turn` goes when the Channel sends `granted`; `transcript` goes
// when the Turn's words are ready, or it is clear none will come (the Channel decides when:
// src/channel.ts). Both carry the same small payload, made here and nowhere else: the
// Channel's ref, the event, the Turn's id, and `quiet` on a quiet update. Never a name,
// words or audio: the Radio looks the Turn up itself.
//
// Who is pushed to, and whether each push is quiet, is the Account's to say
// (src/account.ts, pushTargets(), with the rules in src/push-rules.ts); this file only
// sends. An adapter per kind turns a target and the payload into that kind's request, and
// says which answers mean the token is gone, so it is forgotten.
//
// Adapters: `apns-ptt` and `apns-alert` are real (src/apns.ts). `fcm` (#481) and
// `webpush` (#480) are placeholders that are never ready, so GET /radio/push leaves them
// out and nothing is sent to them; each of those tickets replaces its placeholder with an
// adapter of the same shape. `elsewhere` (#505, src/elsewhere.ts) is not an adapter: it goes
// on a Radio's own connection, but notify() hands it every event, and it shares the
// Account's limits and quiet rule. It alone reads the event's `name`, `at` and `text`.
//
// A test stands in for every kind with PUSH_TEST, a recorder that answers as the test says,
// so the rules are tested with neither Apple nor Google. The older APNS stand-in still
// stands in for `apns-ptt` alone (test/push.test.mjs).

import { alertSenderOf, senderOf } from "./apns.ts";
import { tellElsewhere } from "./elsewhere.ts";
import type { KeptPush, PushKind } from "./radios.ts";
import { registerOf } from "./which-account.ts";

/** The push payload (RFC 0009), the same for every kind. Nothing else, ever. */
export interface PushPayload {
  ref: string;
  event: PushEvent;
  turn: string;
  quiet?: true;
}

export type PushEvent = "turn" | "transcript";

/** What a push service answered: its status (0 if it couldn't be reached) and, for a refusal, its reason. */
export interface PushAnswer {
  status: number;
  reason?: string;
}

/**
 * One kind's way to push. #480 (webpush) and #481 (fcm) each write one of these.
 *
 * - `ready`: whether this deployment can send the kind: its credentials are set. Only ready
 *   kinds are listed by GET /radio/push, chosen for a push, or counted against a Radio's 20.
 * - `send`: one push to one token. Never throws: an unreachable service is status 0. A
 *   success is any 2xx. `payload.quiet` says it is a quiet update, which each kind's
 *   request shows its own way (priority, urgency, sound).
 * - `gone`: whether an answer means the token is gone for good, so it is forgotten.
 * - `publicKey`: webpush only, the VAPID public key GET /radio/push gives.
 */
export interface PushAdapter {
  ready(env: Env): boolean;
  send(env: Env, to: KeptPush, payload: PushPayload): Promise<PushAnswer>;
  gone(answer: PushAnswer): boolean;
  publicKey?(env: Env): string | null;
}

/** A push as the test adapter is handed it: the kind, the Radio, its token and env, and the payload. */
export interface RecordedPush {
  kind: PushKind;
  radio: string;
  token: KeptPush["token"];
  env?: string;
  payload: PushPayload;
}

/** The test adapter (PUSH_TEST): stands in for every kind, records, and answers as the test says. */
export interface TestPushAdapter {
  send(push: RecordedPush): Promise<PushAnswer>;
}

const testOf = (env: Env): TestPushAdapter | undefined => (env as Env & { PUSH_TEST?: TestPushAdapter }).PUSH_TEST;

/** APNs' answers that mean the token is gone (protocol, "When the service forgets a token"). */
const apnsGone = (a: PushAnswer): boolean => a.status === 410 || (a.status === 400 && (a.reason === "BadDeviceToken" || a.reason === "DeviceTokenNotForTopic"));

const apnsPtt: PushAdapter = {
  ready: (env) => senderOf(env) !== null,
  async send(env, to, payload) {
    // A wake push is never quiet, so `quiet` never reaches it (src/push-rules.ts).
    return senderOf(env)!.send({ token: to.token as string, env: to.env ?? "production", payload });
  },
  gone: apnsGone,
};

const apnsAlert: PushAdapter = {
  ready: (env) => alertSenderOf(env) !== null,
  async send(env, to, payload) {
    return alertSenderOf(env)!.send({ token: to.token as string, env: to.env ?? "production", payload });
  },
  gone: apnsGone,
};

/** A kind whose adapter isn't built yet: never ready, so never chosen. Its `gone` is the spec's already. */
const notYet = (gone: PushAdapter["gone"]): PushAdapter => ({
  ready: () => false,
  send: async () => ({ status: 0, reason: "no adapter" }),
  gone,
});

/** Every kind's adapter, in the spec's order. */
export const ADAPTERS: Record<PushKind, PushAdapter> = {
  "apns-ptt": apnsPtt,
  "apns-alert": apnsAlert,
  // #481: 404 UNREGISTERED, or 403 SENDER_ID_MISMATCH. Not 400 INVALID_ARGUMENT, which is usually ours.
  fcm: notYet((a) => (a.status === 404 && a.reason === "UNREGISTERED") || (a.status === 403 && a.reason === "SENDER_ID_MISMATCH")),
  // #480: 404 for an expired subscription, 410 for one the browser dropped.
  webpush: notYet((a) => a.status === 404 || a.status === 410),
};

/** The adapter that sends `kind` here: the test adapter if one stands in, otherwise the kind's own. */
function adapterOf(env: Env, kind: PushKind): PushAdapter {
  const test = testOf(env);
  if (!test) return ADAPTERS[kind];
  return {
    ready: () => true,
    send: (_env, to, payload) => test.send({ kind, radio: to.radio, token: to.token, ...(to.env !== undefined && { env: to.env }), payload }),
    gone: ADAPTERS[kind].gone,
  };
}

/** The kinds this deployment sends to, in the spec's order: what GET /radio/push lists. */
export function pushKinds(env: Env): PushKind[] {
  return (Object.keys(ADAPTERS) as PushKind[]).filter((kind) => adapterOf(env, kind).ready(env));
}

/** The VAPID public key, when this deployment sends `webpush`; otherwise null. */
export function vapidPublicKey(env: Env): string | null {
  if (!pushKinds(env).includes("webpush")) return null;
  return ADAPTERS.webpush.publicKey?.(env) ?? null;
}

/** What happened on a Channel that may push: a Turn started, or its words are ready (or won't come). */
export interface TurnEvent {
  ref: string; // the Channel's reference
  event: PushEvent;
  turn: string; // the Turn's id, made at `granted`
  on: string[]; // the paired Radios on the Channel now
  talker: string | null; // the Talker's Radio, if it is a paired Radio
  // For `elsewhere` only (#505), never the push payload, which payloadOf() makes without them:
  name?: string; // the Talker's name, as in `talking`
  at?: number; // `transcript`: when the Turn ended, or the Transcript's own `at`
  text?: string; // `transcript`: the Transcript's words, when it has one
}

/** The payload for one push: made only from these, so it can carry nothing else. */
export const payloadOf = (ref: string, event: PushEvent, turn: string, quiet: boolean): PushPayload => ({ ref, event, turn, ...(quiet && { quiet: true as const }) });

/**
 * Sends `e` to every token the Account picks, each once, never retried. A token its kind
 * says is gone is forgotten. Never throws; a failure is logged, without the token.
 */
export async function notify(env: Env, account: string, e: TurnEvent): Promise<void> {
  const reg = registerOf(env, account);
  const { targets, unready } = await reg.pushTargets(e.event, e.ref, e.on, e.talker, pushKinds(env));
  // After the pushes are chosen, so a wake push's quiet timer is started first (#505).
  const elsewhere = tellElsewhere(env, account, e);
  // As RFC 0005's service always said: a line for the pushes a missing key held back.
  // With the event and Turn id the push would have carried (never a token), so the smoke checks
  // under `wrangler dev`, where no kind is configured, can look the Turn up (#533).
  for (const [kind, n] of Object.entries(unready)) console.log(`push: skipped ${n}, ${kind} not configured${kind.startsWith("apns") ? " (APNS_KEY_P8, APNS_KEY_ID, APPLE_TEAM_ID unset)" : ""}: ${e.event} ${e.turn}`);
  await Promise.all(
    targets.map(async ({ target, quiet }) => {
      const adapter = adapterOf(env, target.kind);
      try {
        const answer = await adapter.send(env, target, payloadOf(e.ref, e.event, e.turn, quiet));
        if (answer.status >= 200 && answer.status < 300) return;
        console.log(`push: ${target.kind} ${answer.status} ${answer.reason ?? ""} for Radio ${target.radio}`);
        if (adapter.gone(answer)) await reg.forgetPush(target.radio, target.token);
      } catch (err) {
        console.error(`push: ${target.kind} not sent for Radio ${target.radio}`, err);
      }
    }),
  );
  await elsewhere;
}
