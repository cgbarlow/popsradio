// The browser Radio's connection to one Channel, protocol v0.1 (docs/protocol.md).
// No DOM: it runs in the page and, for tests, in Node against `wrangler dev`.
//
//   const radio = new Radio({ base, token, channel, name, source, sink, onChange });
//   radio.start();  radio.press();  radio.release();  radio.stop();
//
// source: where our audio comes from. source.start(push) is called when the talk
//   button goes down, and push(pcm) is called with each 640-byte (20 ms) Frame of
//   audio, from then until source.stop(). Pre-roll is kept here, in the Turn.
// sink: where heard audio goes. sink.frame({ sender, spurt, seq, audio }) for each
//   heard Frame, and sink.end(who) when a Turn ends. Both optional.
// onChange(view): called whenever what the screen shows may have changed.
// onSent({ who, spurt, frames }): our own Turn has ended (the service's end came
//   back). frames is the audio of every Frame it sent, Pre-roll first, in seq order,
//   for its Transcript. Not called for a Turn lost to a drop: we're no longer a Member.
//   Nor while the Channel is Private: no Turn is sent for a Transcript then.
// onTranscript({ who, spurt, name, text, at, you }): the service's transcript of a Turn,
//   anyone's, our own included. at is when the Turn ended, ms since 1970.
// onTranscripts(list): coming on the Channel, its last 20 Transcripts, oldest first,
//   each { who, spurt, name, text, at }. They replace whatever was shown. Notes are among
//   them, each { who, name, text, at, note: true }.
// onNote({ who, name, text, at, note, you, tone }): a Member's Note (RFC 0011), ours
//   included (its receipt). at places it among the Transcripts. tone is true when the
//   notice tone plays: another Member's Note while READY. radio.sendNote(text) sends one (#605).
// onOpen({ who, name, on }): another Member went open (on) or closed (RFC 0012, #651); not
//   told for our own, nor when nothing changed. view().members[i].open says who is open now.
// onPrivate({ on, name }): a Member flipped the Channel's mode: on is true for Private,
//   false for Transcribe, and name is who flipped it. radio.setPrivate(on) flips it.
// Open mode (RFC 0012, #653): radio.setOpen(on) is the PUSH / OPEN switch, the person's own,
//   never anything received. While it is at OPEN a 3 s hold of the talk button pauses and carries
//   on (RFC 0014, #726), the microphone goes into voice detection (talk-vad.js) while the open
//   machine (talk-open-state.js) is hearing, and an open Turn goes out by itself: `floor`, the
//   Pre-roll, Frames, `end`. Nothing goes between Turns. A tap (let go before 3 s) on a Line up
//   Channel while another talks joins the Line (`floor` with `line:true`), and another leaves it;
//   any other tap shows view().hint for 3 s, "Just talk. Hold for 3 seconds to pause", or
//   "Paused. Hold for 3 seconds to carry on". Its turn from the Line chirps twice, and its speech
//   starts the open Turn with no `floor`. view().open says { on, showing, paused, state, holding,
//   hold }, hold being the ms held so far, for the fill. onSay(words)
//   is what to say aloud: "Channel open to family. Everyone on this channel can hear you",
//   "Channel closed", "Paused. Hold for 3 seconds to carry on", "This Channel can't go open yet"; the same
//   words go on the note. radio.played() says the speaker went quiet (a Turn played out, or the
//   words said); radio.openTick() is the clock, which the Radio runs itself every 100 ms while
//   the switch is at OPEN. clock(): whole milliseconds from any start, performance.now() if not given.
// Transcripts paused (#370): view().paused is when the Account's Transcripts resume (ms
//   since 1970), or null. Set by `paused` and by radio.pause(resumes) after a 429; cleared
//   at that time, by `paused` off, and on every joined. While set, onSent isn't called.
//   Turns themselves never change.
//
// Taking turns (RFC 0013, #692): view().turns is the Channel's, "break-in" or "line-up", from
//   `joined` and `turns`; view().turnsNotice is "Taking turns is now Line up" for 5 s after a change.
//   view().line is the Line's sender ids, first first; view().lineNames the others in it, by name,
//   for "Next: Bob, Cat" and "Bob is waiting"; view().place is ours, 1 being next, or 0. On a Line
//   up Channel a press sends `floor` with `line:true`; a tap while another talks waits in the Line
//   (view().inLine: the button reads IN LINE, "Tap to leave"), capturing nothing. Letting go stays
//   in it, sending nothing; another tap leaves it, sending `end` (RFC 0014, #725). `granted` with
//   `within` is its turn: held, it talks at once; otherwise view().yourTurn is the window's seconds
//   left ("Your turn: hold to talk") and a press in it talks. view().missed is "Missed your turn",
//   for 5 s, when the window passes. onTone(kind): "in-line", the one soft tick on landing in the
//   Line; "chirp-twice", your turn; "chirp", granted from it by a service with no `within`.
//
// now(): the time, ms since 1970, by which a pause ends; the page gives a paired Radio the
//   service's clock. Date.now() if not given.
//
// Joined by reference (RFC 0004), as a paired browser is:
// connectUrl(): an async function giving the signed /ref/<ref>/ws URL, called afresh for
//   every join, since each signature has its own ts and nonce. Without it the Radio joins
//   by name, /channel/<channel>/ws.
// onListStale(why): the Radio's Channel list may be out of date, so the page fetches it:
//   "channels" (the service's channels message), "archived" or "deleted" (the service
//   closed the Channel), "removed" (an Admin removed this Radio: the list answers 410), or "refused" (the join closed before joined: a browser can't see
//   why, and 403, 404 and 410 are all answered by the list). Only joined by reference.
// radio.relabel(name): the Channel was renamed; only the label shown changes.
//
// A closed Account (RFC 0008, #449): a close with `closed`, or radio.accountClosed(ms) when the
// page gets a 423, shows CLOSED (view().closed) until a join succeeds. gate: the page's
// AccountClosed (talk-closed.js), shared with its Channel list, so nothing checks sooner than
// Retry-After. Joined by name, the Radio checks by joining, every 60 s, and a press checks at
// most once a minute. Joined by reference, it asks for the list instead (onListStale("closed"),
// or "press"), and joins again when the page calls radio.reopen().

