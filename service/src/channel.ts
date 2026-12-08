// One Durable Object per channel: presence, the floor, audio fan-out and
// Transcripts (/transcribe hands it the words; it never reads audio),
// as protocol v0.1 (docs/protocol.md) sets out.
//
// It uses hibernating WebSockets, so an idle channel costs nothing, and an
// automatic ping -> pong reply that doesn't wake the object. Each socket's
// member id and name live in its attachment, so they survive hibernation.
// The floor is kept in storage too, with an alarm for the 60-second limit (30 for an open Turn).
//
// The Channel's mode, Transcribe or Private (protocol, "Private", #123), lives
// only in storage, so it outlasts this object and everyone going off.
//
// So does its Taking turns (RFC 0013, #687; protocol "Taking Turns"), Break in or Line up,
// which only the register sets: an Owner or Admin changes it through the Portal API, and the
// register tells this object by RPC with the change's number, as an archive change. `joined`
// gives it in `turns`, and a change goes to every Member as `turns`. A move carries it over.
//
// Every Transcript is kept in storage too (protocol, "Transcripts", #119): one
// record per Turn under a key made from `at`, when the Turn ended. A new Turn
// adds a record and rewrites none, and the keys sort by time, so the last 20,
// or the 20 before a time, are one short read.
//
// A Radio that vanishes without closing (a restart, power gone, Wi-Fi gone)
// never fires webSocketClose, and its pings are answered without waking us,
// so the same alarm also checks when each Member was last heard from: the
// automatic pong's timestamp, or a message, or when it joined. A Member silent
// for STALE_MS is closed and let go as if it had left (#87).
//
// It keeps one Turn's Frames, in memory only, so a Radio that joins with `replay=1`
// hears that Turn from its start (#314, protocol "Hearing a Turn from Its Start").
//
// It tells the notifier (src/notifier.ts, #479) when to push: `turn` once `granted` and
// `talking` have gone, with the Turn's id made then; and `transcript` once per Turn, at the
// first of the Transcript going out, the Turn's `end` on a Private Channel or while the
// Account's Transcripts are paused, or TRANSCRIPT_WAIT_MS after `end`. The Turns still
// waiting for that are kept in storage (WORDS_KEY), so the alarm finds them after hibernation.
// Each event carries the Talker's name, and a `transcript` its time and words, for
// `elsewhere` (#505, src/elsewhere.ts), which this object also sends: on the connections
// of the Radios the notifier names, when a Turn is on another of their Channels.
//
// It answers a lookup of one Turn by its id (#533, protocol "Looking Up a Turn"): a kept
// Transcript keeps its Turn's id, with a key from that id to its `at`; besides that, in
// memory only, the id, Talker's name and end time of the last 20 Turns, each for 10 minutes
// after its `end`.
//
// It keeps RFC 0010's limits (#585; protocol, "What the Service Does with a Frame",
// "Control Messages" and "Turn-Taking"): a Turn's Frame budget and the count of its Frames
// forwarded, which a `seq` may run at most SEQ_AHEAD past; a text message over TEXT_MOST
// bytes closes its connection; and for RETAKE_HOLD_MS after a Turn ends, the last Talker's
// `floor` waits, so another Member who asks meanwhile gets the Floor. All in memory only.
//
// A Channel moved to another region (#415) gets a new object there: the old one hands
// over what it keeps (keptForMove, then moveOut, which closes its Members so they join
// again, now at the new one), the new one takes it over, and the old one is erased.
//
// It takes Notes (RFC 0011, #602; protocol "Notes"): a Member's `{"t":"note","text":...}`,
// made one line, needs no Floor and touches none. Each goes to every Member as `note`, and is
// kept with the Transcripts, under the same keys, as one with `"note":true` and no `spurt`,
// with an id made as a Turn's is, so the list, /transcripts, the lookup and a move all carry
// it. On a Private Channel it is sent, and only its id, sender's name and `at` remembered, as
// a Turn's. The last Notes' times of each connection are kept in its attachment, for the limit.
//
// It keeps who is open (RFC 0012, #645; protocol "Open Mode"): a Member's
// `{"t":"open","on":<boolean>}` is kept in its connection's attachment, with the times of its
// last `open`s for the limit, and sent to every Member as `open` with its sender id. `joined`
// lists each open Member with `"open":true`. Nothing else sends `open`: only a Member's own
// says it is open. A connection that closes takes it with it, so a rejoin is never open.
//
// It runs the open Floor rule (RFC 0012, #646; protocol "Open Turns"): a Turn is open when its
// `floor` came from an open Member, kept with the Floor. A `floor` from a Member that is not
// open ends an open Turn with `end` reason `yield` and is granted, and the yielded Member waits
// until that Turn ends, plus its hold; an open Turn ends at OPEN_LIMIT_MS; after its own open
// Turn an open Member's `floor` waits OPEN_RETAKE_HOLD_MS; and an open Turn's Talker sending
// `open` `on:false` ends it with `end` before its `open` goes out.
//
// It keeps when each paired Radio last used it (#636), for the Portal's Members: the time of
// its last Turn, at `granted` and again at its end, or of its last Note, by the Radio's
// reference, in storage (LAST_KEY). Only a time, no words; a move carries it, the later of
// each Radio's winning; a Radio removed from the Account is forgotten.
//
// On a Line up Channel it runs the Line (RFC 0013, #688, and RFC 0014, #722; protocol "The Line"):
// the connections waiting for the Floor, first first, at most LINE_MOST. A `floor` with `line:true`,
// from a Member open or not, while another holds the Floor, joins the back; any other `floor` then
// is `denied`, and nothing yields. `end`, an `open` either way, or a close takes a Member out. When
// a Turn ends, for any reason, the first is granted at once, before any re-take hold, as a Turn
// from the Line: `granted` carries `within`, the Turn waits LINE_WITHIN_MS from the grant for its
// first Frame in place of SILENCE_MS, and its `turn` push goes at that Frame, so a missed one
// pushes nothing. An open Member's `line:true` granted on a free Floor is a Turn from the Line too.
// Each change goes to everyone as `line`. The Line is in memory only and never logged: it is never longer than a Turn, and a Turn
// keeps the object awake with its silence timer, so hibernation never finds one. Lost to a
// restart, its Radios only miss their grant: a press after the Turn's `end` takes the Floor.

import { DurableObject } from "cloudflare:workers";
import { readHeader } from "./frame";
import { agree, NO_VERSION } from "./subprotocol";
import { pausedMessage } from "./quota";
import { notify, type PushEvent } from "./notifier";
import type { ElsewhereMessage } from "./elsewhere";
import { TRANSCRIPT_WAIT_MS } from "./push-rules";
import { newTurnId } from "./random";
import { registerOf } from "./which-account";
import { CLOSE_REASON, closedJoin } from "./closed";
import { JSON_BODY_MOST } from "./limits";
import type { Turns } from "./params";

const MAX_MEMBERS = 10;
/** The most Frames of a Turn kept for a late Radio: 60 s of them, the Turn limit. */
export const KEPT_FRAMES = 3_000;
/** How long an ended Turn is kept for a late Radio after its `end`. */
export const KEEP_AFTER_END_MS = 10_000;
export const SILENCE_MS = 1500;
export const LIMIT_MS = 60_000;
/** RFC 0010's Frame rate: a Turn's budget of Frames at `granted`, and the most it holds. */
export const FRAME_BUDGET = 100;
/** How fast the budget refills. */
export const FRAMES_A_SECOND = 100;
/** How far a Frame's `seq` may run past the count of the Turn's Frames forwarded before it. */
export const SEQ_AHEAD = 50;
/** The longest text message a Radio may send, in UTF-8 bytes: the service's JSON_BODY_MOST. */
export const TEXT_MOST = JSON_BODY_MOST;
/** How long after a Turn ends its Talker's `floor` waits. */
export const RETAKE_HOLD_MS = 500;
/** RFC 0012: an open Turn's limit, in place of LIMIT_MS. */
export const OPEN_LIMIT_MS = 30_000;
/** RFC 0012: how long an open Member's `floor` waits after its own open Turn, in place of RETAKE_HOLD_MS. */
export const OPEN_RETAKE_HOLD_MS = 2_000;
/** RFC 0013: the most Members that wait in the Line. */
export const LINE_MOST = 5;
/** RFC 0014: how long a Turn from the Line waits for its first Frame, in place of SILENCE_MS; `granted`'s `within`. */
export const LINE_WITHIN_MS = 5_000;
// The close for a text message over TEXT_MOST: 1009, Message Too Big (RFC 6455, 7.4.1).
const TOO_BIG_CLOSE = 1009;
// Radios ping every 30 s, so this is two missed pings and a margin. wrangler.jsonc
// sets it as the STALE_MS var, which `wrangler dev --var STALE_MS:3000` can shorten.
export const STALE_MS = 75_000;

