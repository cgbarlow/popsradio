// The Turn's countdown (#691): docs/client-behaviour.md's "The countdown", counted as
// core/turns.c counts it for the R1, the puck and the radio. `limit` in `granted`, `talking`
// and `joined` is milliseconds from when the message came until the Turn ends at its limit;
// the Radio counts it on its own clock, and shows the seconds left, rounded up, only from 10
// down to 1. Screen only: no sound. The service's deadline ends the Turn, never this count.

import { named } from "./talk-names.js?v=743";

/** The countdown shows from this many seconds left. */
export const COUNTDOWN_FROM_S = 10;

/** The largest `limit` read (a day); anything else is no countdown. */
export const LIMIT_MAX_MS = 86400000;

/** A `limit` worth counting: a whole number of milliseconds from 0 to LIMIT_MAX_MS. */
export function validLimit(limit) {
  return Number.isInteger(limit) && limit >= 0 && limit <= LIMIT_MAX_MS;
}

/**
 * The seconds left to show, 10 down to 1, or null for nothing: from `limit`, the clock's time
 * `at` when the message with it came, and the clock's time `now`. 10,000 ms left shows 10,
 * 10,001 nothing, 9,001 shows 10, 9,000 shows 9, 1 shows 1, and 0 nothing.
 */
export function countdown(limit, at, now) {
  if (!validLimit(limit)) return null;
  const left = at + limit - now;
  if (left <= 0 || left > COUNTDOWN_FROM_S * 1000) return null;
  return Math.ceil(left / 1000);
}

/**
 * Milliseconds from `now` until what countdown() shows next changes, or null when it never will
 * again (no limit, or the limit passed). For the Radio's timer, so the screen is drawn each second.
 */
export function nextChangeMs(limit, at, now) {
  if (!validLimit(limit)) return null;
  const left = at + limit - now;
  if (left <= 0) return null;
  if (left > COUNTDOWN_FROM_S * 1000) return left - COUNTDOWN_FROM_S * 1000;
  return left - (Math.ceil(left / 1000) - 1) * 1000;
}

/**
 * A listener's LISTENING line with the countdown: "Pop · 8 s left", or "Pop · OPEN · 8 s left"
 * while the Talker is open, as core/turns.c has it. The name drawn in a <bdi>.
 */
export function leftLine(name, secs, open = false) {
  return [...named`${name}`, `${open ? " · OPEN" : ""} · ${secs} s left`];
}
