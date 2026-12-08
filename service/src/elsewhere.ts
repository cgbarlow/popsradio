// `elsewhere` (#505, RFC 0009, protocol "elsewhere"): telling a Radio that keeps a connection
// open about a Turn on one of its other Channels, on that connection, without a push.
//
// The notifier (src/notifier.ts) hands every Turn event here as well as to the push kinds, so
// `elsewhere` keeps their rules: who it goes to is the Account's to say (src/account.ts,
// elsewhereCandidates() and elsewhereTargets(), with the rules in src/push-rules.ts), with the
// same 20 a minute per Radio and the same quiet timer per Radio and Channel.
//
// The Turn is on one Channel's object; the Radio's connection is on another's. The notifier
// reaches it the way {"t":"channels"} does (src/channel-list.ts): through the Account's own
// list of its Channels' objects, with no new binding or route.
//
//   1. the Account names the candidates: paired, the Channel on their list, no notify token,
//      not the Talker's, not on the Channel now. None, and nothing else is asked or woken;
//   2. each of the Account's other Channel objects says which of those it has a connection
//      from, joined by reference (only those carry a Radio);
//   3. the Account counts each Radio that has one against its limits, and says if it's quiet;
//   4. each of those objects sends the message on that Radio's connections.
//
// A Note (RFC 0011, #603) is told as a `transcript` with `note`, to the same Radios.
//
// It runs after `granted`, `talking` and `transcript` have gone, in the Channel's waitUntil,
// so it never holds them up. Nothing is queued or sent again: a connection gone between the
// steps just misses it.

import type { TurnEvent } from "./notifier.ts";
import { registerOf } from "./which-account.ts";

/** The `elsewhere` message, as the protocol lays it out and core/elsewhere.c reads it. */
export interface ElsewhereMessage {
  t: "elsewhere";
  ref: string;
  event: "turn" | "transcript";
  turn: string;
  name: string;
  at?: number; // `transcript` only
  text?: string; // `transcript` only, and only with a Transcript
  quiet?: true;
  note?: true; // a Note's (RFC 0011): `turn` its id, `name` its sender's, `at` its own
}

/** The message for one Radio: made only from the Turn event and whether it's quiet. */
export function elsewhereOf(e: TurnEvent, name: string, quiet: boolean): ElsewhereMessage {
  return {
    t: "elsewhere",
    ref: e.ref,
    event: e.event,
    turn: e.turn,
    name,
    ...(e.event === "transcript" && { at: e.at ?? Date.now() }),
    ...(e.event === "transcript" && e.text !== undefined && { text: e.text }),
    ...(quiet && { quiet: true as const }),
    ...(e.note && { note: true as const }),
  };
}

/** Tells `e` to each connection that should hear it on the Account's other Channels. Never throws. */
export async function tellElsewhere(env: Env, account: string, e: TurnEvent): Promise<void> {
  const name = e.name;
  if (!name) return; // a Turn from before #505 kept no name, and the message needs one
  try {
    const reg = registerOf(env, account);
    const candidates = await reg.elsewhereCandidates(e.ref, e.on, e.talker);
    if (candidates.length === 0) return;
    const objects = await reg.otherObjects(e.ref);
    const found = await Promise.all(
      objects.map(async (object) => {
        try {
          return { object, radios: await env.CHANNEL.get(env.CHANNEL.idFromName(object)).radiosOf(candidates) };
        } catch (err) {
          console.error("elsewhere: not asked", object, err);
          return { object, radios: [] as string[] };
        }
      }),
    );
    const connected = found.flatMap((f) => f.radios);
    if (connected.length === 0) return;
    const targets = await reg.elsewhereTargets(e.ref, connected, e.on, e.talker);
    if (targets.length === 0) return;
    const quiet = new Map(targets.map((t) => [t.radio, t.quiet]));
    await Promise.all(
      found.map(async ({ object, radios }) => {
        const messages = radios.filter((r) => quiet.has(r)).map((radio) => ({ radio, message: elsewhereOf(e, name, quiet.get(radio)!) }));
        if (messages.length === 0) return;
        try {
          await env.CHANNEL.get(env.CHANNEL.idFromName(object)).elsewhere(messages);
        } catch (err) {
          console.error("elsewhere: not sent", object, err);
        }
      }),
    );
  } catch (err) {
    console.error("elsewhere: not sent", err);
  }
}
