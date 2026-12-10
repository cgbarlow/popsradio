// The rules for who is pushed to, and when a push is quiet (#479, RFC 0009, protocol "When
// the Service Pushes"). Pure functions and constants, so each rule sits in one place; the
// Account (src/account.ts, pushTargets()) keeps the state they need and applies them.
//
// Where the spec leaves a choice open (#526's open questions, listed on #479), the choice is
// made here, named, and tested in test/notifier.test.mjs.

import { familyOf, type KeptPush, type PushKind } from "./radios.ts";

/** A way the notifier reaches a Radio: one of the push kinds, or `elsewhere` on its own connection (#505). */
export type Way = PushKind | "elsewhere";

export { familyOf };

/** At most this many pushes to one Radio in any minute, across both families. Past it, dropped. */
export const PUSH_LIMIT = 20;
export const PUSH_WINDOW_MS = 60_000;

/** A Turn's `transcript` push goes this long after its `end` at the latest, Transcript or not. */
export const TRANSCRIPT_WAIT_MS = 30_000;

/** A push for the same Radio and Channel within this of its last alerting one is a quiet update. */
export const QUIET_MS = 60_000;

/**
 * Whether a `wake` push starts the 60-second quiet timer for its Radio and Channel (#526,
 * open question 3). Chosen: yes. A wake push is alerting (it is never quiet), so a Radio
 * woken for a Channel and set to `words` gets that Turn's `transcript` push as a quiet
 * update: one alert for the Turn, not two. The narrower of the two readings.
 */
export const WAKE_STARTS_QUIET_TIMER = true;

/**
 * Whether the token `t` is one `event` on the Channel `channel` goes to, before the limits:
 * a `turn` to a wake token for the Channel, and to a notify token set to `turns` whose
 * `refs` hold it, unless its Radio is `woken` for this Channel; a `transcript` only to a
 * notify token set to `words` whose `refs` hold it. `off` gets nothing.
 *
 * A Note (`note`, RFC 0011) sends only a `transcript`, to a notify token set to `turns` or
 * `words` whose `refs` hold the Channel, woken or not: a Note has no wake push, since there
 * is nothing to hear, so a Radio woken for the Channel is not told twice.
 */
export function wants(t: KeptPush, event: "turn" | "transcript", channel: string, woken: ReadonlySet<string>, note = false): boolean {
  if (familyOf(t.kind) === "wake") return !note && event === "turn" && t.ref === channel;
  if (!t.refs?.includes(channel)) return false;
  if (note) return event === "transcript" && (t.notify === "turns" || t.notify === "words");
  if (event === "turn") return t.notify === "turns" && !woken.has(t.radio);
  return t.notify === "words";
}

/**
 * Whether a push of `kind` sent `now` is a quiet update, given when its Radio last had an
 * alerting push for the Channel (`last`, or undefined). A wake push is never quiet.
 */
export function isQuiet(kind: Way, last: number | undefined, now: number): boolean {
  if (kind !== "elsewhere" && familyOf(kind) === "wake") return false;
  return last !== undefined && now - last < QUIET_MS;
}

/** Whether a push sent now restarts its Radio and Channel's quiet timer. */
export function startsQuietTimer(kind: Way, quiet: boolean): boolean {
  if (quiet) return false;
  return kind !== "elsewhere" && familyOf(kind) === "wake" ? WAKE_STARTS_QUIET_TIMER : true;
}

/**
 * Whether `elsewhere` counts against the same 20 a minute as a Radio's pushes (#505; #526
 * asks). Chosen: yes, as the spec says, "counted with its pushes": one count per Radio, so
 * a Radio told on its connection and pushed to as well (a wake token, say) gets at most 20
 * of the two together. One `elsewhere` counts once, however many connections it goes on.
 * False would give `elsewhere` its own 20.
 */
export const ELSEWHERE_COUNTS_WITH_PUSHES = true;

/**
 * Whether the paired Radio `radio`, with `channels` on its list, is one `elsewhere` for a
 * Turn on `channel` goes to (protocol, "elsewhere"): the Channel on its list, no notify
 * token of any kind or setting (a Radio with one is pushed to instead, so it isn't told
 * twice), and not one of `skip`: the Talker's Radio, and the Radios on the Channel now.
 */
export function wantsElsewhere(radio: string, channels: readonly string[], hasNotify: boolean, channel: string, skip: ReadonlySet<string>): boolean {
  return channels.includes(channel) && !hasNotify && !skip.has(radio);
}
