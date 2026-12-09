// The state machine of an open Radio (#652; RFC 0012 and 0014, #726; docs/protocol.md "Open
// Turns", "Open Mode" and "The Line"; docs/client-behaviour.md "Open mode" and "Taking turns"):
// core/open.c in JS (#724's hold 3 s to pause and tap to line up included), the same rules and the same
// values, so talk.html goes open exactly as the R1, the puck and the iPhone do. core/README.md,
// "Open mode", has the table. Events in, actions out: no audio, no DOM, no clock of its own. Every
// event carries the time in whole milliseconds from any start; it is kept as core's uint32_t, so
// the sums wrap the same way. The switch and the wiring into the mic and the Channel are #653.
//
// While the switch is at OPEN the talk button goes here. The microphone goes into talk-vad.js only
// while hearing() is true, and what it hears comes back as SPEECH_STARTED and SPEECH_ENDED.

export const OPEN_RECEIPT_MS = 5000; /* no receipt in this long: stay closed and say so */
export const OPEN_TURN_END_MS = 29000; /* send `end` this long after `granted`: 30 s at most */
export const OPEN_RETAKE_MS = 2000; /* after its own open Turn, no `floor` for this long */
export const OPEN_AFTER_PLAY_MS = 300; /* nothing heard for this long after the speaker goes quiet */
export const OPEN_PLAYED_MAX_MS = 8000; /* no PLAYED this long after a Turn ends or the receipt */
export const OPEN_QUIET_MS = 600000; /* 10 minutes with no Turn, anyone's: pause */
export const OPEN_HOLD_MS = 3000; /* the talk button held this long pauses, or carries on (RFC 0014) */
export const OPEN_HINT_MS = 3000; /* how long a tap's hint stays up */

/* The words (core/open.h's), for the page to show. */
export const OPEN_PAUSED_WORDS = "Paused. Hold for 3 seconds to carry on";
export const OPEN_TAP_HINT_WORDS = "Just talk. Hold for 3 seconds to pause";
export const OPEN_YOUR_TURN_WORDS = "Your turn: go ahead";

export const OPEN_STATE = Object.freeze({
  CLOSED: "closed", /* not open: the switch is at PUSH, the link is down, or no receipt came */
  WAITING: "waiting", /* sent `open` on, showing OPEN, waiting for the receipt */
  LISTENING: "listening", /* open and hearing: speech asks for the Floor */
  ASKING: "asking", /* sent `floor`, capturing into the Pre-roll, waiting for the answer */
  TALKING: "talking", /* an open Turn: sending Frames */
  MUTED: "muted", /* open but hearing nothing: playing, 300 ms after, or 2 s after its own Turn */
  PAUSED: "paused", /* a 3 s hold or 10 quiet minutes paused it: `open` off, shows PAUSED */
  YOUR_TURN: "your-turn", /* granted from the Line, its chirps played: speech starts the open Turn */
});

export const OPEN_EV = Object.freeze({
  SWITCH_ON: "switch-on", /* the person switched to OPEN */
  SWITCH_OFF: "switch-off", /* back to PUSH, or the page left the screen */
  RECEIPT: "receipt", /* the service's `open` with this Radio's own `who` and `on` true */
  LINK_UP: "link-up", /* joined the Channel */
  LINK_DOWN: "link-down", /* off the Channel */
  SPEECH_STARTED: "speech-started", /* talk-vad.js said "started" */
  SPEECH_ENDED: "speech-ended", /* talk-vad.js said "ended" */
  GRANTED: "granted",
  DENIED: "denied",
  OTHER_TALKING: "other-talking", /* another Member's Turn started: `talking` */
  OTHER_END: "other-end", /* `end` for another Member's Turn */
  END_MINE: "end-mine", /* `end` for this Radio's own Turn, any reason, `yield` included */
  PLAYED: "played", /* the speaker went quiet: playout drained, roger tail and chimes done */
  BUTTON_DOWN: "button-down", /* the talk button pressed, while the switch is at OPEN */
  BUTTON_UP: "button-up", /* and let go: before 3 s it is a tap */
  TICK: "tick", /* the clock: at least every 100 ms */
  /* The Line, after every `line` and `joined`: the place, as core/turns.h's pr_turns_ptt_event. */
  NEXT_IN_LINE: "next-in-line",
  IN_LINE: "in-line",
  NOT_IN_LINE: "not-in-line",
  YOUR_TURN: "your-turn", /* `granted` with `within`, for a tap into the Line */
  WINDOW_PASSED: "window-passed", /* the window's seconds ran out here, with it still open */
});