interface Member {
  id: number;
  name: string;
}

// A socket's attachment: the Member, and when we last heard from it other than
// by an automatic ping (it starts as the time it joined).
// `unsaid` is the Member's last Turns that ended with no words yet, oldest first, at most
// UNSAID_KEPT: the only Turns /transcribe can give words to.
// `radio` is the paired Radio's reference, for a join by reference (#207, RFC 0004):
// what channels(), radiosOn(), closeRadio() and transcript() look for.
interface Attachment extends Member {
  radio?: string;
  seen?: number;
  unsaid?: EndedTurn[];
  notes?: number[]; // when its Notes in the last minute were sent, oldest first (#602)
  open?: true; // only while the Member is open (RFC 0012, #645)
  opens?: number[]; // when its `open`s in the last minute were sent, oldest first (#645)
}

interface EndedTurn {
  spurt: number;
  at: number;
  turn?: string;
}

/** How many of a Member's ended Turns wait for their words, for a Talker quicker than Whisper. */
const UNSAID_KEPT = 4;

interface Floor {
  who: number;
  grantedAt: number;
  spurt?: number; // from the Turn's Frames; not stored
  turn?: string; // the Turn's id (RFC 0009), for its pushes
  radio?: string; // the Talker's paired Radio, never pushed to for its own Turn
  name?: string; // the Talker's name, for `elsewhere` (#505)
  open?: true; // an open Turn (RFC 0012, #646): its `floor` came from an open Member
  within?: true; // a Turn from the Line (RFC 0014, #722) that has had no Frame yet: it waits LINE_WITHIN_MS for one
}

// The Turns whose `transcript` push hasn't gone yet (#479), each with its Talker's Radio and
// when it goes at the latest: TRANSCRIPT_WAIT_MS after `end`.
const WORDS_KEY = "words-due";
interface WordsDue {
  turn: string;
  radio: string | null;
  due: number;
  name?: string; // the Talker's, for `elsewhere` (#505); absent for a Turn kept before it
  at?: number; // when the Turn ended
}

/** What `elsewhere` says of a Turn besides its id (#505): the Talker's name, and for `transcript` its time and words. */
interface Said {
  name?: string;
  at?: number;
  text?: string;
  note?: true; // a Note's (RFC 0011, #603)
}
// A cap, so the record stays small: past it, the oldest waiting Turn is let go without its push.
const WORDS_KEPT = 20;

/** A kept Transcript: a `transcript` message without its `t`. */
export interface Transcript {
  who: number;
  name: string;
  spurt: number;
  text: string;
  at: number; // when the Turn ended, ms since 1970: unique within the Channel
}

/** A kept Note (RFC 0011): a `note` message without its `t`, and with `"note":true`. */
export interface Note {
  who: number;
  name: string;
  text: string;
  at: number; // when the service got it: unique within the Channel, among Transcripts and Notes
  note: true;
}

/** What the Channel lists and keeps under TRANSCRIPT_PREFIX: Transcripts and Notes, in order of `at`. */
export type Entry = Transcript | Note;

/**
 * A Transcript or Note as storage keeps it: with its Turn's id (#533), when the Channel saw
 * the Turn end, or the Note's own, so a lookup finds it for as long as it is kept. Never
 * sent: see wireOf().
 */
export type KeptTranscript = Entry & { turn?: string };

/** The longest Note, in Unicode code points once made one line (RFC 0011). */
export const NOTE_MOST = 500;
/** The most Notes one connection may send in a minute; past it they are dropped. */
export const NOTES_A_MINUTE = 20;
const NOTE_WINDOW_MS = 60_000;
/** RFC 0012: the most `open` messages a connection sends in a minute. */
export const OPENS_A_MINUTE = 10;
const OPEN_WINDOW_MS = 60_000;

/** What a lookup of one Turn answers (protocol, "Looking Up a Turn", #533). */
export interface TurnFound {
  name: string;
  state: "talking" | "ended";
  at?: number; // ended only
  text?: string; // only with a Transcript, or a kept Note's words
  note?: true; // only for a Note (RFC 0011)
}

/**
 * The last Turns, in memory only (#533): each one's id, its Talker's name, and when it ended.
 * That is all, so it answers on a Private Channel with a name and a time, never words. A
 * restart, or hibernation, loses it, and the lookup is then `null` (a Turn in progress is
 * still found from the Floor, which is kept in storage).
 */
interface RememberedTurn {
  turn: string;
  name: string;
  ended?: number;
  note?: true; // a Note on a Private Channel (RFC 0011): its `at` is `ended`
}
/** How many Turns the Channel remembers. */
export const TURNS_REMEMBERED = 20;
/** How long after its `end` a Turn is remembered. */
export const TURN_REMEMBERED_MS = 10 * 60_000;

const TRANSCRIPTS_PAGE = 20;
// Set while the Channel is archived or deleted (#203): "archived" or "deleted".
const CLOSED_KEY = "closed";
// The register's number for the last archive change applied (#256).
const CHANGE_KEY = "archive-change";
// Set while the Channel's Account is closed (#343, #345, #447): it refuses joins 423 `Account closed`.
const SUSPENDED_KEY = "suspended";
// What a join hears while it is set: the same answers the Worker gives.
const CLOSED_ANSWER = { archived: "The Channel is archived\n", deleted: "No such Channel\n" };
// The Channel's Account and reference (#312), from the Worker on each join, for waking Radios.
const HOME_KEY = "home";
interface Home {
  account: string;
  ref: string;
}
// The Channel's Taking turns (RFC 0013, #687), and the register's number for the change that
// set it: absent until an Owner or Admin sets it, which is Break in.
const TURNS_KEY = "turns";
const TURNS_CHANGE_KEY = "turns-change";
// Set once a Member flips the mode here (#415): a move's copy then leaves the mode alone.
const FLIPPED_KEY = "private-flipped";
// When each paired Radio last took a Turn or sent a Note here (#636): its reference -> ms.
const LAST_KEY = "last-used";
type LastUsed = Record<string, number>;
// How a move closes Members (#415): 1012, Service Restart (RFC 6455, 7.4.1). It is a drop
// to a Radio like any other, not archived, deleted or removed, so it joins again after its
// usual second (docs/protocol.md, "Reconnecting"), and the Worker sends it to the new object.
const MOVED_CLOSE = 1012;
const TRANSCRIPT_PREFIX = "transcript:";
// Zero-padded to the digits of Number.MAX_SAFE_INTEGER, so the keys sort by time.
const transcriptKey = (at: number) => TRANSCRIPT_PREFIX + String(at).padStart(16, "0");
// Beside each Transcript kept with its Turn's id (#533): that id's key, holding the Transcript's `at`.
const turnKey = (turn: string) => "turn:" + turn;
/** A kept Transcript as the wire has it: without its Turn's id. */
const wireOf = ({ turn: _, ...t }: KeptTranscript): Entry => t;

type EndReason = "end" | "silence" | "limit" | "left" | "yield";

/**
 * A Turn's Frame budget and its count of Frames forwarded (RFC 0010), from `granted`. Memory
 * only: a Floor restored after hibernation has none, and takes the first Frame's `seq` as its
 * count (see onFrame), since nothing else says how far the Turn had got.
 */
interface TurnLimits {
  budget: number;
  at: number; // when the budget was last topped up
  forwarded: number;
}

/**
 * A re-take hold (RFC 0010, RFC 0012): a connection, and its Radio's key, whose `floor` waits
 * for a while from `at`: RETAKE_HOLD_MS, or OPEN_RETAKE_HOLD_MS for an open Member after an
 * open Turn (`open`). Held for the Talker of the Turn just ended, and for a Member it yielded.
 */
interface Hold {
  ws?: WebSocket; // none if the runtime no longer lists a connection that left
  radio?: string;
  at: number;
  open?: true;
}

