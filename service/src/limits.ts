// The service's own limits on sizes, rates and counts, in one place. The protocol's own
// limits (docs/protocol.md) stay beside the code that keeps them; these are the service's
// choices where the protocol leaves it free, each sized well past what a family uses.

/** The most Persons an Account may have. The Access group holds every Account's, so one Account can't fill it. */
export const MOST_PERSONS = 50;

/** The most pending Invites an Account may have at once, for the same reason. */
export const MOST_INVITES = 20;

/**
 * How many Pairing codes an Account's Admins may try in an hour that match no waiting
 * Radio, by looking one up or adding with it. Past that, codes are refused (429) until
 * the oldest miss is an hour old. A typo or a code that ran out costs one.
 */
export const CODE_MISSES_AN_HOUR = 20;

/** The longest body read on the JSON routes a Radio or a stranger reaches: /radio/pair, /radio/sign-in, /radio/sign-out. */
export const JSON_BODY_MOST = 4 * 1024;

/** /radio/push's: an FCM token is up to 4,096 characters, a Web Push endpoint up to 2,048, so twice the other routes'. */
export const PUSH_BODY_MOST = 8 * 1024;

/** The beta form's (/beta/apply, /beta/withdraw): its answers are up to 2,700 characters, and Turnstile's token up to 2,048. */
export const BETA_BODY_MOST = 32 * 1024;

/** How long a Worker remembers that a key is in no Account, so the same key doesn't ask the one Directory each time. */
export const NOT_PAIRED_MS = 10_000;

/** The most keys it remembers that of, oldest forgotten first. */
export const NOT_PAIRED_MOST = 1000;

/** How soon after fetching them a token with a key id it doesn't know may fetch the Access team's keys again. */
export const CERTS_REFETCH_MS = 60_000;

/**
 * The request's body, or null if it is over `most` bytes: by its Content-Length before
 * anything is read, or, with none, as it streams, reading no more than `most` and a chunk.
 */
export async function readCapped(request: Request, most: number): Promise<Uint8Array | null> {
  const length = request.headers.get("Content-Length");
  if (length !== null && !(Number(length) <= most)) return null;
  if (request.body === null) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > most) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