/**
 * The actions, as core/open.h numbers them. Carry them out in ascending bit order (actions()
 * lists them so): OPEN shows before `open` on goes, capture stops before `end`, `end` before
 * `open` off. No squelch chirp and no busy tone: nobody pressed anything for an open Turn.
 */
export const OPEN_ACT = Object.freeze({
  SHOW_OPEN: 1 << 0, /* the red OPEN band */
  SEND_OPEN_ON: 1 << 1, /* {"t":"open","on":true} */
  SEND_FLOOR: 1 << 2,
  START_CAPTURE: 1 << 3, /* the VAD's Pre-roll Frames from the ring, then live, into the Pre-roll */
  STOP_CAPTURE: 1 << 4,
  FLUSH_PREROLL: 1 << 5, /* send the Pre-roll, then every Frame live while capturing */
  DISCARD_PREROLL: 1 << 6, /* quietly */
  SEND_END: 1 << 7,
  SEND_OPEN_OFF: 1 << 8, /* {"t":"open","on":false} */
  SHOW_PAUSED: 1 << 9, /* PAUSED, OPEN_PAUSED_WORDS */
  SHOW_CLOSED: 1 << 10, /* the band gone */
  NO_RECEIPT: 1 << 11, /* say it stayed closed: the service didn't answer */
  CHIME_OPEN: 1 << 12, /* "Channel open to family. Everyone on this channel can hear you" */
  CHIME_CLOSED: 1 << 13, /* "Channel closed" */
  RESET_VAD: 1 << 14, /* Vad.reset(): it starts hearing again, fresh */
  NO_LINK: 1 << 15, /* the button went nowhere: the no-connection buzz */
  FLOOR_LINE: 1 << 16, /* only with SEND_FLOOR: it is {"t":"floor","line":true} */
  IN_LINE_TONE: 1 << 17, /* the in-line tone, one soft tick */
  CHIRP_TWICE: 1 << 18, /* your turn: the squelch chirp twice, with a 120 ms gap */
  MISSED_TURN: 1 << 19, /* "Missed your turn" for 5 s, no sound */
  TAP_HINT: 1 << 20, /* OPEN_TAP_HINT_WORDS for 3 s, no sound */
  PAUSED_HINT: 1 << 21, /* OPEN_PAUSED_WORDS for 3 s, no sound */
  BUSY: 1 << 22, /* the tap's `floor` was `denied`: WAIT */
});

const ACT_NAMES = Object.entries(OPEN_ACT).sort((a, b) => a[1] - b[1]);

/** An event's action bits as names, in the order to carry them out. */
export function actions(bits) {
  return ACT_NAMES.filter(([, bit]) => bits & bit).map(([name]) => name);
}

const S = OPEN_STATE, E = OPEN_EV, A = OPEN_ACT;

/** True once now has reached t, with the clock wrapping as a uint32_t. */
const reached = (now, t) => ((now - t) | 0) >= 0;
/** A time plus ms, wrapped as core's uint32_t. */
const plus = (t, ms) => (t + ms) >>> 0;