/** A `floor` that waits for its hold, and when the hold is up. */
interface Waiting {
  ws: WebSocket;
  until: number;
  line?: true; // its `floor` had `line:true` (RFC 0013): on a Line up Channel it joins the Line, not denied
}

/** A Turn's limit: 30 s for an open Turn, 60 s for any other. */
const limitOf = (floor: Floor) => (floor.open ? OPEN_LIMIT_MS : LIMIT_MS);
/** RFC 0013's countdown: milliseconds from now until `floor`'s Turn ends with `limit`, by the alarm's deadline. */
const leftOf = (floor: Floor) => Math.max(0, floor.grantedAt + limitOf(floor) - Date.now());
/** RFC 0014: milliseconds from now in which a Turn from the Line that has had no Frame must get one. */
const withinOf = (floor: Floor) => Math.max(0, floor.grantedAt + LINE_WITHIN_MS - Date.now());

/**
 * The Turn kept for a Radio that asks to hear it from its start: from `granted`, a copy
 * of each Frame forwarded, until KEEP_AFTER_END_MS after its `end` (#314). Memory only.
 */
interface KeptTurn {
  who: number;
  name: string;
  spurt?: number; // from its Frames
  frames: ArrayBuffer[];
  ended?: { reason: EndReason; at: number };
}

/** What a Channel's object hands over when the Channel moves to another region (#415). */
export interface KeptForMove {
  private: boolean;
  transcripts: KeptTranscript[]; // and Notes, each with its Turn's or Note's id, if it has one (#533)
  home: Home | null;
  last?: LastUsed; // absent from an object that kept none (#636)
  turns?: { mode: Turns; change: number }; // absent from an object never told one (#687)
}

/** What became of a Turn's words: sent to the Channel, or why not. */
export type TranscriptOutcome = "sent" | "absent" | "private";