import { channelUrl, backoffMs, readFrame, agreedVersion, SUBPROTOCOL, PING_MS, PONG_TIMEOUT_MS } from "./talk-wire.js?v=743";
import { Turn } from "./talk-turn.js?v=743";
import { keptList } from "./talk-transcript.js?v=743";
import { AccountClosed, CLOSED_WAIT_MS } from "./talk-closed.js?v=743";
import { Vad, VAD_STARTED, VAD_ENDED, VAD_RING_FRAMES } from "./talk-vad.js?v=743";
import { OpenMachine, OPEN_EV, OPEN_ACT, OPEN_STATE, OPEN_HOLD_MS, OPEN_HINT_MS, OPEN_PAUSED_WORDS, OPEN_TAP_HINT_WORDS } from "./talk-open-state.js?v=743";
import { countdown, nextChangeMs, validLimit } from "./talk-countdown.js?v=743";
import { readTurns, readLine, turnsNotice, TURNS_NOTICE_MS, windowSeconds, MISSED_MS } from "./talk-line.js?v=743";

export const STATES = {
  CONNECTING: "CONNECTING",
  NOT_CONNECTED: "NOT CONNECTED",
  READY: "READY",
  ASKING: "…",
  TALKING: "TALKING",
  WAIT: "WAIT",
  LISTENING: "LISTENING",
  CLOSED: "CLOSED",
  PAUSED: "PAUSED", // open mode, paused by a 3 s hold of the talk button or 10 quiet minutes
};

/** Open mode's words (docs/client-behaviour.md "Open mode"), said aloud and shown. */
export const OPEN_WORDS = {
  open: (channel) => `Channel open to ${channel}. Everyone on this channel can hear you`,
  closed: "Channel closed",
  paused: OPEN_PAUSED_WORDS, // "Paused. Hold for 3 seconds to carry on" (RFC 0014)
  noReceipt: "This Channel can't go open yet",
};

/** How often the open machine's clock ticks while the switch is at OPEN. */
export const OPEN_TICK_MS = 100;

/** A drop keeps the screen it had for this long while the Radio rejoins (decided on #112). */
export const DROP_GRACE_MS = 2000;

export class Radio {
  constructor({
    base, token, channel, name, source, sink = null, onChange = () => {},
    onSent = null, onTranscript = null, onTranscripts = null, onNote = null, onOpen = null, onPrivate = null, WebSocketImpl = globalThis.WebSocket,
    connectUrl = null, onListStale = null, now = () => Date.now(), gate = new AccountClosed(),
    onSay = null, clock = () => Math.floor(performance.now()), onTone = null,
  }) {
    Object.assign(this, { base, token, channel, name, source, sink, onChange, onSent, onTranscript, onTranscripts, onNote, onOpen, onPrivate, WebSocketImpl, connectUrl, onListStale, now, gate, onSay, clock, onTone });
    this.shut = gate.isClosed; // the Account is closed: CLOSED until a join succeeds
    this.private = false; // the Channel's mode, as the service last gave it
    this.paused = null; // when the Account's Transcripts resume, while they're paused
    this.ws = null;
    this.running = false;
    this.attempt = 0;
    this.you = 0;
    this.members = new Map();
    this.open = new Set(); // the sender ids of the Members that are open (RFC 0012)
    this.names = new Map(); // the last name seen for each sender id, kept after a Member leaves
    this.talker = null;
    // The Turn's countdown (#691): the last `limit` in granted, talking or joined, and when it
    // came by this.clock(). null with none (an older service), and after end or a drop.
    this.limit = null;
    // Taking turns (RFC 0013, #692): the Channel's, the Line's sender ids, and the 5 s notice of a change.
    this.turns = "break-in";
    this.line = [];
    this.turnsNotice = null;
    // Your turn from the Line (RFC 0014, #725): { ms, at, turn } while its window is open with the
    // button up; missed while "Missed your turn" shows; leavePress while the tap that left the Line is down.
    this.window = null;
    this.missed = false;
    this.leavePress = false;
    this.buttonDown = false;
    this.waiting = false; // denied while the button is still down
    // Each press is its own Turn. A Turn's floor is sent only when nothing is owed:
    // no floor still unanswered (asking), and no own end still to come (holder). The
    // service answers in order, so each granted, denied and end then reaches the
    // Turn it answers, even when the button is pressed again quickly.
    this.turn = new Turn(0); // the latest press
    this.asking = null; // the Turn whose floor is unanswered
    this.holder = null; // the Turn that was granted, until our end comes back
    this.spurt = -1;
    this.framesHeard = 0;
    this.note = "";
    this.status = STATES.CONNECTING;
    this.timers = new Set();
    // Open mode (RFC 0012, #653): the machine, the voice detection, and the last 300 ms heard.
    this.openMachine = new OpenMachine();
    this.vad = new Vad();
    this.ring = []; // the Frames last heard, as the source gave them, at most VAD_RING_FRAMES
    this.openTurn = null; // the open Turn asking or talking, until it stops
    this.capturing = false; // heard Frames go into the open Turn
    this.hearing = false; // the source is running for voice detection
    this.prerollFrames = null; // on "started": the Frames from the ring that open the Turn
    this.openPress = false; // the talk button went down while the switch was at OPEN
    // RFC 0014 (#726): a tap's hint for 3 s, with no sound; busy while a tap's `floor` was denied (WAIT, 3 s).
    this.hint = null;
    this.busy = false;
  }

  start() {
    this.running = true;
    if (!this.shut) return this.#connect();
    // Started while closed (left, and joined again): no check before the gate allows.
    this.#refresh();
    if (this.connectUrl) this.onListStale?.("closed"); // the page's list waits for the gate
    else this.#timer("reconnect", this.gate.waitLeft(), () => this.#connect());
  }

  stop() {
    this.setOpen(false); // off the Channel: `open` off, and "Channel closed" if it was open
    this.running = false;
    this.signing = null;
    this.#stopSource();
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    const ws = this.ws;
    this.ws = null;
    ws?.close(1000, "bye");
  }

  /** The browser says the network went away: don't wait 40 s for a missing pong. */
  networkDown() {
    const ws = this.ws;
    if (!ws) return;
    this.#dropped("network down");
    ws.close(1000);
  }

  /** The browser says the network is back: try now, not at the end of a long backoff. */
  networkUp() {
    if (!this.running || this.ws || this.gate.isClosed) return; // closed: the gate says when to check
    this.attempt = 0;
    this.#clearTimer("reconnect");
    this.#connect();
  }

