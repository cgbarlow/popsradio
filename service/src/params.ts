// The rules for names in URLs, shared by the Channel route and /transcribe. Which
// Account resolves a name is src/which-account.ts's (#334).

/** A Channel's name: 1 to 32 of a-z, 0-9 and '-'. */
export const CHANNEL_RE = /^[a-z0-9-]{1,32}$/;

/** A Member's name: 1 to 32 characters of plain text (below). */
export function validName(name: string): boolean {
  const chars = [...name];
  return chars.length >= 1 && chars.length <= 32 && plainText(name);
}

// What an emoji may join with characters that are otherwise invisible: the zero-width
// joiner between two pictographs (a family, a rainbow flag), and the tags after a black
// flag that make a subdivision's flag (England's). Anywhere else they could make one
// name look like another.
const EMOJI_JOIN = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}])\u{200D}(?=\p{Extended_Pictographic})|(?<=\u{1F3F4})[\u{E0020}-\u{E007E}]+\u{E007F}/gu;

/**
 * Whether `text` is plain text, as a name must be: no control characters (Unicode's Cc),
 * no format characters (Cf: zero-width spaces and joiners, bidi controls, soft hyphens),
 * no line or paragraph separators (Zl, Zp), and no lone surrogates. An emoji's own joiner
 * and tags are allowed. So one Member can't pass for another with invisible characters.
 */
export function plainText(text: string): boolean {
  return !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(text.replace(EMOJI_JOIN, ""));
}

/** A Channel's reference, as a Radio must treat it (RFC 0004): opaque, 1 to 64 of A-Z, a-z, 0-9, - and _. */
export const REF_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Which Channel: by its name (`channel=`), or by its reference (`ref=`, RFC 0004), never both. */
export type Where = { channel: string; ref?: undefined } | { ref: string; channel?: undefined };

/** `channel` or `ref`: null with neither, "bad" with both or one that breaks its rule. */
function where(params: URLSearchParams): Where | "bad" | null {
  const channel = params.get("channel");
  const ref = params.get("ref");
  if (channel !== null && ref !== null) return "bad";
  if (channel !== null) return CHANNEL_RE.test(channel) ? { channel } : "bad";
  if (ref !== null) return REF_RE.test(ref) ? { ref } : "bad";
  return null;
}

/** Where /transcribe sends a Transcript: the Channel, and whose Turn it was. */
export type TranscriptTarget = Where & { who: number; spurt: number };

/**
 * /transcribe's `channel` or `ref`, `who` and `spurt` (protocol, "Transcripts"): null
 * with neither `channel` nor `ref` (answer only, send nothing), "bad" for a 400, or
 * the target.
 */
export function transcriptTarget(params: URLSearchParams): TranscriptTarget | "bad" | null {
  const at = where(params);
  if (at === null || at === "bad") return at;
  const who = uint16(params.get("who"));
  const spurt = uint16(params.get("spurt"));
  if (who === null || spurt === null) return "bad";
  return { ...at, who, spurt };
}

/** A Turn's id (RFC 0009): 16 lowercase hex characters, as the service makes them. */
export const TURN_RE = /^[0-9a-f]{16}$/;

/** What GET /transcripts asks: the Transcripts before a time, or one Turn by its id (#533). */
export type TranscriptsQuery = (Where & { before: number; turn?: undefined }) | { ref: string; channel?: undefined; turn: string };

/** The one 400 body for GET /transcripts' parameters, whichever of them is wrong. */
export const BAD_TRANSCRIPTS_QUERY = "Bad channel, ref, before or turn";

/**
 * GET /transcripts' `channel` or `ref`, and `before` (protocol, "Older Transcripts"): the
 * Channel, and the time (ms since 1970) to list the Transcripts before. Or `ref` and `turn`
 * (protocol, "Looking Up a Turn", #533): one Turn. "bad" for a 400.
 *
 * `turn` is by reference only, so `turn` with `channel`, with `before`, or without `ref` is
 * bad. The spec is silent on a `turn` that isn't a Turn's id (#526): the narrowest reading is
 * that it is a bad parameter like any other, so it is bad too, never `{"turn":null}`.
 */
export function transcriptsQuery(params: URLSearchParams): TranscriptsQuery | "bad" {
  const at = where(params);
  const turn = params.get("turn");
  if (turn !== null) {
    if (at === null || at === "bad" || at.ref === undefined || params.has("before") || !TURN_RE.test(turn)) return "bad";
    return { ref: at.ref, turn };
  }
  const digits = params.get("before") ?? "";
  const before = /^\d{1,16}$/.test(digits) ? Number(digits) : NaN;
  if (at === null || at === "bad" || !Number.isSafeInteger(before)) return "bad";
  return { ...at, before };
}

/** A whole number from 0 to 65535, written in plain digits; otherwise null. */
function uint16(s: string | null): number | null {
  if (s === null || !/^\d{1,5}$/.test(s)) return null;
  const n = Number(s);
  return n <= 0xffff ? n : null;
}

/** A Channel's Taking turns setting (RFC 0013, docs/protocol.md "Taking Turns"): Break in, the default, or Line up. */
export type Turns = "break-in" | "line-up";
export const isTurns = (v: unknown): v is Turns => v === "break-in" || v === "line-up";