export class OpenMachine {
  constructor() {
    this.state = S.CLOSED;
    this.switchOn = false; /* the switch is at OPEN */
    this.link = false; /* on the Channel */
    this.otherTalking = false; /* another Member's Turn is on */
    this.awaitingPlayed = false; /* deaf until PLAYED: an announcement, or another's Turn, still playing */
    this.speechEnded = false; /* ASKING: the speech ended before the answer; capture has stopped */
    this.receiptBy = 0; /* WAITING: when to give up */
    this.playedBy = 0; /* when to stop waiting for PLAYED */
    this.deafUntil = 0; /* hearing nothing before this: 300 ms after playing, 2 s after its Turn */
    this.endBy = 0; /* TALKING: when to send `end` */
    this.lastTurn = 0; /* the last Turn, anyone's, or going open: for the quiet pause */
    this.held = false; /* the talk button is down */
    this.holdDone = false; /* and it has paused or carried on: its release is not a tap */
    this.downAt = 0; /* when it went down */
    this.lineUpOn = false; /* a tap may join the Line: lineUp() */
    this.inLine = false; /* tapped into the Line: no `floor` for speech */
    this.lined = false; /* inLine, and a `line` has had this Radio's id in it */
    this.next = false; /* lined, and first */
    this.yourTurn = false; /* granted from the Line, no speech yet: MUTED for the chirps, or YOUR_TURN */
  }

  /** Whether a tap may join the Line: on while the Channel is Line up. Changes no state. */
  lineUp(on) {
    this.lineUpOn = on;
  }

  /** How long the talk button has been held, up to OPEN_HOLD_MS, for the fill; 0 when not, or once done. */
  holdMs(nowMs) {
    if (!this.held || this.holdDone) return 0;
    const held = ((nowMs >>> 0) - this.downAt) >>> 0;
    return held < OPEN_HOLD_MS ? held : OPEN_HOLD_MS;
  }

  /** True while the microphone goes into talk-vad.js: LISTENING, ASKING, TALKING and YOUR_TURN. */
  hearing() {
    return this.state === S.LISTENING || this.state === S.ASKING || this.state === S.TALKING || this.state === S.YOUR_TURN;
  }

  /** True while the page shows that it is open (the red band): WAITING to TALKING, never PAUSED. */
  showing() {
    return this.state !== S.CLOSED && this.state !== S.PAUSED;
  }

  /** One event at nowMs (whole milliseconds). Returns the OPEN_ACT bits to carry out. */
  event(ev, nowMs) {
    const now = nowMs >>> 0;
    return this.#event(ev, now) | this.#settle(now);
  }