export class Channel extends DurableObject<Env> {
  private floor: Floor | null = null;
  private silenceTimer: number | null = null;
  private left = new WeakSet<WebSocket>();
  private heard = new WeakMap<WebSocket, number>(); // last Frame, while awake
  private home: Home | undefined; // the Account and reference, once a join has said (#312)
  private staleMs: number;
  private kept: KeptTurn | null = null;
  private remembered: RememberedTurn[] = []; // the last Turns, oldest first (#533)
  private wordsQueue: Promise<unknown> = Promise.resolve(); // changes to WORDS_KEY, in turn
  private limits: TurnLimits | null = null; // the Floor's Turn's (RFC 0010)
  private holds: Hold[] = []; // for the re-take hold-off
  private yielded: Omit<Hold, "at"> | null = null; // the Member the Floor's Turn yielded, held from its end
  private waiting: Waiting[] = []; // `floor`s held back by it, oldest first
  private holdTimer: number | null = null; // grants the first waiting one when it ends
  private line: WebSocket[] = []; // the Line, first first (RFC 0013, #688): memory only, Line up only

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.staleMs = Number(env.STALE_MS) || STALE_MS;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    ctx.blockConcurrencyWhile(async () => {
      // Waking from hibernation: restore the floor if its holder is still here.
      const saved = await ctx.storage.get<Floor>("floor");
      if (saved && this.socketOf(saved.who)) {
        this.floor = saved;
        this.armSilence();
      } else if (saved) {
        await ctx.storage.delete("floor");
        await this.schedule();
      }
    });
  }

  // A new client. The Worker has already checked the token, channel, name and subprotocol.
  // A join by reference (RFC 0004) also carries `radio`, the paired Radio's reference,
  // and is refused 404 rather than 400 while the Channel is closed, so the Radio fetches
  // its list again. While the Account's Transcripts are paused (RFC 0007, #342) the Worker
  // adds `paused`, when they resume, and the Member hears it straight after `transcripts`.
  async fetch(request: Request): Promise<Response> {
    const params = new URL(request.url).searchParams;
    const name = params.get("name") ?? "";
    const radio = params.get("radio") ?? undefined;
    const paused = params.has("paused") ? Number(params.get("paused")) : null;
    const account = params.get("account");
    const ref = params.get("ref");
    const replay = params.get("replay") === "1"; // the Worker passes it only by reference
    const agreed = agree(request.headers.get("Sec-WebSocket-Protocol"));
    if (!agreed) return new Response(`${NO_VERSION}\n`, { status: 400 });
    // The Account comes before the Channel (docs/protocol.md, "Closed Accounts").
    if (await this.ctx.storage.get(SUSPENDED_KEY)) return closedJoin();
    const closed = await this.ctx.storage.get<"archived" | "deleted">(CLOSED_KEY);
    if (closed) return new Response(CLOSED_ANSWER[closed], { status: radio ? 404 : 400 });
    if (account && ref) await this.setHome({ account, ref });
    await this.dropSilent(); // so joined never lists a Member that's gone
    const isPrivate = await this.isPrivate();
    const turns = await this.turns();
    const kept = await this.transcripts();
    this.line = this.line.filter((ws) => this.isOn(ws)); // as members(): never one that's gone
    const members = this.membersWithOpen(); // each open one with `open: true` (RFC 0012)
    if (members.length >= MAX_MEMBERS) return new Response("Channel full\n", { status: 409 });

    const taken = new Set(members.map((m) => m.id));
    let id = 1;
    while (taken.has(id)) id++; // lowest free id, reused after someone leaves

    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const me: Member = { id, name };
    server.serializeAttachment({ ...me, ...(radio && { radio }), seen: Date.now() } satisfies Attachment);

    send(server, {
      t: "joined",
      v: agreed.version,
      you: id,
      members: [...members, me], // a joiner is never open yet
      talking: this.floor?.who ?? null,
      ...(this.floor && { limit: leftOf(this.floor) }),
      private: isPrivate,
      turns,
      ...(turns === "line-up" && { line: this.lineOrder() }),
    });
    send(server, { t: "transcripts", list: kept });
    if (paused !== null) send(server, pausedMessage(paused));
    // No await from joined to the last kept Frame, so no Frame lands between them.
    if (replay) this.replayTo(server);
    this.broadcast({ t: "member", id, name, present: true }, server);
    await this.schedule();
    // RFC 0001: the runtime doesn't add the selected subprotocol for us, so the 101 carries it.
    const headers = agreed.protocol ? { "Sec-WebSocket-Protocol": agreed.protocol } : undefined;
    return new Response(null, { status: 101, webSocket: client, headers });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const me = memberOf(ws);
    if (!me) return;
    if (typeof message !== "string") {
      this.heard.set(ws, Date.now());
      return this.onFrame(ws, me, message);
    }
    if (tooBig(message)) {
      // Unread (RFC 0010): the Member leaves, so a Turn it held ends `left`, and is closed.
      await this.onLeave(ws);
      try {
        ws.close(TOO_BIG_CLOSE, "too big");
      } catch {
        // already closed
      }
      return;
    }
    ws.serializeAttachment({ ...attachmentOf(ws)!, seen: Date.now() } satisfies Attachment); // rare: kept across hibernation

    let msg: { t?: unknown; on?: unknown; line?: unknown };
    try {
      msg = JSON.parse(message);
    } catch {
      return; // not JSON: ignore
    }
    switch (msg?.t) {
      case "floor":
        return this.onFloor(ws, me, msg.line === true);
      case "end":
        if (this.floor?.who === me.id) await this.endTurn("end");
        else if (this.line.includes(ws)) this.leaveLine(ws); // its person let go (RFC 0013)
        return;
      case "private":
        return this.onPrivate(me, msg.on);
      case "note":
        return this.onNote(ws, me, (msg as { text?: unknown }).text);
      case "open":
        return this.onOpen(ws, me, msg.on);
      case "ping": // a ping that isn't byte-for-byte {"t":"ping"} reaches here
        send(ws, { t: "pong" });
        return;
      default:
        return; // unknown types are ignored, so later versions can add them
    }
  }

  /**
   * A Turn's words, from /transcribe (#104): kept, and sent to every Member, the
   * Talker included, if the Channel isn't Private, `who` is the caller's own connection
   * here, and `spurt` one of its Turns that ended with no words yet. `radio` is the caller's:
   * a paired Radio's reference, which must be the connection's, or null for a request by
   * name, whose connection must be one joined by name. Anything else is "absent".
   */
  async transcript(who: number, spurt: number, text: string, radio: string | null): Promise<TranscriptOutcome> {
    if (await this.isPrivate()) return "private";
    if (await this.ctx.storage.get(CLOSED_KEY)) return "absent"; // archived or deleted: nothing kept
    const talker = this.socketOf(who);
    const a = talker && attachmentOf(talker);
    if (!talker || !a || (a.radio ?? null) !== radio) return "absent";
    const unsaid = a.unsaid ?? [];
    const seen = unsaid.find((t) => t.spurt === spurt);
    if (!seen) return "absent";
    // Taken before anything else waits, so a Turn gets its words once.
    talker.serializeAttachment({ ...a, unsaid: unsaid.filter((t) => t !== seen) } satisfies Attachment);
    let at = seen.at;
    // `at` is the key, so it must be free: nothing kept is ever written over.
    while ((await this.ctx.storage.get(transcriptKey(at))) !== undefined) at++;
    const kept: Transcript = { who, name: a.name, spurt, text, at };
    await this.keepTranscript({ ...kept, ...(seen.turn && { turn: seen.turn }) });
    this.broadcast({ t: "transcript", ...kept });
    // Only now the `transcript` push (#479): it never holds up the message.
    if (seen.turn) this.ctx.waitUntil(this.wordsReady(seen.turn, { at, text }));
    return "sent";
  }

  /** Writes a Transcript at its `at`, and with a Turn's id, that id's key beside it (#533). */
  private async keepTranscript(t: KeptTranscript): Promise<void> {
    await this.ctx.storage.put(transcriptKey(t.at), t);
    if (t.turn) await this.ctx.storage.put(turnKey(t.turn), t.at);
  }

  /**
   * One Turn by its id (protocol, "Looking Up a Turn", #533): its kept Transcript's name, `at`
   * and words; or, from the Floor, a Turn in progress; or, from memory, a Turn remembered
   * since its `end`, with its name and end time and no words. Null for any other.
   */
  async turn(id: string): Promise<TurnFound | null> {
    const at = await this.ctx.storage.get<number>(turnKey(id));
    const t = at === undefined ? undefined : await this.ctx.storage.get<KeptTranscript>(transcriptKey(at));
    if (t?.turn === id) return { name: t.name, state: "ended", at: t.at, text: t.text, ...("note" in t && { note: true as const }) };
    this.forgetOldTurns();
    const r = this.remembered.find((r) => r.turn === id);
    if (this.floor?.turn === id) {
      const talker = this.socketOf(this.floor.who);
      const name = r?.name ?? (talker && memberOf(talker)?.name);
      if (name !== undefined) return { name, state: "talking" };
    }
    return r?.ended !== undefined ? { name: r.name, state: "ended", at: r.ended, ...(r.note && { note: true as const }) } : null;
  }

  /** Lets go of the Turns remembered past TURN_REMEMBERED_MS after their `end`. */
  private forgetOldTurns(): void {
    const now = Date.now();
    this.remembered = this.remembered.filter((r) => r.ended === undefined || now - r.ended < TURN_REMEMBERED_MS);
  }

  /**
   * Tells every connection of these paired Radios that its Channel list changed
   * (RFC 0004, {"t":"channels"}). Returns how many it told.
   */
  async channels(radios: string[]): Promise<number> {
    const told = this.openSockets().filter((ws) => {
      const radio = attachmentOf(ws)?.radio;
      return radio !== undefined && radios.includes(radio);
    });
    for (const ws of told) send(ws, { t: "channels" });
    return told.length;
  }

  /** Which of `radios` have a connection here, joined by reference (#505): what `elsewhere` can go on. */
  async radiosOf(radios: string[]): Promise<string[]> {
    const wanted = new Set(radios);
    return [...new Set((await this.radiosOn()).filter((r) => wanted.has(r)))];
  }

  /**
   * Sends each message on every connection here of its paired Radio (#505): `elsewhere`, for
   * a Turn on another of its Channels. A join by name has no Radio, so never hears one.
   * Returns how many connections it told.
   */
  async elsewhere(messages: { radio: string; message: ElsewhereMessage }[]): Promise<number> {
    let told = 0;
    for (const ws of this.openSockets()) {
      const radio = attachmentOf(ws)?.radio;
      if (radio === undefined) continue;
      for (const m of messages) {
        if (m.radio !== radio) continue;
        send(ws, m.message);
        told++;
      }
    }
    return told;
  }

  /**
   * Tells every Member that the Account's Transcripts are paused until `resumes`, or (null)
   * have resumed early (RFC 0007, #342). The Channel keeps nothing of it: the Account does.
   */
  async paused(resumes: number | null): Promise<void> {
    this.broadcast(pausedMessage(resumes));
  }

  /** Up to 20 kept Transcripts and Notes, oldest first: the last ones, or those before `before`. */
  async transcripts(before?: number): Promise<Entry[]> {
    const found = await this.ctx.storage.list<KeptTranscript>({
      prefix: TRANSCRIPT_PREFIX,
      end: before === undefined ? undefined : transcriptKey(before),
      reverse: true,
      limit: TRANSCRIPTS_PAGE,
    });
    return [...found.values()].reverse().map(wireOf);
  }

  /**
   * A new Channel's object, got first with its Account's region as the location hint
   * (#336): it keeps the region, so it exists there from now on, before anyone joins.
   */
  async place(region: string): Promise<void> {
    await this.ctx.storage.put("region", region);
  }

  /**
   * Everything the Channel keeps, for its move to another region (#415): its mode, every
   * Transcript, and its Account. Null once erased: it has handed everything over already,
   * so a move sent again after the erase can't write an empty mode over the new object's.
   */
  async keptForMove(): Promise<KeptForMove | null> {
    if ((await this.ctx.storage.get(CLOSED_KEY)) === "deleted") return null;
    const all = await this.ctx.storage.list<KeptTranscript>({ prefix: TRANSCRIPT_PREFIX });
    const home = this.home ?? (await this.ctx.storage.get<Home>(HOME_KEY)) ?? null;
    const mode = await this.ctx.storage.get<Turns>(TURNS_KEY);
    const turns = mode && { mode, change: (await this.ctx.storage.get<number>(TURNS_CHANGE_KEY)) ?? 0 };
    return { private: await this.isPrivate(), transcripts: [...all.values()], home, last: await this.lastUsed(), ...(turns && { turns }) };
  }

  /**
   * The Channel's move away (#415): closes every Member, so each joins again, at the new
   * object now that the register points there; then everything it keeps, as keptForMove().
   */
  async moveOut(): Promise<KeptForMove | null> {
    await this.closeSockets("", MOVED_CLOSE);
    return this.keptForMove();
  }

  /**
   * The new object of a Channel moved to `region` (#415) takes over what the old one kept.
   * Run again, it adds only what it hasn't got: a Transcript it has is skipped, and one
   * whose time is taken by another of its own is kept just after, as transcript() does.
   * The mode is the old one's unless a Member has flipped it here since; the Taking turns
   * the old one's unless a newer change has reached this one.
   */
  async takeOver(kept: KeptForMove | null, region: string): Promise<void> {
    await this.place(region);
    if (!kept) return; // the old object was erased: it handed everything over before
    if (!(await this.ctx.storage.get(FLIPPED_KEY))) await this.ctx.storage.put("private", kept.private);
    if (kept.home && !(await this.ctx.storage.get(HOME_KEY))) await this.ctx.storage.put(HOME_KEY, kept.home);
    if (kept.turns) await this.keepTurns(kept.turns.mode, kept.turns.change);
    for (const [radio, at] of Object.entries(kept.last ?? {})) await this.used(radio, at);
    for (const t of kept.transcripts) {
      let at = t.at;
      let here: Entry | undefined;
      while ((here = await this.ctx.storage.get<Entry>(transcriptKey(at))) !== undefined && !sameWords(here, t)) at++;
      if (here === undefined) await this.keepTranscript({ ...t, at });
    }
  }

  /** The Channel's mode: true for Private, false for Transcribe, which it starts as. */
  async isPrivate(): Promise<boolean> {
    return (await this.ctx.storage.get<boolean>("private")) ?? false;
  }

  /** The Channel's Taking turns (RFC 0013): Break in until an Owner or Admin sets it. */
  async turns(): Promise<Turns> {
    return (await this.ctx.storage.get<Turns>(TURNS_KEY)) ?? "break-in";
  }

  /**
   * Its Taking turns, set by an Owner or Admin in the register (#687), with the register's
   * change number `change`: kept, and told to every Member with `turns` if it changed. A
   * change no newer than the last one applied is ignored, as setArchived()'s is (#256).
   * Archived, it keeps it for when it is brought back; deleted, it keeps nothing.
   */
  async setTurns(mode: Turns, change: number): Promise<void> {
    if ((await this.ctx.storage.get(CLOSED_KEY)) === "deleted") return;
    const was = await this.turns();
    if (!(await this.keepTurns(mode, change)) || mode === was) return;
    if (was === "line-up") {
      // Break in now (RFC 0013): each waiter is denied, then everyone hears the Line empty.
      const who = this.floor?.who;
      for (const ws of this.line) if (who !== undefined) send(ws, { t: "denied", who });
      this.line = [];
      this.broadcast({ t: "line", order: [] });
    }
    this.broadcast({ t: "turns", mode });
  }

  /** Keeps `mode` as its Taking turns if `change` is newer than the last applied; true if it did. */
  private async keepTurns(mode: Turns, change: number): Promise<boolean> {
    if (change <= ((await this.ctx.storage.get<number>(TURNS_CHANGE_KEY)) ?? 0)) return false;
    await this.ctx.storage.put(TURNS_CHANGE_KEY, change);
    await this.ctx.storage.put(TURNS_KEY, mode);
    return true;
  }

  /**
   * Archives the Channel (#203), or brings it back, as the register's change number
   * `change` says. Archived, it closes every Member and refuses joins and Transcripts.
   * The refusal is kept in storage, so it also catches a join the Worker looked up just
   * before the register archived the Channel. A change no newer than the last one
   * applied is ignored, so two admin requests that cross end as the register does (#256).
   */
  async setArchived(on: boolean, change: number): Promise<void> {
    if ((await this.ctx.storage.get(CLOSED_KEY)) === "deleted") return;
    if (change <= ((await this.ctx.storage.get<number>(CHANGE_KEY)) ?? 0)) return;
    await this.ctx.storage.put(CHANGE_KEY, change);
    if (on) await this.closeAll("archived");
    else await this.ctx.storage.delete(CLOSED_KEY);
  }

  /**
   * Its Account is closed, or open again: suspended by a Steward (#343) or being deleted by
   * an Owner (#345); the register says which, and tells it `on` only while either holds.
   * Closed, it closes every Member with 1000 `closed` and refuses joins 423 `Account closed`
   * until opened (#447, docs/protocol.md "Closed Accounts"). Its archived or deleted state is
   * its own, and stays.
   */
  async suspend(on: boolean): Promise<void> {
    if (!on) return void (await this.ctx.storage.delete(SUSPENDED_KEY));
    await this.ctx.storage.put(SUSPENDED_KEY, true);
    await this.closeSockets(CLOSE_REASON);
  }

  /** Closes every Member's connection with status `code` (1000 unless said) and `reason`, and lets each go. */
  private async closeSockets(reason: string, code = 1000): Promise<void> {
    this.line = []; // all going: nobody is granted from the Line, nor pushed for
    for (const ws of this.openSockets()) {
      await this.onLeave(ws);
      try {
        ws.close(code, reason);
      } catch {
        // already closed
      }
    }
  }

  /** Closes every Member and refuses joins and Transcripts, archived or deleted. */
  private async closeAll(reason: "archived" | "deleted"): Promise<void> {
    await this.ctx.storage.put(CLOSED_KEY, reason);
    await this.closeSockets(reason);
  }

  /**
   * Closes every Member and removes everything kept: its Transcripts and mode (#203).
   * It stays closed for good: a deleted Channel's object is never used again. `moved`: the
   * Channel moved to another region (#415), so a Member that reached this object late is
   * closed as a drop, as moveOut() closes them, and joins the new object.
   */
  async erase(moved = false): Promise<void> {
    if (moved) await this.closeSockets("", MOVED_CLOSE);
    await this.closeAll("deleted");
    this.floor = null;
    this.kept = null;
    this.remembered = [];
    this.clearSilence();
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.put(CLOSED_KEY, "deleted");
  }

  /** The references of the paired Radios on the Channel now (#280), for the Portal's Members. */
  async radiosOn(): Promise<string[]> {
    return this.openSockets()
      .map((ws) => attachmentOf(ws)?.radio)
      .filter((r): r is string => r !== undefined);
  }

  /**
   * The references of the paired Radios open on the Channel now (RFC 0012, #650), for the
   * Portal's Members: read from each connection's own `open`, so nothing more is kept.
   */
  async radiosOpen(): Promise<string[]> {
    return this.openSockets()
      .map((ws) => attachmentOf(ws))
      .filter((a) => a?.open === true)
      .map((a) => a!.radio)
      .filter((r): r is string => r !== undefined);
  }

  /** When each paired Radio last took a Turn or sent a Note here (#636), by its reference: for the Portal's Members. */
  async lastUsed(): Promise<LastUsed> {
    return (await this.ctx.storage.get<LastUsed>(LAST_KEY)) ?? {};
  }

  /** Keeps `at` as `radio`'s last use of the Channel, unless it has a later one (#636). */
  private async used(radio: string | undefined, at: number): Promise<void> {
    if (radio === undefined) return;
    const last = await this.lastUsed();
    if ((last[radio] ?? -Infinity) >= at) return;
    await this.ctx.storage.put(LAST_KEY, { ...last, [radio]: at });
  }

  /**
   * Closes every connection of a Radio here. For one an Admin removed (#280, RFC 0003
   * "Removal"), the reason `removed`: it reconnects, meets 410, and pairs again. For one taken
   * off this Channel, `deleted`, as for a Channel deleted: to that Radio it is gone, and it
   * fetches its list again. Returns how many. A removed Radio's last use (#636) is forgotten.
   */
  async closeRadio(radio: string, reason: "removed" | "deleted" = "removed"): Promise<number> {
    if (reason === "removed") {
      const { [radio]: gone, ...last } = await this.lastUsed();
      if (gone !== undefined) await this.ctx.storage.put(LAST_KEY, last);
    }
    const gone = this.openSockets().filter((ws) => attachmentOf(ws)?.radio === radio);
    for (const ws of gone) {
      await this.onLeave(ws);
      try {
        ws.close(1000, reason);
      } catch {
        // already closed
      }
    }
    return gone.length;
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    await this.onLeave(ws);
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.onLeave(ws);
  }

  // The 60-second limit, and Members gone silent: the alarm is set for whichever comes first.
  async alarm(): Promise<void> {
    if (this.floor && Date.now() - this.floor.grantedAt >= limitOf(this.floor) - 100) await this.endTurn("limit");
    await this.dropSilent();
    this.dropKeptIfOld();
    await this.wordsOverdue();
    await this.schedule();
  }

  /** A `floor`; `line`: it had `line:true`, from a Radio that can wait in the Line (RFC 0013). */
  private async onFloor(ws: WebSocket, me: Member, line: boolean): Promise<void> {
    const lineUp = (await this.turns()) === "line-up";
    if (lineUp && this.line.includes(ws)) return; // already waiting: changes nothing, not answered
    const until = this.floor === null ? this.heldBack(ws) : null;
    if (until !== null) {
      // The re-take hold-off (RFC 0010): it waits, and is answered when it ends or someone else asks.
      if (!this.waiting.some((w) => w.ws === ws)) this.waiting.push({ ws, until, ...(line && { line: true as const }) });
      this.armHold();
      return;
    }
    if (this.floor === null) {
      // Anyone the hold-off held back hears who has the Floor now, after `granted` and `talking`.
      const held = this.waiting;
      this.endHold();
      await this.grant(ws, me, lineUp && line && attachmentOf(ws)?.open === true);
      await this.lineOrDeny(held.filter((w) => w.ws !== ws), me.id);
    } else if (this.floor.who === me.id) {
      send(ws, { t: "granted", limit: leftOf(this.floor), ...(this.floor.within && { within: withinOf(this.floor) }) });
    } else if (lineUp) {
      // The Line (RFC 0013, RFC 0014): no `floor` ends another's Turn; a tap, open or not, joins.
      if (line && this.line.length < LINE_MOST) this.joinLine(ws);
      else send(ws, { t: "denied", who: this.floor.who });
    } else if (this.floor.open && !attachmentOf(ws)?.open) {
      // A pressed button beats an open microphone (RFC 0012): the open Turn ends `yield`, and
      // this `floor` is granted as if the Floor were free. The yielded Member waits until the
      // pressed Turn ends, plus its hold.
      const { who, radio } = this.floor;
      const was = this.socketOf(who);
      await this.endTurn("yield");
      this.endHold();
      await this.grant(ws, me);
      this.yielded = { ...(was && { ws: was }), ...(radio && { radio }), open: true };
    } else {
      send(ws, { t: "denied", who: this.floor.who });
    }
  }

  /**
   * When `ws`'s `floor` may be answered, if it waits for a re-take hold: it is the connection,
   * or its Radio's, of the last Turn's Talker or of a Member that Turn yielded. Otherwise null.
   */
  private heldBack(ws: WebSocket): number | null {
    const a = attachmentOf(ws);
    for (const h of this.holds) {
      const same = (h.ws !== undefined && ws === h.ws) || (a?.radio !== undefined && a.radio === h.radio);
      if (!same) continue;
      const until = h.at + (h.open && a?.open ? OPEN_RETAKE_HOLD_MS : RETAKE_HOLD_MS);
      if (until > Date.now()) return until;
    }
    return null;
  }

  /** Sets the hold-off's timer for the first waiting `floor` whose hold is up. */
  private armHold(): void {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    const next = Math.min(...this.waiting.map((w) => w.until));
    this.holdTimer = setTimeout(() => void this.holdEnded(), Math.max(0, next - Date.now()));
  }

  /** A hold is up with no one else asking: the first waiting whose hold is up is granted, any other denied. */
  private async holdEnded(): Promise<void> {
    this.holdTimer = null;
    const waiting = this.waiting.filter((w) => !this.left.has(w.ws) && w.ws.readyState === WebSocket.OPEN);
    const first = waiting.find((w) => w.until <= Date.now());
    if (!first) {
      // Only floors with a longer hold still wait.
      this.waiting = waiting;
      if (waiting.length > 0) this.armHold();
      return;
    }
    this.endHold();
    const me = memberOf(first.ws);
    if (!me || this.floor !== null) return;
    // An open Member's tap that crossed the Turn's end (RFC 0014) is a Turn from the Line.
    const fromLine = first.line === true && attachmentOf(first.ws)?.open === true && (await this.turns()) === "line-up";
    if (this.floor !== null) return;
    await this.grant(first.ws, me, fromLine);
    await this.lineOrDeny(waiting.filter((w) => w !== first), me.id);
  }

  /**
   * The `floor`s the hold-off held back, now that `who` has the Floor: on a Line up Channel each
   * with `line:true`, open or not (RFC 0014), joins the Line while it has room; any other is denied.
   */
  private async lineOrDeny(held: Waiting[], who: number): Promise<void> {
    if (held.length === 0) return;
    const lineUp = (await this.turns()) === "line-up";
    for (const w of held) {
      if (lineUp && w.line && this.line.length < LINE_MOST && this.isOn(w.ws)) this.joinLine(w.ws);
      else send(w.ws, { t: "denied", who });
    }
  }

  /** Puts `ws` at the back of the Line, and tells everyone (RFC 0013). Its own id in `line` is its answer. */
  private joinLine(ws: WebSocket): void {
    if (this.line.includes(ws)) return;
    this.line.push(ws);
    this.broadcast({ t: "line", order: this.lineOrder() });
  }

  /** Takes `ws` out of the Line, its person having tapped to leave, its `open` changed or its connection closed, and tells everyone. */
  private leaveLine(ws: WebSocket): void {
    if (!this.line.includes(ws)) return;
    this.line = this.line.filter((w) => w !== ws);
    this.broadcast({ t: "line", order: this.lineOrder() });
  }

  /**
   * The Floor is free after a Turn: the first in the Line still here is granted at once, as if
   * the Floor were free, ahead of any re-take hold, as a Turn from the Line (RFC 0014), then
   * everyone hears the rest of the Line.
   */
  private async passFromLine(): Promise<void> {
    if (this.floor !== null) return;
    this.line = this.line.filter((ws) => this.isOn(ws));
    const next = this.line.shift();
    const me = next && memberOf(next);
    if (!next || !me) return;
    this.endHold(); // the Line's grant: no one held back waits on it now
    await this.grant(next, me, true);
    this.broadcast({ t: "line", order: this.lineOrder() });
  }

  /** The sender ids in the Line, first first. */
  private lineOrder(): number[] {
    return this.line.map((ws) => memberOf(ws)?.id).filter((id): id is number => id !== undefined);
  }

  /** Whether `ws` is still an open connection, not let go. */
  private isOn(ws: WebSocket): boolean {
    return !this.left.has(ws) && ws.readyState === WebSocket.OPEN;
  }

  /** Lets go of the hold-off and whoever waits for it. */
  private endHold(): void {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.waiting = [];
    this.holds = [];
  }

  /**
   * Gives `ws`'s Member the free Floor: `granted`, then `talking` to everyone else. An open
   * Member's Turn is open. `fromLine`: a Turn from the Line (RFC 0014), whose `granted` carries
   * `within`, which waits LINE_WITHIN_MS for its first Frame, and whose `turn` push waits for it.
   */
  private async grant(ws: WebSocket, me: Member, fromLine = false): Promise<void> {
    const a = attachmentOf(ws);
    const radio = a?.radio;
    this.floor = {
      who: me.id,
      grantedAt: Date.now(),
      turn: newTurnId(),
      name: me.name,
      ...(radio && { radio }),
      ...(a?.open && { open: true as const }),
      ...(fromLine && { within: true as const }),
    };
    this.limits = { budget: FRAME_BUDGET, at: this.floor.grantedAt, forwarded: 0 };
    // granted goes out before any of the turn's frames are accepted
    this.kept = { who: me.id, name: me.name, frames: [] }; // the last Turn's are dropped at once
    this.forgetOldTurns();
    this.remembered = [...this.remembered, { turn: this.floor.turn!, name: me.name }].slice(-TURNS_REMEMBERED);
    const limit = limitOf(this.floor);
    send(ws, { t: "granted", limit, ...(fromLine && { within: LINE_WITHIN_MS }) });
    this.broadcast({ t: "talking", who: me.id, limit }, ws);
    // Only now the pushes (#312, #479): they never hold up granted or talking. A Turn from the
    // Line's goes at its first Frame (RFC 0014), so a missed one wakes no one.
    if (!fromLine) this.pushTurn(this.floor);
    this.armSilence(); // silence is counted from the grant
    await this.ctx.storage.put("floor", this.floor);
    await this.used(radio, this.floor.grantedAt);
    await this.schedule();
  }

  /** The `turn` push for the Floor's Turn (#312, #479). */
  private pushTurn(floor: Floor): void {
    this.ctx.waitUntil(this.push("turn", floor.turn!, floor.radio ?? null, { name: floor.name }));
  }

  /** Keeps which Account the Channel is in and its reference, as the Worker says on each join (#312). */
  private async setHome(home: Home): Promise<void> {
    if (this.home?.account === home.account && this.home.ref === home.ref) return;
    this.home = home;
    await this.ctx.storage.put(HOME_KEY, home);
  }

  /**
   * Hands `event` for the Turn `turn` to the notifier (#312, #479), which pushes to the
   * Radios that want it and aren't on the Channel now, nor the `talker`'s. A failure is
   * logged and the Channel goes on.
   */
  private async push(event: PushEvent, turn: string, talker: string | null, said: Said = {}): Promise<void> {
    try {
      const home = this.home ?? (await this.ctx.storage.get<Home>(HOME_KEY));
      if (!home) return;
      await notify(this.env, home.account, { ref: home.ref, event, turn, on: await this.radiosOn(), talker, ...said });
    } catch (e) {
      console.error("push: not sent", e);
    }
  }

  /**
   * A Turn ended (#479): its `transcript` push waits for the Transcript, at most
   * TRANSCRIPT_WAIT_MS, or goes now if none will come, the Channel being Private or the
   * Account's Transcripts paused.
   */
  private async turnEnded(turn: string, radio: string | null, at: number, name: string | undefined): Promise<void> {
    await this.words((waiting) => [[...waiting, { turn, radio, due: at + TRANSCRIPT_WAIT_MS, at, ...(name !== undefined && { name }) }], null]);
    this.ctx.waitUntil(this.unlessWordsWillCome(turn));
  }

  /** Sends a Turn's `transcript` push now if no Transcript will come for it. */
  private async unlessWordsWillCome(turn: string): Promise<void> {
    try {
      let none = await this.isPrivate();
      if (!none) {
        const home = this.home ?? (await this.ctx.storage.get<Home>(HOME_KEY));
        none = home !== undefined && (await registerOf(this.env, home.account).pausedUntil(Date.now())) !== null;
      }
      if (none) await this.wordsReady(turn);
    } catch (e) {
      console.error("push: not sent", e);
    }
  }

  /**
   * The `transcript` push for the Turn `turn`, if it hasn't gone: once per Turn, whichever
   * moment comes first. `words`: the Transcript's time and words, when it is the Transcript.
   */
  private async wordsReady(turn: string, words?: { at: number; text: string }): Promise<void> {
    const due = await this.words((waiting) => {
      const found = waiting.find((w) => w.turn === turn);
      return [waiting.filter((w) => w !== found), found];
    });
    if (!due) return; // it went already
    const said: Said = { name: due.name, at: words?.at ?? due.at ?? due.due - TRANSCRIPT_WAIT_MS, ...(words && { text: words.text }) };
    this.ctx.waitUntil(this.push("transcript", turn, due.radio, said));
  }

  /**
   * Changes WORDS_KEY with `change`, one change at a time, so two moments for one Turn can't
   * both find it, and a Turn ending meanwhile isn't lost. Returns what `change` returns.
   */
  private words<T>(change: (waiting: WordsDue[]) => [WordsDue[], T]): Promise<T> {
    const run = this.wordsQueue.then(async () => {
      const [next, out] = change((await this.ctx.storage.get<WordsDue[]>(WORDS_KEY)) ?? []);
      await this.ctx.storage.put(WORDS_KEY, next.slice(-WORDS_KEPT));
      return out;
    });
    this.wordsQueue = run.catch(() => {});
    return run;
  }

  /** The `transcript` pushes whose TRANSCRIPT_WAIT_MS has passed with no Transcript. */
  private async wordsOverdue(): Promise<void> {
    const now = Date.now();
    const waiting = (await this.ctx.storage.get<WordsDue[]>(WORDS_KEY)) ?? [];
    for (const w of waiting) if (w.due <= now + 100) await this.wordsReady(w.turn);
  }

  /** A Member flips the mode: kept, then told to every Member, the one who flipped it included. */
  private async onPrivate(me: Member, on: unknown): Promise<void> {
    if (typeof on !== "boolean" || on === (await this.isPrivate())) return;
    await this.ctx.storage.put("private", on);
    await this.ctx.storage.put(FLIPPED_KEY, true);
    this.broadcast({ t: "private", on, who: me.id, name: me.name });
  }

  /**
   * A Member's Note (RFC 0011, protocol "Notes"): made one line, then dropped, telling no one,
   * if it is not a string, empty, over NOTE_MOST code points, past NOTES_A_MINUTE on this
   * connection, or the Channel is archived or deleted. Otherwise sent to every Member, the
   * sender included, and kept with an id unless the Channel is Private, when only its id,
   * name and `at` are remembered. It never looks at, or waits on, the Floor. Then its push
   * and `elsewhere` go, as a `transcript` with `note` (#603).
   */
  private async onNote(ws: WebSocket, me: Member, raw: unknown): Promise<void> {
    if (typeof raw !== "string") return;
    const text = raw.replace(/\s+/g, " ").trim();
    if (text === "" || [...text].length > NOTE_MOST) return;
    const now = Date.now();
    const a = attachmentOf(ws)!;
    const recent = (a.notes ?? []).filter((t) => now - t < NOTE_WINDOW_MS);
    if (recent.length >= NOTES_A_MINUTE) return;
    if (await this.ctx.storage.get(CLOSED_KEY)) return;
    // Counted before anything else waits, so two Notes at once can't both take the last place.
    ws.serializeAttachment({ ...attachmentOf(ws)!, notes: [...recent, now] } satisfies Attachment);
    let at = now;
    // `at` is the key, so it must be free, among Transcripts and Notes: nothing kept is written over.
    while ((await this.ctx.storage.get(transcriptKey(at))) !== undefined) at++;
    const id = newTurnId();
    const kept: Note = { who: me.id, name: me.name, text, at, note: true };
    const isPrivate = await this.isPrivate();
    if (isPrivate) {
      this.forgetOldTurns();
      this.remembered = [...this.remembered, { turn: id, name: me.name, ended: at, note: true as const }].slice(-TURNS_REMEMBERED);
    } else {
      await this.keepTranscript({ ...kept, turn: id });
    }
    await this.used(a.radio, at);
    const { note: _, ...said } = kept;
    this.broadcast({ t: "note", ...said });
    // Only now its pushes and `elsewhere` (#603): a `transcript` with `note`, at once, never
    // to the sender's Radio. No words on them when the Channel is Private.
    const told: Said = { name: me.name, at, ...(!isPrivate && { text }), note: true };
    this.ctx.waitUntil(this.push("transcript", id, a.radio ?? null, told));
  }

  /**
   * A Member says it is open, or not (RFC 0012, protocol "Open Mode"): dropped, telling no one,
   * if `on` is not a boolean, the Member is already as it says, it has sent OPENS_A_MINUTE in
   * the last minute on this connection, or the Channel is archived or deleted. Otherwise kept
   * in the connection's attachment and sent to every Member, the sender included: its receipt.
   * The only place `open` is sent, so a Member is open only by its own word.
   */
  private async onOpen(ws: WebSocket, me: Member, on: unknown): Promise<void> {
    if (typeof on !== "boolean") return;
    if (await this.ctx.storage.get(CLOSED_KEY)) return;
    // From here to the send, no await: two `open`s at once are taken one after the other.
    const { open, opens, ...rest } = attachmentOf(ws)!;
    if (on === (open === true)) return;
    const now = Date.now();
    const recent = (opens ?? []).filter((t) => now - t < OPEN_WINDOW_MS);
    if (recent.length >= OPENS_A_MINUTE) return;
    ws.serializeAttachment({ ...rest, ...(on && { open: true as const }), opens: [...recent, now] } satisfies Attachment);
    // Its own open Turn ends first, as if it had sent `end` (RFC 0012, #646).
    if (!on && this.floor?.who === me.id && this.floor.open) await this.endTurn("end");
    this.broadcast({ t: "open", who: me.id, on });
    this.leaveLine(ws); // a waiter whose `open` changes leaves the Line, after its `open` (RFC 0014)
  }

  private onFrame(ws: WebSocket, me: Member, frame: ArrayBuffer): void {
    const header = readHeader(frame);
    // Dropped silently: short, oversized or wrong-version frames, frames claiming
    // another sender, and frames from anyone who doesn't hold the floor.
    if (!header || header.sender !== me.id || this.floor?.who !== me.id) return;
    // RFC 0010: each Frame the Talker sends takes one from the Turn's budget, and one that
    // finds it empty is dropped; then one whose seq runs ahead of the Frames forwarded is.
    const now = Date.now();
    const limits = (this.limits ??= { budget: FRAME_BUDGET, at: now, forwarded: header.seq });
    limits.budget = Math.min(FRAME_BUDGET, limits.budget + ((now - limits.at) * FRAMES_A_SECOND) / 1000);
    limits.at = now;
    if (limits.budget < 1) return;
    limits.budget -= 1;
    if (header.seq > limits.forwarded + SEQ_AHEAD) return;
    limits.forwarded++;
    if (this.floor.within) {
      // A Turn from the Line's first Frame (RFC 0014): from now the 1.5 s rule, and its `turn` push.
      const { within: _, ...floor } = this.floor;
      this.floor = floor;
      this.pushTurn(floor);
      this.ctx.waitUntil(this.ctx.storage.put("floor", floor));
    }
    this.floor.spurt = header.spurt;
    this.broadcast(frame, ws); // the exact bytes, never back to the talker
    this.keep(me, header.spurt, frame);
    this.armSilence();
  }

  private async onLeave(ws: WebSocket): Promise<void> {
    if (this.left.has(ws)) return; // close and error can both fire
    this.left.add(ws);
    const me = memberOf(ws);
    if (!me) return;
    if (this.floor?.who === me.id) await this.endTurn("left");
    else this.leaveLine(ws);
    this.broadcast({ t: "member", id: me.id, name: me.name, present: false }, ws);
    await this.schedule();
  }

  /** Closes and lets go every Member not heard from for staleMs. */
  private async dropSilent(): Promise<void> {
    const now = Date.now();
    for (const ws of this.openSockets()) {
      if (now - this.lastHeard(ws) < this.staleMs - 100) continue;
      await this.onLeave(ws);
      try {
        ws.close(1000, "no ping");
      } catch {
        // already closed
      }
    }
  }

  /** When we last heard from a socket: an automatic ping, a message or a Frame, or its join. */
  private lastHeard(ws: WebSocket): number {
    const seen = attachmentOf(ws)?.seen ?? 0;
    const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
    return Math.max(seen, pinged, this.heard.get(ws) ?? 0);
  }

  /** Sets the alarm for the next deadline: the Turn's limit (60 s, 30 s for an open Turn), a Member going silent, or dropping the kept Turn. */
  private async schedule(): Promise<void> {
    const deadlines = this.openSockets().map((ws) => this.lastHeard(ws) + this.staleMs);
    if (this.floor) deadlines.push(this.floor.grantedAt + limitOf(this.floor));
    if (this.kept?.ended) deadlines.push(this.kept.ended.at + KEEP_AFTER_END_MS);
    for (const w of (await this.ctx.storage.get<WordsDue[]>(WORDS_KEY)) ?? []) deadlines.push(w.due);
    if (deadlines.length === 0) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.min(...deadlines));
  }

  private async endTurn(reason: EndReason): Promise<void> {
    if (!this.floor) return;
    const { who, spurt, turn, radio, name, open, within: missed } = this.floor; // `within` still: a Turn from the Line with no Frame
    this.floor = null;
    this.limits = null;
    const now = Date.now();
    const talker = this.socketOf(who);
    // The re-take hold-off (RFC 0010) follows the Talker's connection, and its Radio's key.
    this.endHold();
    const was = talker ?? this.leftSocket(who);
    if (was || radio) this.holds.push({ ...(was && { ws: was }), ...(radio && { radio }), at: now, ...(open && { open }) });
    // A Member this Turn yielded (RFC 0012) is held from now too, as after its own open Turn.
    if (this.yielded) this.holds.push({ ...this.yielded, at: now });
    this.yielded = null;
    if (talker && spurt !== undefined) {
      const a = attachmentOf(talker)!;
      // A spurt used again replaces its older Turn, which can no longer be told apart.
      const unsaid = [...(a.unsaid ?? []).filter((t) => t.spurt !== spurt), { spurt, at: now, ...(turn && { turn }) }].slice(-UNSAID_KEPT);
      talker.serializeAttachment({ ...a, unsaid } satisfies Attachment);
    }
    this.clearSilence();
    if (this.kept?.who === who && !this.kept.ended) this.kept.ended = { reason, at: now };
    const remembered = this.remembered.find((r) => r.turn === turn);
    if (remembered) remembered.ended = now;
    this.broadcast({ t: "end", who, reason }); // everyone, the talker included
    await this.ctx.storage.delete("floor");
    await this.passFromLine(); // the Line's first, at once (RFC 0013)
    await this.used(radio, now);
    if (turn && !missed) await this.turnEnded(turn, radio ?? null, now, name); // a missed one pushes nothing (RFC 0014)
    await this.schedule();
  }

  /** Keeps a copy of a forwarded Frame of the Turn, up to KEPT_FRAMES. */
  private keep(me: Member, spurt: number, frame: ArrayBuffer): void {
    // Not this Turn's copy (woken from hibernation mid-Turn, it was lost): keep none of
    // it, rather than a Turn that doesn't start at seq 0.
    if (this.kept?.who !== me.id || this.kept.ended) return;
    this.kept.spurt ??= spurt;
    if (this.kept.frames.length < KEPT_FRAMES) this.kept.frames.push(frame);
  }

  /** Sends `replay` and the kept Turn's Frames from seq 0, all at once. */
  private replayTo(ws: WebSocket): void {
    this.dropKeptIfOld();
    const kept = this.kept;
    if (!kept || kept.frames.length === 0) return send(ws, { t: "replay", frames: 0 });
    send(ws, {
      t: "replay",
      who: kept.who,
      name: kept.name,
      spurt: kept.spurt,
      frames: kept.frames.length,
      ...(kept.ended && { ended: kept.ended.reason }),
    });
    for (const frame of kept.frames) send(ws, frame);
  }

  /** Drops the kept Turn once KEEP_AFTER_END_MS have passed since its end. */
  private dropKeptIfOld(): void {
    if (this.kept?.ended && Date.now() - this.kept.ended.at >= KEEP_AFTER_END_MS) this.kept = null;
  }

  /** Ends the Turn with `silence` after SILENCE_MS with no Frame, or, for a Turn from the Line before its first Frame, LINE_WITHIN_MS from the grant (RFC 0014). */
  private armSilence(): void {
    this.clearSilence();
    const wait = this.floor?.within ? withinOf(this.floor) : SILENCE_MS;
    this.silenceTimer = setTimeout(() => void this.endTurn("silence"), wait);
  }

  private clearSilence(): void {
    if (this.silenceTimer !== null) clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
  }

  private openSockets(except?: WebSocket): WebSocket[] {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws !== except && !this.left.has(ws) && ws.readyState === WebSocket.OPEN);
  }

  /** members(), each open one with `open: true` (RFC 0012), as `joined` lists them. */
  private membersWithOpen(): (Member & { open?: true })[] {
    return this.openSockets()
      .map(attachmentOf)
      .filter((a): a is Attachment => a !== null)
      .map((a) => ({ id: a.id, name: a.name, ...(a.open && { open: true as const }) }))
      .sort((a, b) => a.id - b.id);
  }

  private members(): Member[] {
    return this.openSockets()
      .map(memberOf)
      .filter((m): m is Member => m !== null)
      .sort((a, b) => a.id - b.id);
  }

  /** A connection of Member `id` just let go, if the runtime still lists it: a Turn ending `left` ends after. */
  private leftSocket(id: number): WebSocket | undefined {
    return this.ctx.getWebSockets().filter((ws) => this.left.has(ws) && memberOf(ws)?.id === id).at(-1);
  }

  private socketOf(id: number): WebSocket | undefined {
    return this.openSockets().find((ws) => memberOf(ws)?.id === id);
  }

  private broadcast(message: object | ArrayBuffer, except?: WebSocket): void {
    for (const ws of this.openSockets(except)) send(ws, message);
  }
}