  /**
   * Talk button down. While the switch is at OPEN (RFC 0014, #726): held for 3 s it pauses, or
   * carries on, at 3 s; let go sooner, it is a tap, which lines up, leaves the Line, or shows a hint.
   */
  press() {
    if (this.buttonDown) return;
    this.buttonDown = true;
    if (this.openMachine.switchOn) {
      this.openPress = true;
      this.#timer("hold", OPEN_HOLD_MS, () => this.openTick()); // at 3 s on the dot, not the next 100 ms tick
      return this.#openEvent(OPEN_EV.BUTTON_DOWN);
    }
    if (!this.you && this.shut) {
      // Closed: the press went nowhere. It checks again, at most once a minute, for someone
      // just told it's open (docs/client-behaviour.md "Account closed").
      if (this.gate.pressChecks()) this.#check("press");
      return this.#refresh();
    }
    if (!this.you) {
      this.note = "Press again once connected";
      return this.#show(STATES.NOT_CONNECTED);
    }
    this.waiting = false;
    this.note = "";
    this.#clearMissed();
    // Your turn (RFC 0014): a press in the window talks on the Turn already granted, its Frames from the press.
    const mine = this.window?.turn;
    if (mine && mine === this.holder && mine.state === "talking") {
      this.#closeWindow();
      this.talker = this.you;
      this.source?.start((pcm) => this.#send(mine.frame(pcm)));
      return this.#refresh();
    }
    // In the Line with the button up: another tap leaves it, quietly, on the press.
    const a = this.asking;
    if (a && a === this.turn && a.inLine && a.state === "asking" && !a.leaving) {
      this.leavePress = true;
      this.#leaveLine(a);
      return this.#refresh();
    }
    const t = (this.turn = new Turn(this.you));
    t.wasPrivate = this.private; // a Turn that was Private at any point is never sent for a Transcript
    t.spurt = this.spurt;
    t.press(); // floor, sent now or once nothing is owed
    this.spurt = t.spurt;
    t.floorDue = true;
    // Line up (RFC 0013): the floor says line:true. Pressed while another talks, it waits in the
    // Line and captures nothing; its Pre-roll starts afresh on granted.
    t.line = this.turns === "line-up";
    if (t.line && this.talker != null && this.talker !== this.you) t.inLine = true;
    else this.source?.start((pcm) => this.#send(t.frame(pcm)));
    this.#pump();
    this.#refresh();
  }

  /** Talk button up. */
  release() {
    if (!this.buttonDown) return;
    this.buttonDown = false;
    if (this.openPress) {
      this.openPress = false;
      this.#clearTimer("hold");
      return this.#openEvent(OPEN_EV.BUTTON_UP); // before 3 s, a tap; after, nothing
    }
    if (this.leavePress) {
      this.leavePress = false; // the tap that left the Line: nothing to let go of
      return this.#refresh();
    }
    this.waiting = false;
    const t = this.turn;
    // Letting go in the Line stays in it (RFC 0014): nothing is sent, and nothing was captured.
    if (t.inLine && t.state === "asking") return this.#refresh();
    // An encoding source (codec 1) may still hold the last 20 ms or so: it stops the
    // microphone now and sends those first, then the Turn lets go (end, or wait for
    // the answer to floor). A plain source stops at once.
    const letGo = () => {
      if (this.you) this.#send(t.release());
    };
    const draining = this.source?.finish?.();
    if (draining) draining.then(letGo);
    else {
      this.#stopSource();
      letGo();
    }
    if (this.talker === this.you && this.you) this.talker = null; // our own end follows from the service
    this.#refresh();
  }

  /**
   * The PUSH / OPEN switch (RFC 0012, #653): the person's own, and nothing else turns it on.
   * A press held meanwhile is let go first. OPEN shows at once; it listens once the receipt comes.
   */
  setOpen(on) {
    if (on === this.openMachine.switchOn) return;
    if (on) {
      if (this.buttonDown) this.release();
      this.#openTimer();
    }
    this.#openEvent(on ? OPEN_EV.SWITCH_ON : OPEN_EV.SWITCH_OFF);
  }

  /** The speaker went quiet: a Turn played out, or the words said. Open mode hears again 300 ms on. */
  played() {
    this.#openEvent(OPEN_EV.PLAYED);
  }

  /** The open machine's clock: the receipt's 5 s, an open Turn's 30 s, muting, the quiet pause. */
  openTick() {
    this.#openEvent(OPEN_EV.TICK);
  }

  #openTimer() {
    this.#timer("open", OPEN_TICK_MS, () => {
      if (!this.openMachine.switchOn) return;
      this.openTick();
      this.#openTimer();
    });
  }

  /** One event into the open machine, its actions carried out in order, then the microphone set. */
  #openEvent(ev, refresh = true) {
    const m = this.openMachine;
    const acts = m.event(ev, this.clock());
    const A = OPEN_ACT;
    const has = (bit) => (acts & bit) !== 0;
    // In OPEN_ACT's order: OPEN shows before `open` on, capture stops before `end`, `end` before `open` off.
    if (has(A.SEND_OPEN_ON)) this.#send([{ t: "open", on: true }]);
    if (has(A.SEND_FLOOR)) {
      const t = (this.openTurn = new Turn(this.you));
      t.open = true;
      t.wasPrivate = this.private;
      t.spurt = this.spurt;
      t.press();
      this.spurt = t.spurt;
      t.floorDue = true;
      // A tap into the Line (RFC 0014): `floor` with `line:true`, capturing nothing while it waits.
      if (has(A.FLOOR_LINE)) t.line = t.inLine = true;
      this.#pump();
    }
    if (has(A.START_CAPTURE)) {
      this.capturing = true;
      for (const x of this.prerollFrames ?? []) this.#send(this.openTurn?.frame(x) ?? []);
    }
    if (has(A.STOP_CAPTURE)) this.capturing = false;
    if (has(A.FLUSH_PREROLL)) {
      const t = this.openTurn;
      if (t) {
        this.note = ""; // the words said on going open have been read by now
        const out = t.granted();
        this.prerollSent = out.filter((x) => x instanceof Uint8Array).length;
        this.#send(out);
      }
    }
    if (has(A.DISCARD_PREROLL)) {
      this.openTurn?.denied();
      if (this.openTurn) this.openTurn.floorDue = false;
      this.openTurn = null;
    }
    if (has(A.SEND_END)) {
      const t = this.openTurn;
      this.openTurn = null;
      if (t?.line && t.state === "asking") {
        // Leaving the Line (a tap, a pause, PUSH), or giving up a turn from it with no speech yet.
        // In the Line, the Line without us answers it; granted, the service's end comes back.
        if (t === this.asking) {
          t.leaving = true;
          t.inLine = false;
        } else t.state = "done";
        this.#send([{ t: "end" }]);
      } else if (t) this.#send(t.release()); // the service's end comes back to the holder
    }
    if (has(A.SEND_OPEN_OFF)) this.#send([{ t: "open", on: false }]);
    if (has(A.SHOW_PAUSED)) this.#say(OPEN_WORDS.paused);
    if (has(A.NO_RECEIPT)) {
      this.#say(OPEN_WORDS.noReceipt);
      m.event(OPEN_EV.SWITCH_OFF, this.clock()); // back to PUSH: it does nothing from CLOSED
    }
    if (has(A.CHIME_OPEN)) this.#say(OPEN_WORDS.open(this.channel));
    if (has(A.CHIME_CLOSED)) this.#say(OPEN_WORDS.closed);
    if (has(A.RESET_VAD)) {
      this.vad.reset();
      this.ring = [];
    }
    if (has(A.NO_LINK)) this.note = "Press again once connected";
    // The Line while open (RFC 0014, #726).
    if (has(A.IN_LINE_TONE)) this.onTone?.("in-line"); // one soft tick, never the busy tone
    if (has(A.CHIRP_TWICE)) this.onTone?.("chirp-twice"); // your turn: "Your turn: go ahead"
    if (has(A.MISSED_TURN)) {
      this.#closeWindow();
      this.#missedTurn();
    }
    if (has(A.TAP_HINT)) this.#hint(OPEN_TAP_HINT_WORDS);
    if (has(A.PAUSED_HINT)) this.#hint(OPEN_PAUSED_WORDS);
    if (has(A.BUSY)) {
      // The tap's `floor` was denied: a full Line, or a service that predates open Members in it. WAIT.
      this.openTurn = null; // the denied handler ends the Turn itself
      this.busy = true;
      this.#timer("busy", OPEN_HINT_MS, () => { this.busy = false; this.#refresh(); });
    }
    if (this.window?.turn.open && !m.yourTurn) this.#closeWindow(); // spoken, given up, paused or missed
    if (!m.switchOn) this.#clearTimer("open");
    this.#setHearing(m.hearing());
    if (refresh && (acts || ev !== OPEN_EV.TICK)) this.#refresh();
  }

  /** A tap's words beneath the state word for 3 s, with no sound (RFC 0014). */
  #hint(words) {
    this.hint = words;
    this.#timer("hint", OPEN_HINT_MS, () => { this.hint = null; this.#refresh(); });
  }

  /** Says the words aloud (the page's speech) and on the note. */
  #say(words) {
    this.note = words;
    this.onSay?.(words);
  }

  /** The source runs for voice detection only while the open machine hears. */
  #setHearing(on) {
    if (on === this.hearing) return;
    this.hearing = on;
    if (on) this.source?.start((x) => this.#heardMic(x));
    else {
      this.capturing = false;
      this.source?.stop();
    }
  }

  /** A Frame from the microphone while open: into voice detection, and into the open Turn while capturing. */
  #heardMic(x) {
    if (!this.hearing) return;
    this.ring.push(x);
    if (this.ring.length > VAD_RING_FRAMES) this.ring.shift();
    const said = this.vad.frame(x instanceof Uint8Array ? x : x.pcm);
    if (said === VAD_STARTED) {
      // This Frame and up to 14 before it, never one an earlier Turn sent, open the Turn.
      this.prerollFrames = this.ring.slice(-this.vad.preroll);
      this.#openEvent(OPEN_EV.SPEECH_STARTED);
      this.prerollFrames = null;
      return;
    }
    if (this.capturing && this.openTurn) this.#send(this.openTurn.frame(x));
    if (said === VAD_ENDED) this.#openEvent(OPEN_EV.SPEECH_ENDED); // the Frame that says so is the Turn's last
  }

  /** The Channel was renamed: a new label, the same Channel. */
  relabel(channel) {
    this.channel = channel;
    this.#refresh();
  }

  /** The Private control (#136). The mode changes when the service's private comes back. */
  setPrivate(on) {
    this.#send([{ t: "private", on }]);
  }

  /**
   * Sends a Note (#605, RFC 0011): `{"t":"note","text":...}`, the words made one line already
   * (talk-outbox.js). Says whether it went: false off the Channel. Its receipt is our own
   * `note` coming back, through onNote with `you`.
   */
  sendNote(text) {
    if (!this.you || this.shut || this.ws?.readyState !== 1) return false;
    this.#send([{ t: "note", text }]);
    return true;
  }

  /** The Account's Transcripts are paused until `resumes` (ms since 1970): from `paused` or a 429. */
  pause(resumes) {
    // By the service's clock (protocol, "Transcripts Paused") when the page gives one: a paired
    // browser's now() carries the offset it learnt from Date. Joined by name it signs nothing, so it
    // has only its own clock: one that's early clears the line early, and the next Turn's 429 sets it again.
    const left = resumes - this.now();
    if (left <= 0) return this.#resume();
    this.paused = resumes;
    this.#timer("resume", left, () => this.#resume());
    this.#refresh();
  }

  #resume() {
    this.#clearTimer("resume");
    if (this.paused == null) return;
    this.paused = null;
    this.#refresh();
  }

  /**
   * The Account is closed (RFC 0008): a close with `closed` (60 s), or a 423 the page got, with
   * its wait. Off the Channel, quietly, with no reason shown; the Channel name stays.
   */
  accountClosed(retryMs = CLOSED_WAIT_MS) {
    const wait = this.gate.closed(retryMs);
    this.shut = true;
    const ws = this.ws;
    if (ws) {
      this.#teardown();
      ws.close(1000);
    }
    this.signing = null;
    this.#clearTimer("grace");
    this.#clearTimer("reconnect");
    this.note = "";
    this.dropNote = "";
    if (this.running) {
      if (this.connectUrl) this.onListStale?.("closed"); // the page's list waits for the gate
      else this.#timer("reconnect", wait, () => this.#connect());
    }
    this.#refresh();
  }

  /** The page's list came while closed: the Account is open, so join now. CLOSED until it does. */
  reopen() {
    if (!this.running || !this.shut || this.ws || this.signing) return;
    this.attempt = 0;
    this.#clearTimer("reconnect");
    this.#connect();
  }

  /** A check while closed: by reference the page's list, by name a join. */
  #check(why) {
    if (this.connectUrl) return this.onListStale?.(why);
    if (this.ws || this.signing) return;
    this.#clearTimer("reconnect");
    this.#connect();
  }

  view() {
    const members = [...this.members].sort((a, b) => a[0] - b[0]).map(([id, name]) => ({ id, name, you: id === this.you, open: this.open.has(id) }));
    return {
      state: this.status,
      talker: this.talker,
      talkerName: this.talker != null ? this.#nameOf(this.talker) : null,
      // The seconds left in the Turn, 10 down to 1, or null: the big figures beside TALKING,
      // or LISTENING's "Pop · 8 s left" (talk-countdown.js).
      countdown: this.limit ? countdown(this.limit.ms, this.limit.at, this.clock()) : null,
      turns: this.turns,
      turnsNotice: this.turnsNotice,
      line: [...this.line],
      lineNames: this.line.filter((id) => id !== this.you && this.members.has(id)).map((id) => this.#nameOf(id)),
      place: this.#place(),
      inLine: this.#inLine() || (!!this.you && this.openMachine.switchOn && this.openMachine.inLine),
      // Your turn's window, its seconds left ("Your turn: hold to talk"), or null; then "Missed your turn".
      yourTurn: this.window ? windowSeconds(this.window.ms, this.window.at, this.clock()) : null,
      missed: this.missed,
      members,
      you: this.you,
      channel: this.channel,
      name: this.name,
      note: this.note,
      hint: this.hint, // a tap's words while open, for 3 s (RFC 0014)
      framesHeard: this.framesHeard,
      private: this.private,
      paused: this.paused,
      closed: this.shut,
      open: {
        on: this.openMachine.switchOn, // the switch is at OPEN
        showing: this.openMachine.showing(), // the red OPEN band
        paused: this.openMachine.state === OPEN_STATE.PAUSED,
        state: this.openMachine.state,
        // The 3 s hold (RFC 0014): held and not yet done, and how far, in ms, for the button's fill.
        holding: this.openMachine.held && !this.openMachine.holdDone,
        hold: this.openMachine.holdMs(this.clock()),
      },
    };
  }

  #connect() {
    if (!this.running) return;
    if (!this.connectUrl) return this.#open(channelUrl(this.base, this.channel, this.token, this.name));
    const attempt = (this.signing = {}); // a stop, or another connect, while signing drops this one
    this.connectUrl().then(
      (url) => { if (this.running && this.signing === attempt) this.#open(url); },
      (e) => { if (this.running && this.signing === attempt) { this.signing = null; this.#dropped(`Couldn't sign the join (${e.message})`); } },
    );
  }

  #open(url) {
    this.signing = null;
    // The subprotocol agrees the version before anything is sent. A browser fails the
    // connection itself if the service answers one we didn't offer, or none.
    const ws = new this.WebSocketImpl(url, [SUBPROTOCOL]);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    this.version = null;
    ws.onopen = () => {
      if (ws !== this.ws) return;
      this.version = agreedVersion(ws.protocol);
      if (this.version == null) return this.#protocolError(`the service answered ${ws.protocol || "no subprotocol"}, not ${SUBPROTOCOL}`);
      this.#schedulePing();
    };
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      if (typeof e.data === "string") this.#handle(e.data);
      else this.#heard(e.data);
    };
    ws.onclose = (e) => {
      if (ws !== this.ws) return;
      const wasJoined = this.you !== 0;
      if (e.reason === "closed") return this.accountClosed(); // RFC 0008: 60 s, since a close carries no Retry-After
      this.#dropped(e.code ? `closed (${e.code})` : "closed");
      if (!this.connectUrl) return;
      if (e.reason === "archived" || e.reason === "deleted" || e.reason === "removed") this.onListStale?.(e.reason);
      else if (!wasJoined) this.onListStale?.("refused");
    };
    // A browser can't see the HTTP status of a refused WebSocket, only that it failed.
    ws.onerror = () => {};
    this.#refresh();
  }

  /** Off the Channel: the connection, the Turn and the Members go. Says whether it was a Member. */
  #teardown() {
    this.ws = null;
    this.#clearTimer("ping");
    this.#clearTimer("pong");
    this.#stopSource();
    this.turn.ended();
    this.turn.floorDue = false;
    this.asking = null;
    this.holder = null;
    const wasMember = this.you !== 0;
    this.you = 0;
    this.members.clear();
    this.open.clear();
    this.talker = null;
    this.limit = null;
    this.line = [];
    this.waiting = false;
    this.#closeWindow();
    this.#clearMissed();
    this.sink?.end?.(null);
    this.openTurn = null;
    this.#openEvent(OPEN_EV.LINK_DOWN, false); // whoever tore down shows it. Off the Channel is not open; it opens again on joining if still at OPEN
    return wasMember;
  }

  #dropped(why) {
    const wasMember = this.#teardown();
    if (this.running && this.shut) {
      // A join that failed while closed: no reason shown. By name the join was the check, so the
      // next, a press's included, is a minute on (longer than the backoff's 30 s); by reference,
      // once the page's list said it's open, it joins with the usual backoff.
      this.note = "";
      const wait = this.connectUrl ? backoffMs(this.attempt++) : this.gate.closed(CLOSED_WAIT_MS);
      this.#timer("reconnect", wait, () => this.#connect());
      return this.#refresh();
    }
    if (!this.running) {
      this.note = why;
      return this.#refresh();
    }
    const delay = backoffMs(this.attempt++);
    const note = `${why}. Trying again in ${Math.round(delay / 1000)} s`;
    // A drop keeps the screen, note included, for 2 s. Only a drop from being a Member
    // starts that: a rejoin that fails doesn't buy the old screen more time.
    if (wasMember) this.#timer("grace", DROP_GRACE_MS, () => { this.note = this.dropNote; this.#refresh(); });
    if (this._t_grace) this.dropNote = note;
    else this.note = note;
    this.#timer("reconnect", delay, () => this.#connect());
    this.#refresh();
  }

  /**
   * The service broke the version agreement: a fault on its side, not something to
   * work round. Close as a protocol error, log it, and reconnect with the usual backoff.
   */
  #protocolError(why) {
    const ws = this.ws;
    console.warn(`talk: protocol error: ${why}`);
    this.#dropped(`Protocol error: ${why}`);
    // 1002 is the spec's code, but a browser may only send 1000 or 3000 to 4999 and
    // throws for 1002; then a plain close, with the reason, is what it can do (raised
    // on #152). A close reason is at most 123 bytes.
    try { ws?.close(1002, why); } catch { try { ws?.close(1000, `protocol error: ${why}`.slice(0, 120)); } catch {} }
  }

  #schedulePing() {
    this.#timer("ping", PING_MS, () => {
      this.#rawSend('{"t":"ping"}'); // exactly this, so the service's automatic reply answers
      this.#timer("pong", PONG_TIMEOUT_MS, () => {
        // No pong: treat the link as down.
        const ws = this.ws;
        this.#dropped("no answer to ping");
        ws?.close();
      });
      this.#schedulePing();
    });
  }

  #handle(text) {
    let m;
    try { m = JSON.parse(text); } catch { return; }
    switch (m.t) {
      case "pong":
        this.#clearTimer("pong");
        break;
      case "joined":
        if (m.v !== this.version) return this.#protocolError(`joined says v ${m.v} on ${SUBPROTOCOL}`);
        this.attempt = 0; // only a good joined resets the backoff, so a faulty service is retried ever more slowly
        this.shut = false; // open again: the line goes, quietly
        this.gate.opened();
        this.#clearTimer("grace");
        this.you = m.you;
        this.turn.sender = m.you;
        this.members = new Map((m.members ?? []).map((x) => [x.id, x.name]));
        this.open = new Set((m.members ?? []).filter((x) => x.open === true).map((x) => x.id));
        for (const [id, n] of this.members) if (n) this.names.set(id, n);
        this.talker = m.talking ?? null;
        this.#limitFrom(typeof m.talking === "number" ? m.limit : null); // a joiner's mid-Turn limit
        this.private = m.private === true;
        this.turns = readTurns(m.turns);
        this.line = this.turns === "line-up" ? readLine(m.line) : []; // joined shows no notice
        this.openMachine.lineUp(this.turns === "line-up"); // an open tap may join the Line (RFC 0014)
        this.turnsNotice = null;
        this.#clearTimer("turns");
        this.#clearTimer("resume");
        this.paused = null; // if the Account is still paused, a paused follows the transcripts
        this.note = "";
        if (this.buttonDown && !this.openPress) this.note = "Let go and press again to talk";
        this.#openEvent(OPEN_EV.LINK_UP); // still at OPEN after a drop: `open` again
        break;
      case "member":
        if (m.present) {
          this.members.set(m.id, m.name);
          if (m.name) this.names.set(m.id, m.name);
        } else this.members.delete(m.id);
        this.open.delete(m.id); // a Member that comes on is never open yet; one that leaves isn't
        break;
      case "open": {
        // RFC 0012: who went open or closed, ours included (our receipt, for #653).
        if (typeof m.who !== "number" || typeof m.on !== "boolean" || !this.members.has(m.who)) return;
        if (this.open.has(m.who) === m.on) return;
        if (m.on) this.open.add(m.who);
        else this.open.delete(m.who);
        if (m.who !== this.you) this.onOpen?.({ who: m.who, name: this.#nameOf(m.who), on: m.on });
        else if (m.on) this.#openEvent(OPEN_EV.RECEIPT); // our receipt: open, and listening soon
        break;
      }
      case "granted": {
        const t = this.asking;
        if (!t) break; // nothing asked: ignore
        this.asking = null;
        this.holder = t; // the floor is ours until our end comes back
        this.#limitFrom(m.limit); // pressed or open, the countdown counts from here
        if (t.open) {
          if (t.leaving) {
            // Granted before the end that left the Line got there: that end ends this Turn.
            t.state = "done";
            break;
          }
          const within = t.line && validLimit(m.within) ? m.within : null;
          if (t === this.openTurn && within != null) {
            // Your turn from the Line (RFC 0014): two chirps, then speech starts the open Turn. Its
            // Pre-roll starts afresh from the ring then; it stays asking until it does.
            t.inLine = false;
            t.preroll = [];
            this.window = { ms: within, at: this.clock(), turn: t };
            this.#windowTimer();
            this.#openEvent(OPEN_EV.YOUR_TURN);
          } else if (t === this.openTurn) this.#openEvent(OPEN_EV.GRANTED); // no squelch chirp: nobody pressed anything
          if (t.state === "talking") this.talker = this.you;
          break;
        }
        if (t.leaving) {
          // Granted before the end that left the Line got there: that end ends this Turn.
          t.state = "done";
          break;
        }
        if (t.inLine) {
          // Granted from the Line: nothing was captured, so the Turn starts afresh.
          t.inLine = false;
          t.preroll = [];
          const held = t === this.turn && this.buttonDown && !this.leavePress;
          const within = validLimit(m.within) ? m.within : null; // RFC 0014: your turn, in this many ms
          t.granted();
          this.talker = this.you;
          if (held) {
            // Held already: it talks at once, and the chirps (one from a service with no `within`) say go.
            this.source?.start((pcm) => this.#send(t.frame(pcm)));
            this.onTone?.(within != null ? "chirp-twice" : "chirp");
          } else if (within != null) {
            // Your turn: two chirps, and "Your turn: hold to talk" until a press or the window passes.
            this.window = { ms: within, at: this.clock(), turn: t };
            this.#windowTimer();
            this.onTone?.("chirp-twice");
          } else {
            // A service with no `within` waits only 1.5 s: give the Turn up at once, so the next is granted.
            this.#send(t.release());
            this.talker = null;
            this.#missedTurn();
          }
          break;
        }
        const out = t.granted();
        this.prerollSent = out.filter((x) => x instanceof Uint8Array).length; // for checks and logs
        this.#send(out);
        if (t === this.turn && t.state === "talking") this.talker = this.you;
        break;
      }
      case "denied": {
        const t = this.asking;
        if (!t) break;
        this.asking = null;
        if (t.open) {
          if (t === this.openTurn) this.#openEvent(OPEN_EV.DENIED); // quietly: no busy tone; a tap's, WAIT
          t.denied();
          t.inLine = false;
          this.#pump();
          break;
        }
        t.denied();
        t.inLine = false;
        if (t === this.turn && this.buttonDown) {
          this.#stopSource();
          this.waiting = true;
          this.note = [{ name: this.#nameOf(m.who) }, " is talking"]; // the name in a <bdi> (#559)
        }
        this.#pump();
        break;
      }
      case "talking":
        this.talker = m.who;
        this.#limitFrom(m.limit);
        this.framesHeard = 0;
        if (m.who !== this.you) {
          if (this.openMachine.switchOn) this.note = ""; // LISTENING shows the Talker, not the words said on going open
          this.#openEvent(OPEN_EV.OTHER_TALKING); // kept at PUSH too, so going open mid-Turn waits for it
        }
        break;
      case "end":
        if (m.who === this.you) {
          const t = this.holder;
          this.holder = null;
          if (t?.open) {
            // Our open Turn ended: our own end back, or the service's (30 s, `yield` to a press).
            if (t === this.openTurn) this.openTurn = null;
            this.#openEvent(OPEN_EV.END_MINE);
            t.ended();
          } else if (t && t === this.window?.turn) {
            // The window passed at the service with no Frame (silence): out of the Line, quietly.
            this.#closeWindow();
            t.ended();
            this.#missedTurn();
          } else if (t && t === this.turn && t.state === "talking") {
            // The service ended the Turn we're holding (silence, limit).
            t.ended();
            this.#stopSource();
            if (this.buttonDown) this.note = endNote(null, m.reason, { yours: true });
          } else {
            t?.ended(); // the end of a Turn we'd already let go of
          }
          if (t?.sent.length && !this.private && !t.wasPrivate && this.paused == null) this.onSent?.({ who: this.you, spurt: t.spurt, frames: t.sent });
          this.#pump();
        } else {
          // No Frame of it came: a Turn from the Line whose person never started (a pressed Turn sends at once).
          this.note = endNote(this.members.get(m.who), m.reason, { noFrame: this.framesHeard === 0 });
          this.sink?.end?.(m.who);
          this.#openEvent(OPEN_EV.OTHER_END); // deaf until it has played out, and 300 ms more
        }
        if (this.talker === m.who) this.talker = null;
        this.limit = null; // end clears the countdown
        break;
      case "transcript": {
        if (typeof m.who !== "number" || typeof m.text !== "string") return;
        this.onTranscript?.({ who: m.who, spurt: m.spurt, name: m.name || this.#nameOf(m.who), text: m.text.trim(), at: m.at, you: m.who === this.you });
        return;
      }
      case "note": {
        // A Member's Note (RFC 0011): shown as plain text, among the Transcripts by `at`.
        if (typeof m.who !== "number" || typeof m.text !== "string" || !Number.isFinite(m.at)) return;
        const you = m.who === this.you;
        // The notice tone: another Member's Note, while READY. Hearing, talking or asking, it only shows.
        const tone = !you && this.status === STATES.READY;
        this.onNote?.({ who: m.who, name: m.name || this.#nameOf(m.who), text: m.text.trim(), at: m.at, note: true, you, tone });
        return;
      }
      case "private":
        if (typeof m.on !== "boolean") return;
        this.private = m.on;
        if (m.on) for (const t of [this.turn, this.holder]) if (t) t.wasPrivate = true;
        this.onPrivate?.({ on: m.on, name: m.name || "Someone" });
        break;
      case "transcripts":
        this.onTranscripts?.(keptList(m.list));
        return;
      case "turns": {
        // An Owner or Admin changed Taking turns (RFC 0013): the notice for 5 s, no sound. Break in empties the Line.
        const mode = readTurns(m.mode);
        if (mode === this.turns) return;
        this.turns = mode;
        this.openMachine.lineUp(mode === "line-up");
        if (mode !== "line-up") this.line = [];
        this.turnsNotice = turnsNotice(mode);
        this.#timer("turns", TURNS_NOTICE_MS, () => { this.turnsNotice = null; this.#refresh(); });
        break;
      }
      case "line":
        if (!Array.isArray(m.order)) return;
        this.line = readLine(m.order);
        this.#lineChanged();
        break;
      case "channels": // RFC 0004: this Radio's Channel list changed; it carries nothing more
        if (this.connectUrl) this.onListStale?.("channels");
        return;
      case "paused":
        if (m.on === true && Number.isFinite(m.resumes)) return this.pause(m.resumes);
        if (m.on === false) this.#resume();
        return;
      default:
        return; // unknown types are ignored, so later versions can add them
    }
    this.#refresh();
  }

  /** Sends the latest press's floor, or the open Turn's, once nothing is owed. */
  #pump() {
    const t = this.openTurn?.floorDue ? this.openTurn : this.turn;
    if (!t.floorDue || this.asking || this.holder || !this.you) return;
    t.floorDue = false;
    this.asking = t;
    // line:true for a press or a tap on a Line up Channel, never for an open Radio's voice (RFC 0014).
    this.#send([t.line ? { t: "floor", line: true } : { t: "floor" }]);
  }

  /** Waiting in the Line, or asking to (a tap while another talks): the button reads IN LINE. */
  #inLine() {
    return !!this.you && !!this.turn.inLine && this.turn.state === "asking";
  }

  /** Our place in the Line, 1 being next; 0 when not in it. */
  #place() {
    return this.you ? this.line.indexOf(this.you) + 1 : 0;
  }

  /** The Line changed: our unanswered floor is in it, has left it, or was dropped from it (core/ptt.c's IN_LINE). */
  #lineChanged() {
    const t = this.asking;
    if (t?.open) return this.#openLineChanged(t);
    if (!t || !t.line) return;
    if (this.#place()) {
      if (t.leaving) return;
      if (t.state === "released") {
        // Let go before its place came: it stays in the Line, as a tap (RFC 0014). A newer press leaves it.
        if (t !== this.turn) return this.#leaveLine(t);
        t.state = "asking";
      }
      if (t.state !== "asking") return;
      if (!t.inLine) {
        // Pressed while READY, and the Line got it: capture stops and the Pre-roll goes.
        t.inLine = true;
        this.#stopSource();
        t.preroll = [];
      }
      if (!t.queued) this.onTone?.("in-line"); // one soft tick, the first time only: never the busy tone
      t.queued = true;
    } else if (t.leaving) {
      // Out of the Line, as our end asked: nothing is owed.
      this.asking = null;
      t.ended();
      this.#pump();
    } else if (t.queued) {
      // Out of the Line with no granted or denied: WAIT, quietly.
      this.asking = null;
      t.denied();
      t.inLine = false;
      if (t === this.turn && this.buttonDown) this.waiting = true;
      this.#pump();
    } // else that line was sent before our floor got there
  }

  /** The Line changed while an open tap waits in it (RFC 0014): its place, into the open machine. */
  #openLineChanged(t) {
    if (!t.line) return;
    const place = this.#place();
    if (t.leaving) {
      if (place) return;
      // Out of the Line, as our end asked: nothing is owed.
      this.asking = null;
      t.ended();
      return this.#pump();
    }
    this.#openEvent(place === 1 ? OPEN_EV.NEXT_IN_LINE : place ? OPEN_EV.IN_LINE : OPEN_EV.NOT_IN_LINE, false);
    if (place) t.queued = true;
    else if (t.queued) {
      // Out of the Line with no granted or denied: quietly, nothing owed.
      this.asking = null;
      if (this.openTurn === t) this.openTurn = null;
      t.denied();
      t.inLine = false;
      this.#pump();
    } // else that line was sent before our floor got there
  }

  /** While your turn's window is open, draw the screen each second; once it passes, by our own clock, it's missed. */
  #windowTimer() {
    const w = this.window;
    if (!w) return this.#clearTimer("window");
    const left = w.at + w.ms - this.clock();
    if (left <= 0 && w.turn.open) {
      // Open (RFC 0014): the machine says it's missed. Nothing is sent: the service's `end` follows.
      this.#closeWindow();
      this.#openEvent(OPEN_EV.WINDOW_PASSED);
      return;
    }
    if (left <= 0) {
      // Nothing is sent: the service's deadline is the rule, and its `end` follows.
      this.#closeWindow();
      this.talker = null;
      this.#missedTurn();
      return this.#refresh();
    }
    this.#timer("window", left - (Math.ceil(left / 1000) - 1) * 1000, () => {
      this.#windowTimer();
      if (this.window) this.#refresh();
    });
  }

  #closeWindow() {
    this.window = null;
    this.#clearTimer("window");
  }

  /** "Missed your turn" for 5 s, with no sound. */
  #missedTurn() {
    this.missed = true;
    this.#timer("missed", MISSED_MS, () => { this.missed = false; this.#refresh(); });
  }

  #clearMissed() {
    this.missed = false;
    this.#clearTimer("missed");
  }

  /** Leaving the Line: `end`, quietly. The Line without us, or a granted, answers it. */
  #leaveLine(t) {
    t.leaving = true;
    t.inLine = false;
    t.preroll = [];
    this.#send([{ t: "end" }]);
  }

  #heard(buf) {
    const f = readFrame(buf);
    if (!f) return;
    this.framesHeard++;
    this.sink?.frame?.(f);
    if (this.framesHeard % 10 === 1) this.#refresh();
  }

  #refresh() {
    if (this.you && this.openMachine.switchOn) {
      // Open (RFC 0012): its own open Turn shows TALKING in red; another's, LISTENING; paused, PAUSED.
      // Your turn from the Line (RFC 0014): TALKING, with "Your turn: go ahead" and the seconds left.
      // A tap's `floor` denied: WAIT, for 3 s.
      const s = this.openMachine.state;
      if (s === OPEN_STATE.TALKING || this.openMachine.yourTurn) return this.#show(STATES.TALKING);
      if (this.busy) return this.#show(STATES.WAIT);
      if (this.talker != null && this.talker !== this.you) return this.#show(STATES.LISTENING);
      if (s === OPEN_STATE.PAUSED) return this.#show(STATES.PAUSED);
      return this.#show(STATES.READY);
    }
    if (!this.you) {
      if (this.shut) return this.#show(STATES.CLOSED); // whatever the button does
      if (this._t_grace) return; // a short drop: the screen stays as it was
      // NOT CONNECTED is for a press with no connection, for as long as the button is down.
      const pressed = this.buttonDown && this.status === STATES.NOT_CONNECTED;
      return this.#show(pressed ? STATES.NOT_CONNECTED : STATES.CONNECTING);
    }
    if (this.waiting && this.buttonDown) return this.#show(STATES.WAIT);
    // Your turn (RFC 0014): TALKING, red, with "Your turn: hold to talk" and the seconds left.
    if (this.window) return this.#show(STATES.TALKING);
    // In the Line, held or not (RFC 0013, 0014): LISTENING stays, with the Talker's name and our place.
    if (this.#inLine()) return this.#show(STATES.LISTENING);
    if (this.buttonDown && this.turn.state === "asking") return this.#show(STATES.ASKING);
    if (this.buttonDown && this.turn.state === "talking") return this.#show(STATES.TALKING);
    if (this.talker != null && this.talker !== this.you) return this.#show(STATES.LISTENING);
    this.#show(STATES.READY);
  }

  /** The last name seen for a sender id, even after they left; "Someone" if none ever was. */
  #nameOf(id) {
    return this.members.get(id) || this.names.get(id) || "Someone";
  }

  #show(state) {
    this.status = state;
    this.#countdownTimer();
    this.onChange(this.view());
  }

  /** The countdown's `limit` from a message, counted from now; anything else is none. */
  #limitFrom(ms) {
    this.limit = validLimit(ms) ? { ms, at: this.clock() } : null;
  }

  /** While the countdown has a second still to show, draw the screen again when it changes. */
  #countdownTimer() {
    const wait = this.limit ? nextChangeMs(this.limit.ms, this.limit.at, this.clock()) : null;
    if (wait == null) return this.#clearTimer("countdown");
    this.#timer("countdown", Math.max(wait, 1), () => {
      this.#countdownTimer();
      this.onChange(this.view());
    });
  }

  #stopSource() {
    this.source?.stop();
  }

  #send(out) {
    for (const m of out) this.#rawSend(m instanceof Uint8Array ? m : JSON.stringify(m));
  }

  #rawSend(data) {
    if (this.ws?.readyState === 1) this.ws.send(data);
  }

  #timer(key, ms, fn) {
    this.#clearTimer(key);
    const t = setTimeout(() => { this.timers.delete(t); this[`_t_${key}`] = null; fn(); }, ms);
    this[`_t_${key}`] = t;
    this.timers.add(t);
  }

  #clearTimer(key) {
    const t = this[`_t_${key}`];
    if (t) { clearTimeout(t); this.timers.delete(t); this[`_t_${key}`] = null; }
  }
}

