// The Notes this browser Radio has written and not yet seen come back (#605, RFC 0011;
// docs/protocol.md "Notes", docs/client-behaviour.md "Notes"). The phone's NoteOutbox (#607),
// in JavaScript.
//
// A Note is made one line as the service makes it, and goes only when it is 1 to MOST
// characters. It shows at once as SENDING; the service's `note` with our own sender id and
// the same words is its receipt, and takes it out (receipt()), as the Note itself then shows
// among the Transcripts. With no receipt within RECEIPT_MS it is NOT_SENT, and a tap sends it
// again (resend()). Past A_MINUTE sent in the last minute the service would drop it, so it
// isn't sent: it is NOT_SENT at once.
//
// No DOM, and the time passed in, so node --test can check it; talk.js draws it.

/** The longest Note, in Unicode code points once made one line. */
export const MOST = 500;
/** The countdown shows from here down. */
export const COUNTDOWN_FROM = 50;
/** With no receipt this long after it went, a Note is not sent. */
export const RECEIPT_MS = 5000;
/** The most Notes the service takes from one connection in a minute. */
export const A_MINUTE = 20;
const MINUTE_MS = 60_000;

export const SENDING = "SENDING";
export const NOT_SENT = "NOT_SENT";

/** `raw` made one line as the service makes it: each run of white space one space, both ends trimmed. */
export const fold = (raw) => String(raw).replace(/\s+/g, " ").trim();

/** Its length in Unicode code points, as the service counts. */
const length = (text) => [...text].length;

/** How many characters are left of MOST, once `raw` is made one line. Below 0 when it's over. */
export const left = (raw) => MOST - length(fold(raw));

/** What the countdown shows: the characters left, once 50 or fewer are, else "". */
export function countdown(raw) {
  const n = left(raw);
  return n <= COUNTDOWN_FROM ? String(n) : "";
}

const fits = (text) => text !== "" && length(text) <= MOST;

/** Whether `raw` may be sent: 1 to MOST characters once made one line. */
export const maySend = (raw) => fits(fold(raw));

export class NoteOutbox {
  #list = []; // newest first: { id, text, state, sentAt }
  #sends = []; // when each Note went, for A_MINUTE
  #nextId = 1;

  /** Newest first: { id, text, state, sentAt }. */
  get pending() {
    return this.#list.map((p) => ({ ...p }));
  }

  /**
   * Writes `raw` as a Note: null, and nothing written, if it isn't 1 to MOST characters once
   * made one line. SENDING means send its text now; NOT_SENT means don't.
   */
  write(raw, now) {
    const text = fold(raw);
    if (!fits(text)) return null;
    const p = { id: this.#nextId++, text, state: this.#mayGo(now) ? SENDING : NOT_SENT, sentAt: now };
    this.#list.unshift(p);
    return { ...p };
  }

  /** Sends a NOT_SENT Note again: it is SENDING from `now`, or null if it isn't NOT_SENT or can't go yet. */
  resend(id, now) {
    const p = this.#list.find((x) => x.id === id && x.state === NOT_SENT);
    if (!p || !this.#mayGo(now)) return null;
    Object.assign(p, { state: SENDING, sentAt: now });
    return { ...p };
  }

  /**
   * A `note` came: if it's our own (`you`) and its words are a Note here, that Note was sent,
   * and goes. The oldest such goes first, SENDING before NOT_SENT; a late receipt still counts.
   */
  receipt({ text, you }) {
    if (!you || typeof text !== "string") return false;
    const mine = this.#list.filter((p) => p.text === text);
    const hit = mine.findLast((p) => p.state === SENDING) ?? mine.at(-1);
    if (!hit) return false;
    this.#list.splice(this.#list.indexOf(hit), 1);
    return true;
  }

  /** Each SENDING Note with no receipt RECEIPT_MS after it went is NOT_SENT. Says whether any changed. */
  due(now) {
    let changed = false;
    for (const p of this.#list) {
      if (p.state === SENDING && now - p.sentAt >= RECEIPT_MS) {
        p.state = NOT_SENT;
        changed = true;
      }
    }
    return changed;
  }

  /** How long until the next SENDING Note is due, or null if none is sending. */
  nextDue(now) {
    const times = this.#list.filter((p) => p.state === SENDING).map((p) => p.sentAt + RECEIPT_MS - now);
    return times.length ? Math.max(0, Math.min(...times)) : null;
  }

  /** Another Channel: none of these is waited for any more. */
  clear() {
    this.#list = [];
  }

  /** Whether one more may go at `now` (A_MINUTE in a minute, as the service counts), and counts it if so. */
  #mayGo(now) {
    this.#sends = this.#sends.filter((t) => now - t < MINUTE_MS);
    if (this.#sends.length >= A_MINUTE) return false;
    this.#sends.push(now);
    return true;
  }
}
