// Taking turns and the Line (#692, RFC 0013), tap to line up and your turn (#725, RFC 0014):
// docs/client-behaviour.md's "Taking turns", read and worded as core/turns.c does it for the R1,
// the puck and the radio. Words and names
// (talk-names.js), so the page draws each name in a <bdi> (#559). The Radio's side of waiting
// in the Line is in talk-radio.js.

import { nameList } from "./talk-names.js?v=725";

/** How long "Taking turns is now Line up" shows. */
export const TURNS_NOTICE_MS = 5000;

/** The most the Line holds (the service's), and so the most read. */
export const LINE_MAX = 5;

/** `turns` in `joined`, or `mode` in `turns`: "line-up" is Line up, anything else Break in. */
export function readTurns(v) {
  return v === "line-up" ? "line-up" : "break-in";
}

/** `line` in `joined` or `order` in `line`: the sender ids, first first; an entry that isn't one is skipped. */
export function readLine(v) {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff).slice(0, LINE_MAX);
}

const ordinal = (n) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");

/** This Radio's place in the Line, 1 being next, in words: "You're next"; null when not in it. */
export function placeLine(place) {
  if (!place) return null;
  if (place === 1) return "You're next";
  return `You're ${place}${ordinal(place)} in line`;
}

/** The talk button while this Radio waits in the Line (RFC 0014): the word, and what a tap does. */
export const IN_LINE_BUTTON = ["IN LINE", "Tap to leave"];

/** Your turn from the Line, with the button up: the line beneath TALKING while the window is open. */
export const YOUR_TURN_LINE = "Your turn: hold to talk";

/** Your turn passed with no press: shown for MISSED_MS, with no sound. */
export const MISSED_LINE = "Missed your turn";
export const MISSED_MS = 5000;

/**
 * The seconds left in your turn's window, rounded up as the countdown is but with no upper bound,
 * or null once it has passed: from `within` (ms), the clock's time `at` when `granted` came, and
 * now. 5,000 ms left shows 5, 4,000 shows 4, 1 shows 1, and 0 nothing.
 */
export function windowSeconds(within, at, now) {
  const left = at + within - now;
  return left > 0 ? Math.ceil(left / 1000) : null;
}

/** LISTENING's line: "Next: Bob, Cat", the others in the Line in order; null when none is. */
export function nextLine(names) {
  return names.length ? ["Next: ", ...nameList(names)] : null;
}

/** The Talker's line: "Bob is waiting", "Bob and Cat are waiting", "Bob and 2 more are waiting". */
export function waitingLine(names) {
  if (names.length === 0) return null;
  if (names.length === 1) return [{ name: names[0] }, " is waiting"];
  if (names.length === 2) return [{ name: names[0] }, " and ", { name: names[1] }, " are waiting"];
  return [{ name: names[0] }, ` and ${names.length - 1} more are waiting`];
}

const WORDS = { "line-up": "Line up", "break-in": "Break in" };

/** The line, for TURNS_NOTICE_MS, when the Channel's Taking turns changes. */
export const turnsNotice = (mode) => `Taking turns is now ${WORDS[readTurns(mode)]}`;

/** Settings' read-only line. */
export const turnsSetting = (mode) => `Taking turns: ${WORDS[readTurns(mode)]}`;