  /** Shows OPEN, then sends `open` on, and waits for the receipt. */
  #goOpen(now) {
    this.state = S.WAITING;
    this.receiptBy = plus(now, OPEN_RECEIPT_MS);
    return A.SHOW_OPEN | A.SEND_OPEN_ON;
  }

  /** Out of the Line, and out of a turn from it not yet started. Nothing is sent. */
  #unline() {
    this.inLine = this.lined = this.next = false;
    this.yourTurn = false;
    if (this.state === S.YOUR_TURN) this.state = S.LISTENING;
  }

  /**
   * What stopping a Turn of its own takes: ASKING or TALKING, or in the Line, or granted from it
   * with no speech yet. With send, TALKING, the Line and the turn from it send `end`.
   */
  #stopTurn(send) {
    let acts = 0;
    if (send && (this.inLine || this.yourTurn)) acts |= A.SEND_END;
    this.#unline();
    if (this.state === S.ASKING) return acts | (this.speechEnded ? 0 : A.STOP_CAPTURE) | A.DISCARD_PREROLL;
    if (this.state === S.TALKING) return acts | A.STOP_CAPTURE | (send ? A.SEND_END : 0);
    return acts;
  }

  /** Its own open Turn is over, for any reason: no `floor` for 2 s. */
  #afterOwnTurn(now) {
    this.state = S.MUTED;
    this.deafUntil = plus(now, OPEN_RETAKE_MS);
    this.lastTurn = now;
  }

  /** The speaker has gone quiet: hear nothing for 300 ms more, keeping a later 2 s. */
  #played(now) {
    this.awaitingPlayed = false;
    const t = plus(now, OPEN_AFTER_PLAY_MS);
    if (reached(now, this.deafUntil) || reached(t, this.deafUntil)) this.deafUntil = t;
  }

  /** Waits for the speaker to go quiet, or for OPEN_PLAYED_MAX_MS. */
  #awaitPlayed(now) {
    this.awaitingPlayed = true;
    this.playedBy = plus(now, OPEN_PLAYED_MAX_MS);
  }

  #pause() {
    const acts = this.#stopTurn(true) | A.SEND_OPEN_OFF | A.SHOW_PAUSED;
    this.state = S.PAUSED;
    return acts;
  }

  /** Your turn passed with no speech: out of the Line, and nothing sent. */
  #missed() {
    this.#unline();
    return A.MISSED_TURN;
  }

  /** The talk button let go before 3 s, on the Channel with the switch at OPEN. */
  #tap(now) {
    const s = this.state;
    if (s === S.CLOSED) return this.#goOpen(now); /* no receipt came: try again */
    if (s === S.PAUSED) return A.PAUSED_HINT;
    if (this.inLine || this.yourTurn) {
      this.#unline(); /* leave the Line, or give up the turn from it */
      return A.SEND_END;
    }
    if (this.lineUpOn && this.otherTalking && (s === S.LISTENING || s === S.MUTED)) {
      this.inLine = true;
      return A.SEND_FLOOR | A.FLOOR_LINE;
    }
    return A.TAP_HINT;
  }

  /** The clock, after every event: the 3 s hold, the receipt, the 30 s, the end of muting, the quiet pause. */
  #settle(now) {
    if (this.held && !this.holdDone && reached(now, plus(this.downAt, OPEN_HOLD_MS))) {
      this.holdDone = true;
      const acts = this.state === S.CLOSED || this.state === S.PAUSED ? this.#goOpen(now) : this.#pause();
      return acts | this.#settle(now);
    }
    switch (this.state) {
      case S.WAITING:
        if (!reached(now, this.receiptBy)) return 0;
        this.state = S.CLOSED;
        return A.SEND_OPEN_OFF | A.SHOW_CLOSED | A.NO_RECEIPT;
      case S.TALKING:
        if (!reached(now, this.endBy)) return 0;
        this.#afterOwnTurn(now);
        return A.STOP_CAPTURE | A.SEND_END;
      case S.MUTED:
        if (this.otherTalking) return 0;
        if (this.awaitingPlayed && reached(now, this.playedBy)) this.#played(now);
        if (!reached(now, plus(this.lastTurn, OPEN_QUIET_MS))) {
          if (this.awaitingPlayed || !reached(now, this.deafUntil)) return 0;
          this.state = this.yourTurn ? S.YOUR_TURN : S.LISTENING;
          return A.RESET_VAD;
        }
        return this.#pause();
      case S.LISTENING:
        return reached(now, plus(this.lastTurn, OPEN_QUIET_MS)) ? this.#pause() : 0;
      default:
        return 0;
    }
  }

  #event(ev, now) {
    const s = this.state;
    let acts;
    switch (ev) {
      case E.SWITCH_ON:
        if (this.switchOn) return 0;
        this.switchOn = true;
        return this.link ? this.#goOpen(now) : 0;

      case E.SWITCH_OFF:
        if (!this.switchOn) return 0;
        this.switchOn = false;
        this.held = false; /* the button is the push-to-talk Radio's again */
        acts = this.#stopTurn(true);
        this.state = S.CLOSED;
        if (s === S.CLOSED) return 0;
        if (s === S.PAUSED) return A.SHOW_CLOSED; /* `open` off went with the pause */
        if (s === S.WAITING) return A.SEND_OPEN_OFF | A.SHOW_CLOSED;
        return acts | A.SEND_OPEN_OFF | A.SHOW_CLOSED | A.CHIME_CLOSED;

      case E.RECEIPT:
        if (s !== S.WAITING) return 0;
        this.state = S.MUTED;
        this.lastTurn = now;
        this.deafUntil = now; /* open from now: nothing older counts */
        this.#awaitPlayed(now); /* the announcement */
        return A.CHIME_OPEN;

      case E.LINK_UP:
        if (this.link) return 0;
        this.link = true;
        this.otherTalking = false;
        return this.switchOn && s === S.CLOSED ? this.#goOpen(now) : 0;

      case E.LINK_DOWN:
        if (!this.link) return 0;
        this.link = false;
        this.otherTalking = false;
        this.held = false; /* a hold cut short does nothing */
        if (s === S.CLOSED || s === S.PAUSED) return 0;
        acts = this.#stopTurn(false);
        this.state = S.CLOSED;
        return acts | A.SHOW_CLOSED;

      case E.SPEECH_STARTED:
        if (s === S.YOUR_TURN) {
          /* The Floor is its own already: the ring, then live. 30 s from `granted`, as any. */
          this.state = S.TALKING;
          this.yourTurn = false;
          this.lastTurn = now;
          return A.START_CAPTURE | A.FLUSH_PREROLL;
        }
        if (s !== S.LISTENING || this.inLine) return 0; /* in the Line, its voice asks nothing */
        this.state = S.ASKING;
        this.speechEnded = false;
        return A.SEND_FLOOR | A.START_CAPTURE;

      case E.SPEECH_ENDED:
        if (s === S.ASKING && !this.speechEnded) {
          this.speechEnded = true; /* keep the Pre-roll; send it and `end` if granted */
          return A.STOP_CAPTURE;
        }
        if (s !== S.TALKING) return 0;
        this.#afterOwnTurn(now);
        return A.STOP_CAPTURE | A.SEND_END;

      case E.GRANTED:
        if (this.inLine) {
          /* From the Line with no `within`: that service waits only 1.5 s. Give it up at once. */
          this.#unline();
          return A.SEND_END | A.MISSED_TURN;
        }
        if (s !== S.ASKING) return 0;
        if (this.speechEnded) {
          this.#afterOwnTurn(now);
          return A.FLUSH_PREROLL | A.SEND_END;
        }
        this.state = S.TALKING;
        this.endBy = plus(now, OPEN_TURN_END_MS);
        this.lastTurn = now;
        return A.FLUSH_PREROLL;

      case E.YOUR_TURN:
        if (!this.inLine) return 0;
        /* Two chirps, then deaf while they play and 300 ms after; then speech starts the Turn. */
        this.#unline();
        this.yourTurn = true;
        this.otherTalking = false;
        this.state = S.MUTED;
        this.endBy = plus(now, OPEN_TURN_END_MS);
        this.lastTurn = now;
        this.deafUntil = now;
        this.#awaitPlayed(now);
        return A.CHIRP_TWICE;

      case E.WINDOW_PASSED:
        return this.yourTurn ? this.#missed() : 0;

      case E.DENIED:
        if (this.inLine) {
          /* The Line is full, the service predates open Members in it, or it became Break in. */
          this.#unline();
          return A.BUSY;
        }
        if (s !== S.ASKING) return 0;
        acts = this.#stopTurn(false);
        this.state = this.otherTalking ? S.MUTED : S.LISTENING;
        return acts;

      case E.NEXT_IN_LINE:
      case E.IN_LINE:
        if (!this.inLine) return 0;
        acts = this.lined ? 0 : A.IN_LINE_TONE;
        this.lined = true;
        this.next = ev === E.NEXT_IN_LINE;
        return acts;

      case E.NOT_IN_LINE:
        /* Before its own `floor` reached the service, a `line` without it means nothing. */
        if (this.inLine && this.lined) this.#unline();
        return 0;

      case E.OTHER_TALKING:
        if (!this.link) return 0;
        this.otherTalking = true;
        this.lastTurn = now;
        if (s === S.LISTENING) this.state = S.MUTED;
        return 0;

      case E.OTHER_END:
        if (!this.otherTalking) return 0;
        this.otherTalking = false;
        this.lastTurn = now;
        this.#awaitPlayed(now); /* the rest of the playout and the roger tail */
        return 0;

      case E.END_MINE:
        if (this.yourTurn) return this.#missed(); /* `silence`: no speech in the window */
        if (s !== S.TALKING) return 0;
        this.#afterOwnTurn(now);
        return A.STOP_CAPTURE;

      case E.PLAYED:
        if (this.awaitingPlayed && !this.otherTalking) this.#played(now);
        return 0;

      case E.BUTTON_DOWN:
        if (!this.switchOn) return 0;
        if (!this.link) return A.NO_LINK;
        this.held = true;
        this.holdDone = false;
        this.downAt = now;
        return 0;

      case E.BUTTON_UP:
        if (!this.held) return 0;
        this.held = false;
        return this.holdDone ? 0 : this.#tap(now);

      case E.TICK:
        return 0;
    }
    throw new Error(`OpenMachine: no event ${ev}`);
  }
}