/**
 * Whether two kept Transcripts are the same Turn's words, or two kept Notes the same Note,
 * wherever each is kept. A Note has no `spurt`, so it is told by its id, when both have one.
 */
function sameWords(a: KeptTranscript, b: KeptTranscript): boolean {
  if ("note" in a || "note" in b) return "note" in a && "note" in b && a.who === b.who && a.name === b.name && a.text === b.text && a.turn === b.turn;
  return a.who === b.who && a.name === b.name && a.spurt === b.spurt && a.text === b.text;
}

/** Whether a text message is over TEXT_MOST bytes as UTF-8, encoding it only when its length can't tell. */
function tooBig(message: string): boolean {
  if (message.length > TEXT_MOST) return true; // a UTF-16 unit is at least one UTF-8 byte
  if (message.length * 3 <= TEXT_MOST) return false; // and at most three
  return new TextEncoder().encode(message).byteLength > TEXT_MOST;
}

function attachmentOf(ws: WebSocket): Attachment | null {
  return ws.deserializeAttachment() as Attachment | null;
}

function memberOf(ws: WebSocket): Member | null {
  const a = attachmentOf(ws);
  return a ? { id: a.id, name: a.name } : null;
}

function send(ws: WebSocket, message: object | ArrayBuffer): void {
  try {
    ws.send(message instanceof ArrayBuffer ? message : JSON.stringify(message));
  } catch {
    // the socket closed under us; its close handler deals with it
  }
}