// Why the service ended a Turn (the end message's reason), in words for the note.
const WHY = { silence: "1.5 s of quiet", limit: "60 s is the most" };

/**
 * The note when a Turn ends: "R1 B finished" for a let-go, "R1 B's Turn ended: 1.5 s of
 * quiet" when the service ended it, "R1 B dropped off" when the Talker's connection
 * closed, "Pop's open Turn gave way" when a press pre-empted an open Turn (RFC 0012). With { yours: true }, our own Turn the service ended while we still held it.
 * With { noFrame: true }, none of its Frames came: a `silence` end is "Pop missed their turn" (#725).
 * Words and names (talk-names.js), so the page draws the Talker's name in a <bdi> (#559).
 */
export function endNote(name, reason, { yours = false, noFrame = false } = {}) {
  const why = WHY[reason];
  if (yours) return `Your Turn ended${why ? `: ${why}` : ""}. Let go and press again`;
  // Another's turn from the Line, ended by `silence` with no Frame: it waited 5 s, not 1.5 s (#725).
  if (reason === "silence" && noFrame) return name == null ? "A turn was missed" : [{ name }, " missed their turn"];
  if (name == null && reason === "end") return "Turn finished";
  const who = name == null ? ["Turn"] : [{ name }];
  if (reason === "end") return [...who, " finished"];
  if (reason === "left") return [...who, " dropped off"];
  if (reason === "yield") return name == null ? "The open Turn gave way" : [...who, "'s open Turn gave way"];
  return [...who, `'s Turn ended${why ? `: ${why}` : ""}`];
}

/**
 * Silent Frames every 20 ms on a timer, catching up if the timer runs late, so the
 * Turn stays alive (the service ends a Turn after 1.5 s without Frames). The
 * skeleton's source until the microphone arrives.
 */
export function silentSource({ now = () => performance.now(), pcmBytes = 640 } = {}) {
  let timer = null;
  let next = 0;
  return {
    start(push) {
      this.stop();
      next = now();
      const tick = () => {
        while (now() >= next) {
          push(new Uint8Array(pcmBytes));
          next += 20;
        }
        timer = setTimeout(tick, Math.max(0, next - now()));
      };
      tick();
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
