// The open state machine for talk.html (talk-open-state.js, #652): core/test_open.c case by case.
// Run: node --test talk/talk-open-state.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  OpenMachine, OPEN_STATE as S, OPEN_EV as E, OPEN_ACT as A, actions,
  OPEN_RECEIPT_MS, OPEN_TURN_END_MS, OPEN_RETAKE_MS, OPEN_AFTER_PLAY_MS, OPEN_PLAYED_MAX_MS, OPEN_QUIET_MS,
  OPEN_HOLD_MS, OPEN_HINT_MS, OPEN_PAUSED_WORDS, OPEN_TAP_HINT_WORDS, OPEN_YOUR_TURN_WORDS,
} from "./talk-open-state.js";

const UINT32_MAX = 0xffffffff;
let now = 0;

const ev = (o, e) => o.event(e, now);
const tick = (o, ms) => { now = (now + ms) >>> 0; return o.event(E.TICK, now); };

/** Switched on, on the Channel, receipt in, announcement played: LISTENING. */
function listening() {
  const o = new OpenMachine();
  ev(o, E.LINK_UP);
  assert.equal(ev(o, E.SWITCH_ON), A.SHOW_OPEN | A.SEND_OPEN_ON);
  assert.equal(ev(o, E.RECEIPT), A.CHIME_OPEN);
  ev(o, E.PLAYED);
  assert.equal(tick(o, OPEN_AFTER_PLAY_MS), A.RESET_VAD);
  assert.equal(o.state, S.LISTENING);
  return o;
}

/** A tap: down, and let go at once. Returns what the release does. */
function tap(o) {
  assert.equal(ev(o, E.BUTTON_DOWN), 0);
  return ev(o, E.BUTTON_UP);
}

/** Held for 3 s, the hold filling as it goes. Returns what 3 s does; the release does nothing. */
function hold(o) {
  assert.equal(ev(o, E.BUTTON_DOWN), 0);
  assert.equal(o.holdMs(now), 0);
  tick(o, 1000);
  assert.equal(o.holdMs(now), 1000);
  tick(o, OPEN_HOLD_MS - 1001);
  assert.equal(o.holdMs(now), OPEN_HOLD_MS - 1);
  const acts = tick(o, 1);
  assert.equal(o.holdMs(now), 0); /* done: nothing more to fill */
  assert.equal(ev(o, E.BUTTON_UP), 0);
  return acts;
}

/** LISTENING, then speech and the grant: TALKING. */
function talking() {
  const o = listening();
  assert.equal(ev(o, E.SPEECH_STARTED), A.SEND_FLOOR | A.START_CAPTURE);
  assert.equal(ev(o, E.GRANTED), A.FLUSH_PREROLL);
  assert.equal(o.state, S.TALKING);
  return o;
}

test("the values are core/open.h's", () => {
  assert.deepEqual(
    [OPEN_RECEIPT_MS, OPEN_TURN_END_MS, OPEN_RETAKE_MS, OPEN_AFTER_PLAY_MS, OPEN_PLAYED_MAX_MS, OPEN_QUIET_MS],
    [5000, 29000, 2000, 300, 8000, 600000],
  );
  assert.deepEqual([OPEN_HOLD_MS, OPEN_HINT_MS], [3000, 3000]);
  assert.deepEqual([OPEN_PAUSED_WORDS, OPEN_TAP_HINT_WORDS, OPEN_YOUR_TURN_WORDS],
    ["Paused. Hold for 3 seconds to carry on", "Just talk. Hold for 3 seconds to pause", "Your turn: go ahead"]);
  /* The bits are open.h's, so their order is the order to carry them out. */
  assert.deepEqual(actions(0x7fffff), [
    "SHOW_OPEN", "SEND_OPEN_ON", "SEND_FLOOR", "START_CAPTURE", "STOP_CAPTURE", "FLUSH_PREROLL",
    "DISCARD_PREROLL", "SEND_END", "SEND_OPEN_OFF", "SHOW_PAUSED", "SHOW_CLOSED", "NO_RECEIPT",
    "CHIME_OPEN", "CHIME_CLOSED", "RESET_VAD", "NO_LINK", "FLOOR_LINE", "IN_LINE_TONE",
    "CHIRP_TWICE", "MISSED_TURN", "TAP_HINT", "PAUSED_HINT", "BUSY",
  ]);
  assert.deepEqual(actions(A.SEND_OPEN_OFF | A.STOP_CAPTURE | A.SEND_END), ["STOP_CAPTURE", "SEND_END", "SEND_OPEN_OFF"]);
  assert.deepEqual(actions(0), []);
});

test("nothing opens it but the switch", () => {
  const o = new OpenMachine();
  assert.ok(o.state === S.CLOSED && !o.hearing() && !o.showing());
  /* Nothing received, and no time passing, sends `open` on while the switch is at PUSH. */
  for (const e of [E.LINK_UP, E.RECEIPT, E.SPEECH_STARTED, E.GRANTED, E.DENIED, E.OTHER_TALKING,
    E.OTHER_END, E.END_MINE, E.PLAYED, E.BUTTON_DOWN, E.BUTTON_UP, E.IN_LINE, E.NEXT_IN_LINE, E.YOUR_TURN,
    E.WINDOW_PASSED, E.NOT_IN_LINE, E.SPEECH_ENDED, E.LINK_DOWN, E.LINK_UP, E.SWITCH_OFF])
    assert.equal(ev(o, e), 0, e);
  assert.equal(tick(o, OPEN_QUIET_MS), 0);
  assert.equal(o.state, S.CLOSED);
  /* Switched on off the Channel: nothing yet; joining sends it. */
  ev(o, E.LINK_DOWN);
  assert.equal(ev(o, E.SWITCH_ON), 0);
  assert.equal(o.state, S.CLOSED);
  assert.equal(ev(o, E.LINK_UP), A.SHOW_OPEN | A.SEND_OPEN_ON);
  assert.equal(o.state, S.WAITING);
});

test("listening only after the receipt", () => {
  const o = new OpenMachine();
  ev(o, E.LINK_UP);
  /* Red band first, then `open` on, in that order of bits. */
  assert.ok(A.SHOW_OPEN < A.SEND_OPEN_ON);
  assert.equal(ev(o, E.SWITCH_ON), A.SHOW_OPEN | A.SEND_OPEN_ON);
  assert.ok(o.state === S.WAITING && o.showing() && !o.hearing());
  assert.equal(ev(o, E.SPEECH_STARTED), 0);
  assert.equal(ev(o, E.SWITCH_ON), 0); /* already on */
  /* The receipt: announce it, and hear nothing until the announcement has played and 300 ms. */
  assert.equal(ev(o, E.RECEIPT), A.CHIME_OPEN);
  assert.ok(o.state === S.MUTED && !o.hearing());
  assert.equal(ev(o, E.RECEIPT), 0); /* a repeat changes nothing */
  assert.equal(tick(o, 1000), 0);
  assert.equal(o.state, S.MUTED);
  assert.equal(ev(o, E.PLAYED), 0);
  assert.equal(tick(o, OPEN_AFTER_PLAY_MS - 1), 0);
  assert.equal(o.state, S.MUTED);
  assert.equal(tick(o, 1), A.RESET_VAD);
  assert.ok(o.state === S.LISTENING && o.hearing() && o.showing());
});

test("the receipt timeout", () => {
  const o = new OpenMachine();
  ev(o, E.LINK_UP);
  ev(o, E.SWITCH_ON);
  assert.equal(tick(o, OPEN_RECEIPT_MS - 1), 0);
  assert.equal(o.state, S.WAITING);
  assert.equal(tick(o, 1), A.SEND_OPEN_OFF | A.SHOW_CLOSED | A.NO_RECEIPT);
  assert.ok(o.state === S.CLOSED && !o.showing());
  /* A receipt that comes late doesn't open it. */
  assert.equal(ev(o, E.RECEIPT), 0);
  assert.equal(o.state, S.CLOSED);
  /* The person can try again with the button, the switch still at OPEN: a tap, or a 3 s hold. */
  assert.equal(tap(o), A.SHOW_OPEN | A.SEND_OPEN_ON);
  assert.equal(o.state, S.WAITING);
  tick(o, OPEN_RECEIPT_MS);
  assert.equal(o.state, S.CLOSED);
  assert.equal(hold(o), A.SHOW_OPEN | A.SEND_OPEN_ON);
});

test("an open Turn", () => {
  const o = listening();
  /* Speech asks for the Floor; the VAD's Pre-roll goes into the Pre-roll. No chirp on the grant. */
  assert.equal(ev(o, E.SPEECH_STARTED), A.SEND_FLOOR | A.START_CAPTURE);
  assert.ok(o.state === S.ASKING && o.hearing());
  assert.equal(ev(o, E.SPEECH_STARTED), 0);
  assert.equal(ev(o, E.GRANTED), A.FLUSH_PREROLL);
  assert.ok(o.state === S.TALKING && o.hearing());
  assert.equal(ev(o, E.GRANTED), 0);
  /* The speech ends: `end`, then 2 s before it can ask again. */
  assert.equal(tick(o, 5000), 0);
  assert.equal(ev(o, E.SPEECH_ENDED), A.STOP_CAPTURE | A.SEND_END);
  assert.ok(o.state === S.MUTED && !o.hearing());
  assert.equal(ev(o, E.SPEECH_STARTED), 0);
  assert.equal(ev(o, E.END_MINE), 0); /* the service's `end` back for it */
  assert.equal(tick(o, OPEN_RETAKE_MS - 1), 0);
  assert.equal(o.state, S.MUTED);
  assert.equal(tick(o, 1), A.RESET_VAD);
  assert.equal(o.state, S.LISTENING);
  assert.equal(ev(o, E.SPEECH_STARTED), A.SEND_FLOOR | A.START_CAPTURE);
});

test("`end` before 30 seconds", () => {
  const o = talking();
  assert.equal(tick(o, OPEN_TURN_END_MS - 1), 0);
  assert.equal(o.state, S.TALKING);
  assert.ok(OPEN_TURN_END_MS < 30000);
  assert.equal(tick(o, 1), A.STOP_CAPTURE | A.SEND_END);
  assert.equal(o.state, S.MUTED);
  /* The speech carrying on is not heard for 2 s, then is heard afresh. */
  assert.equal(ev(o, E.SPEECH_ENDED), 0);
  assert.equal(tick(o, OPEN_RETAKE_MS), A.RESET_VAD);
  assert.equal(o.state, S.LISTENING);
});

test("the service ends it, and `yield`", () => {
  /* The service's `limit` or `silence`: stop, quietly, and wait 2 s. */
  let o = talking();
  assert.equal(ev(o, E.END_MINE), A.STOP_CAPTURE);
  assert.equal(o.state, S.MUTED);
  assert.equal(tick(o, OPEN_TURN_END_MS), A.RESET_VAD); /* no `end` of its own later */
  assert.equal(o.state, S.LISTENING);

  /* `yield`: a pressed button beat it. Nothing plays; the presser's Turn mutes it. */
  o = talking();
  assert.equal(ev(o, E.END_MINE), A.STOP_CAPTURE);
  assert.equal(ev(o, E.OTHER_TALKING), 0);
  assert.equal(o.state, S.MUTED);
  assert.equal(tick(o, OPEN_RETAKE_MS * 5), 0); /* still playing it */
  assert.equal(o.state, S.MUTED);
  assert.equal(ev(o, E.OTHER_END), 0);
  assert.equal(ev(o, E.PLAYED), 0);
  assert.equal(tick(o, OPEN_AFTER_PLAY_MS), A.RESET_VAD);
  assert.equal(o.state, S.LISTENING);
});

test("denied, quietly", () => {
  const o = listening();
  ev(o, E.SPEECH_STARTED);
  /* No busy tone: discard the Pre-roll and listen again. */
  assert.equal(ev(o, E.DENIED), A.STOP_CAPTURE | A.DISCARD_PREROLL);
  assert.equal(o.state, S.LISTENING);
  assert.equal(ev(o, E.DENIED), 0);
  /* Denied because another's Turn started first: muted for it. */
  ev(o, E.SPEECH_STARTED);
  assert.equal(ev(o, E.OTHER_TALKING), 0);
  assert.equal(o.state, S.ASKING);
  assert.equal(ev(o, E.DENIED), A.STOP_CAPTURE | A.DISCARD_PREROLL);
  assert.equal(o.state, S.MUTED);
});

test("speech ends before the grant", () => {
  const o = listening();
  ev(o, E.SPEECH_STARTED);
  /* Keep the Pre-roll; send it and `end` if granted. */
  assert.equal(ev(o, E.SPEECH_ENDED), A.STOP_CAPTURE);
  assert.equal(o.state, S.ASKING);
  assert.equal(ev(o, E.GRANTED), A.FLUSH_PREROLL | A.SEND_END);
  assert.equal(o.state, S.MUTED);
  assert.equal(tick(o, OPEN_RETAKE_MS), A.RESET_VAD);
  /* Or denied: capture has already stopped. */
  ev(o, E.SPEECH_STARTED);
  ev(o, E.SPEECH_ENDED);
  assert.equal(ev(o, E.DENIED), A.DISCARD_PREROLL);
  assert.equal(o.state, S.LISTENING);
});

test("nothing heard while playing", () => {
  const o = listening();
  assert.equal(ev(o, E.OTHER_TALKING), 0);
  assert.ok(o.state === S.MUTED && !o.hearing() && o.showing());
  assert.equal(ev(o, E.SPEECH_STARTED), 0);
  /* A gap in the playout mid-Turn is not the end of it. */
  assert.equal(ev(o, E.PLAYED), 0);
  assert.equal(tick(o, 1000), 0);
  assert.equal(o.state, S.MUTED);
  /* The Turn ends; the roger tail plays; 300 ms after the speaker goes quiet it hears again. */
  assert.equal(ev(o, E.OTHER_END), 0);
  assert.equal(tick(o, 400), 0);
  assert.equal(o.state, S.MUTED);
  assert.equal(ev(o, E.PLAYED), 0);
  assert.equal(tick(o, OPEN_AFTER_PLAY_MS - 1), 0);
  assert.equal(o.state, S.MUTED);
  assert.equal(tick(o, 1), A.RESET_VAD);
  assert.equal(o.state, S.LISTENING);
  /* A Radio that never says PLAYED still hears again, OPEN_PLAYED_MAX_MS after the end. */
  ev(o, E.OTHER_TALKING);
  ev(o, E.OTHER_END);
  assert.equal(tick(o, OPEN_PLAYED_MAX_MS - 1), 0);
  assert.equal(o.state, S.MUTED);
  assert.equal(tick(o, 1), 0);
  assert.equal(tick(o, OPEN_AFTER_PLAY_MS), A.RESET_VAD);
  assert.equal(o.state, S.LISTENING);
});

test("a 3 s hold pauses and resumes", () => {
  const pause = A.SEND_OPEN_OFF | A.SHOW_PAUSED;
  let o = listening();
  /* At 3 s, not on the release. */
  assert.equal(hold(o), pause);
  assert.ok(o.state === S.PAUSED && !o.showing() && !o.hearing());
  assert.equal(ev(o, E.SPEECH_STARTED), 0);
  assert.equal(tick(o, OPEN_QUIET_MS * 2), 0);
  /* Resuming goes open again: the receipt and the announcement before it listens. */
  assert.equal(hold(o), A.SHOW_OPEN | A.SEND_OPEN_ON);
  assert.equal(o.state, S.WAITING);
  assert.equal(ev(o, E.RECEIPT), A.CHIME_OPEN);

  /* While talking: `end`, then `open` off. */
  o = talking();
  assert.equal(hold(o), A.STOP_CAPTURE | A.SEND_END | pause);
  assert.equal(ev(o, E.END_MINE), 0);
  assert.equal(o.state, S.PAUSED);

  /* While asking: the service ends a grant that crosses `open` off; this Radio ignores it. */
  o = listening();
  ev(o, E.SPEECH_STARTED);
  assert.equal(hold(o), A.STOP_CAPTURE | A.DISCARD_PREROLL | pause);
  assert.equal(ev(o, E.GRANTED), 0);
  assert.equal(ev(o, E.END_MINE), 0);
  assert.equal(o.state, S.PAUSED);

  /* While waiting for the receipt, or muted. */
  o = new OpenMachine();
  ev(o, E.LINK_UP);
  ev(o, E.SWITCH_ON);
  assert.equal(hold(o), pause);
  assert.equal(ev(o, E.RECEIPT), 0);
  assert.equal(o.state, S.PAUSED);
  assert.equal(tick(o, OPEN_RECEIPT_MS), 0);
  o = listening();
  ev(o, E.OTHER_TALKING);
  assert.equal(hold(o), pause);
  /* Resumed while another's Turn plays: muted once the receipt comes. */
  hold(o);
  ev(o, E.RECEIPT);
  ev(o, E.PLAYED); /* the playout's gap, not the end */
  assert.equal(tick(o, OPEN_PLAYED_MAX_MS * 2), 0);
  assert.equal(o.state, S.MUTED);
  ev(o, E.OTHER_END);
  ev(o, E.PLAYED);
  assert.equal(tick(o, OPEN_AFTER_PLAY_MS), A.RESET_VAD);

  /* Held on past 3 s: one pause, not a pause and a resume. */
  o = listening();
  ev(o, E.BUTTON_DOWN);
  assert.equal(tick(o, OPEN_HOLD_MS), pause);
  assert.equal(tick(o, OPEN_HOLD_MS * 3), 0);
  assert.equal(o.state, S.PAUSED);
  assert.equal(ev(o, E.BUTTON_UP), 0);
  assert.equal(o.state, S.PAUSED);
});

test("a release at 2.9 s does not pause", () => {
  let o = listening();
  assert.equal(ev(o, E.BUTTON_DOWN), 0);
  assert.equal(tick(o, 2900), 0);
  assert.equal(o.holdMs(now), 2900);
  /* Let go at 2.9 s: cancelled, and the tap's hint, since it does nothing else here. */
  assert.equal(ev(o, E.BUTTON_UP), A.TAP_HINT);
  assert.equal(o.holdMs(now), 0);
  assert.equal(tick(o, OPEN_HOLD_MS), 0);
  assert.equal(o.state, S.LISTENING);
  /* Paused, the same: a release at 2.9 s doesn't carry on. */
  hold(o);
  ev(o, E.BUTTON_DOWN);
  tick(o, 2900);
  assert.equal(ev(o, E.BUTTON_UP), A.PAUSED_HINT);
  assert.equal(o.state, S.PAUSED);
  assert.equal(tick(o, OPEN_HOLD_MS), 0);
  assert.equal(o.state, S.PAUSED);
  /* A hold cut short by the link or the switch does nothing at 3 s, and its release nothing. */
  o = listening();
  ev(o, E.BUTTON_DOWN);
  ev(o, E.LINK_DOWN);
  assert.equal(tick(o, OPEN_HOLD_MS), 0);
  assert.equal(ev(o, E.BUTTON_UP), 0);
  o = listening();
  ev(o, E.BUTTON_DOWN);
  ev(o, E.SWITCH_OFF);
  assert.equal(tick(o, OPEN_HOLD_MS), 0);
  assert.equal(ev(o, E.BUTTON_UP), 0);
  assert.equal(o.state, S.CLOSED);
});

test("a tap's hint", () => {
  /* Break in: no Line, whoever talks. */
  let o = listening();
  assert.equal(tap(o), A.TAP_HINT);
  assert.equal(o.state, S.LISTENING);
  ev(o, E.OTHER_TALKING);
  assert.equal(tap(o), A.TAP_HINT);
  assert.ok(o.state === S.MUTED && !o.inLine);
  /* Line up, nobody talking. */
  o = listening();
  o.lineUp(true);
  assert.equal(tap(o), A.TAP_HINT);
  assert.ok(!o.inLine);
  /* In its own Turn, or waiting for the receipt. */
  o = talking();
  assert.equal(tap(o), A.TAP_HINT);
  assert.equal(o.state, S.TALKING);
  o = new OpenMachine();
  ev(o, E.LINK_UP);
  ev(o, E.SWITCH_ON);
  assert.equal(tap(o), A.TAP_HINT);
  assert.equal(o.state, S.WAITING);
  /* Paused: the paused words, and nothing starts. */
  o = listening();
  hold(o);
  assert.equal(tap(o), A.PAUSED_HINT);
  assert.equal(o.state, S.PAUSED);
  /* Off the Channel, the buzz on the press. */
  ev(o, E.LINK_DOWN);
  assert.equal(ev(o, E.BUTTON_DOWN), A.NO_LINK);
  assert.equal(ev(o, E.BUTTON_UP), 0);
});

/** Open on a Line up Channel, another Member talking. */
function lineUpWhileAnotherTalks() {
  const o = listening();
  o.lineUp(true);
  ev(o, E.OTHER_TALKING);
  assert.equal(o.state, S.MUTED);
  return o;
}

/** ... and tapped into the Line, its place come back. */
function inTheLine(place) {
  const o = lineUpWhileAnotherTalks();
  assert.equal(tap(o), A.SEND_FLOOR | A.FLOOR_LINE);
  assert.equal(ev(o, place), A.IN_LINE_TONE);
  return o;
}

test("a tap joins and leaves the Line", () => {
  let o = lineUpWhileAnotherTalks();
  /* On the release, not the press. No capture. */
  assert.equal(ev(o, E.BUTTON_DOWN), 0);
  assert.equal(ev(o, E.BUTTON_UP), A.SEND_FLOOR | A.FLOOR_LINE);
  assert.ok(o.inLine && o.state === S.MUTED && o.showing());
  /* A `line` sent before its `floor` arrived means nothing. */
  assert.equal(ev(o, E.NOT_IN_LINE), 0);
  assert.ok(o.inLine);
  /* Its place: the soft tick once. */
  assert.equal(ev(o, E.IN_LINE), A.IN_LINE_TONE);
  assert.equal(ev(o, E.NEXT_IN_LINE), 0);
  assert.ok(o.next);
  /* Another tap leaves, quietly. */
  assert.equal(tap(o), A.SEND_END);
  assert.ok(!o.inLine);
  assert.equal(ev(o, E.NOT_IN_LINE), 0);
  assert.equal(ev(o, E.IN_LINE), 0); /* not joined: nothing */
  /* And again joins. */
  assert.equal(tap(o), A.SEND_FLOOR | A.FLOOR_LINE);
  assert.ok(o.inLine);

  /* Taken out of the Line by the service, once in it. */
  o = inTheLine(E.IN_LINE);
  assert.equal(ev(o, E.NOT_IN_LINE), 0);
  assert.ok(!o.inLine);
  assert.equal(tap(o), A.SEND_FLOOR | A.FLOOR_LINE);

  /* A full Line, or a service that predates it: `denied`, and WAIT. */
  o = lineUpWhileAnotherTalks();
  tap(o);
  assert.equal(ev(o, E.DENIED), A.BUSY);
  assert.ok(!o.inLine && o.state === S.MUTED);

  /* A 3 s hold never lines it up first, and in the Line pauses with `end` before `open` off. */
  o = lineUpWhileAnotherTalks();
  assert.equal(hold(o), A.SEND_OPEN_OFF | A.SHOW_PAUSED);
  o = inTheLine(E.IN_LINE);
  assert.equal(hold(o), A.SEND_END | A.SEND_OPEN_OFF | A.SHOW_PAUSED);
  assert.ok(!o.inLine && o.state === S.PAUSED);
  /* Switched to PUSH in the Line: `end` too. Off the Channel: nothing to send. */
  o = inTheLine(E.IN_LINE);
  assert.equal(ev(o, E.SWITCH_OFF), A.SEND_END | A.SEND_OPEN_OFF | A.SHOW_CLOSED | A.CHIME_CLOSED);
  o = inTheLine(E.IN_LINE);
  assert.equal(ev(o, E.LINK_DOWN), A.SHOW_CLOSED);
  assert.ok(!o.inLine);
});

test("no voice `floor` in the Line", () => {
  const o = inTheLine(E.IN_LINE); /* 2nd: another is granted next */
  ev(o, E.OTHER_END);
  ev(o, E.PLAYED);
  assert.equal(tick(o, OPEN_AFTER_PLAY_MS), A.RESET_VAD);
  assert.equal(o.state, S.LISTENING);
  /* Its person speaks: no `floor`, no capture. */
  assert.equal(ev(o, E.SPEECH_STARTED), 0);
  assert.equal(o.state, S.LISTENING);
  assert.equal(ev(o, E.SPEECH_ENDED), 0);
  /* The next Turn mutes it as ever; once out of the Line, its voice asks again. */
  ev(o, E.OTHER_TALKING);
  assert.equal(tap(o), A.SEND_END);
  ev(o, E.OTHER_END);
  ev(o, E.PLAYED);
  tick(o, OPEN_AFTER_PLAY_MS);
  assert.equal(ev(o, E.SPEECH_STARTED), A.SEND_FLOOR | A.START_CAPTURE);
});

/** In the Line and next; the Turn before ends and this Radio is granted with `within`. */
function grantedFromTheLine() {
  const o = inTheLine(E.NEXT_IN_LINE);
  assert.equal(ev(o, E.OTHER_END), 0);
  /* Two chirps; deaf while they play and 300 ms after. */
  assert.equal(ev(o, E.YOUR_TURN), A.CHIRP_TWICE);
  assert.ok(!o.inLine && o.state === S.MUTED && !o.hearing() && o.showing());
  assert.equal(ev(o, E.NOT_IN_LINE), 0); /* the `line` after `granted` */
  assert.equal(ev(o, E.SPEECH_STARTED), 0);
  assert.equal(tick(o, 500), 0);
  ev(o, E.PLAYED);
  assert.equal(tick(o, OPEN_AFTER_PLAY_MS - 1), 0);
  assert.ok(!o.hearing());
  assert.equal(tick(o, 1), A.RESET_VAD);
  assert.ok(o.state === S.YOUR_TURN && o.hearing() && o.showing());
  return o;
}

test("a Turn from the Line, started by speech", () => {
  let o = grantedFromTheLine();
  const grantedAt = now - 500 - OPEN_AFTER_PLAY_MS;
  assert.equal(tick(o, 1000), 0);
  assert.equal(o.state, S.YOUR_TURN);
  /* Speech starts the open Turn: the ring as Pre-roll, then live. No `floor`: it has the Floor. */
  assert.equal(ev(o, E.SPEECH_STARTED), A.START_CAPTURE | A.FLUSH_PREROLL);
  assert.ok(o.state === S.TALKING && !o.yourTurn);
  /* It ends as any open Turn: 29 s from `granted` at most. */
  assert.equal(tick(o, grantedAt + OPEN_TURN_END_MS - 1 - now), 0);
  assert.equal(tick(o, 1), A.STOP_CAPTURE | A.SEND_END);
  assert.equal(o.state, S.MUTED);
  assert.equal(tick(o, OPEN_RETAKE_MS), A.RESET_VAD);
  assert.equal(o.state, S.LISTENING);

  /* Or by its speech ending. */
  o = grantedFromTheLine();
  ev(o, E.SPEECH_STARTED);
  assert.equal(ev(o, E.SPEECH_ENDED), A.STOP_CAPTURE | A.SEND_END);
  assert.equal(o.state, S.MUTED);

  /* Paused in its turn: `end` before `open` off. */
  o = grantedFromTheLine();
  assert.equal(hold(o), A.SEND_END | A.SEND_OPEN_OFF | A.SHOW_PAUSED);
  assert.ok(!o.yourTurn);
  assert.equal(ev(o, E.END_MINE), 0);
  /* A tap in its turn gives it up. */
  o = grantedFromTheLine();
  assert.equal(tap(o), A.SEND_END);
  assert.ok(o.state === S.LISTENING && !o.yourTurn);
  assert.equal(ev(o, E.END_MINE), 0);
});

test("a Turn from the Line, missed", () => {
  /* The service's `end`, `silence`: "Missed your turn", nothing sent, and out of the Line. */
  let o = grantedFromTheLine();
  assert.equal(tick(o, 4000), 0);
  assert.equal(ev(o, E.END_MINE), A.MISSED_TURN);
  assert.ok(o.state === S.LISTENING && !o.yourTurn && !o.inLine);
  /* Its voice is its own again: the Floor is free. */
  assert.equal(ev(o, E.SPEECH_STARTED), A.SEND_FLOOR | A.START_CAPTURE);

  /* Or its own count first; the service's `end` after it changes nothing. */
  o = grantedFromTheLine();
  assert.equal(ev(o, E.WINDOW_PASSED), A.MISSED_TURN);
  assert.equal(o.state, S.LISTENING);
  assert.equal(ev(o, E.END_MINE), 0);
  assert.equal(ev(o, E.WINDOW_PASSED), 0);

  /* Missed while its chirps still play. */
  o = inTheLine(E.NEXT_IN_LINE);
  ev(o, E.OTHER_END);
  ev(o, E.YOUR_TURN);
  assert.equal(ev(o, E.END_MINE), A.MISSED_TURN);
  assert.equal(o.state, S.MUTED);
  ev(o, E.PLAYED);
  assert.equal(tick(o, OPEN_AFTER_PLAY_MS), A.RESET_VAD);
  assert.equal(o.state, S.LISTENING);

  /* A service with no `within`: granted from the Line, it gives the Turn up at once. */
  o = inTheLine(E.NEXT_IN_LINE);
  ev(o, E.OTHER_END);
  assert.equal(ev(o, E.GRANTED), A.SEND_END | A.MISSED_TURN);
  assert.ok(!o.inLine && o.state === S.MUTED);

  /* `within` with no tap: not from this Radio's Line, so nothing. */
  o = listening();
  assert.equal(ev(o, E.YOUR_TURN), 0);
  assert.equal(o.state, S.LISTENING);
});

test("the quiet pause", () => {
  const pause = A.SEND_OPEN_OFF | A.SHOW_PAUSED;
  /* 10 minutes from going open with no Turn. */
  let o = listening();
  assert.equal(tick(o, OPEN_QUIET_MS - OPEN_AFTER_PLAY_MS - 1), 0);
  assert.equal(tick(o, 1), pause);
  assert.equal(o.state, S.PAUSED);

  /* Another Member's Turn counts, from its end. */
  o = listening();
  tick(o, OPEN_QUIET_MS - 5000);
  ev(o, E.OTHER_TALKING);
  assert.equal(tick(o, 30000), 0); /* never during a Turn */
  ev(o, E.OTHER_END);
  ev(o, E.PLAYED);
  assert.equal(tick(o, OPEN_QUIET_MS - 1), A.RESET_VAD);
  assert.equal(tick(o, 1), pause);

  /* Its own Turn counts, from its end. */
  o = talking();
  tick(o, 20000);
  ev(o, E.SPEECH_ENDED);
  assert.equal(tick(o, OPEN_QUIET_MS - 1), A.RESET_VAD);
  assert.equal(tick(o, 1), pause);
});

test("a dropped link closes", () => {
  /* Talking: stop, show closed; nothing to send without a link. */
  let o = talking();
  assert.equal(ev(o, E.LINK_DOWN), A.STOP_CAPTURE | A.SHOW_CLOSED);
  assert.ok(o.state === S.CLOSED && !o.showing());
  assert.equal(ev(o, E.BUTTON_DOWN), A.NO_LINK);
  ev(o, E.BUTTON_UP);
  assert.equal(tick(o, OPEN_QUIET_MS), 0);
  /* Rejoined with the switch at OPEN: open again, through the receipt. */
  assert.equal(ev(o, E.LINK_UP), A.SHOW_OPEN | A.SEND_OPEN_ON);
  assert.equal(ev(o, E.RECEIPT), A.CHIME_OPEN);

  /* Asking, waiting or muted. */
  o = listening();
  ev(o, E.SPEECH_STARTED);
  assert.equal(ev(o, E.LINK_DOWN), A.STOP_CAPTURE | A.DISCARD_PREROLL | A.SHOW_CLOSED);
  ev(o, E.LINK_UP);
  assert.equal(ev(o, E.LINK_DOWN), A.SHOW_CLOSED);
  assert.equal(tick(o, OPEN_RECEIPT_MS), 0);
  ev(o, E.LINK_UP);
  ev(o, E.RECEIPT);
  ev(o, E.OTHER_TALKING);
  assert.equal(ev(o, E.LINK_DOWN), A.SHOW_CLOSED);
  /* Another's Turn doesn't outlive the link. */
  ev(o, E.LINK_UP);
  ev(o, E.RECEIPT);
  ev(o, E.PLAYED);
  assert.equal(tick(o, OPEN_AFTER_PLAY_MS), A.RESET_VAD);

  /* Paused: it stays paused through the drop and the rejoin. */
  o = listening();
  hold(o);
  assert.equal(ev(o, E.LINK_DOWN), 0);
  assert.equal(ev(o, E.LINK_UP), 0);
  assert.equal(o.state, S.PAUSED);
  ev(o, E.LINK_DOWN);
  assert.equal(ev(o, E.BUTTON_DOWN), A.NO_LINK);
  assert.equal(o.state, S.PAUSED);
  assert.equal(tick(o, OPEN_HOLD_MS), 0);
  assert.equal(ev(o, E.BUTTON_UP), 0);

  /* Switched to PUSH while off the Channel: the rejoin doesn't open it. */
  o = talking();
  ev(o, E.LINK_DOWN);
  assert.equal(ev(o, E.SWITCH_OFF), 0);
  assert.equal(ev(o, E.LINK_UP), 0);
  assert.equal(o.state, S.CLOSED);
});

test("switched to PUSH", () => {
  const closed = A.SEND_OPEN_OFF | A.SHOW_CLOSED | A.CHIME_CLOSED;
  let o = listening();
  assert.equal(ev(o, E.SWITCH_OFF), closed);
  assert.ok(o.state === S.CLOSED && !o.showing());
  assert.equal(ev(o, E.SWITCH_OFF), 0);
  assert.equal(ev(o, E.BUTTON_DOWN), 0); /* the button is the push-to-talk Radio's again */
  assert.equal(tick(o, OPEN_HOLD_MS), 0);
  assert.equal(ev(o, E.BUTTON_UP), 0);

  o = talking();
  assert.equal(ev(o, E.SWITCH_OFF), A.STOP_CAPTURE | A.SEND_END | closed);
  o = listening();
  ev(o, E.SPEECH_STARTED);
  assert.equal(ev(o, E.SWITCH_OFF), A.STOP_CAPTURE | A.DISCARD_PREROLL | closed);
  o = listening();
  ev(o, E.OTHER_TALKING);
  assert.equal(ev(o, E.SWITCH_OFF), closed);

  /* Waiting: it never said it was open, so no chime. */
  o = new OpenMachine();
  ev(o, E.LINK_UP);
  ev(o, E.SWITCH_ON);
  assert.equal(ev(o, E.SWITCH_OFF), A.SEND_OPEN_OFF | A.SHOW_CLOSED);
  /* Paused: `open` off has gone already. */
  o = listening();
  hold(o);
  assert.equal(ev(o, E.SWITCH_OFF), A.SHOW_CLOSED);
  assert.equal(o.state, S.CLOSED);
  /* And switched back to OPEN after a pause: open, not paused. */
  assert.equal(ev(o, E.SWITCH_ON), A.SHOW_OPEN | A.SEND_OPEN_ON);
});

test("the clock wraps", () => {
  now = UINT32_MAX - 100;
  let o = talking();
  assert.ok(now < 1000); /* went past zero on the way */
  assert.equal(tick(o, OPEN_TURN_END_MS - 1), 0);
  assert.equal(tick(o, 1), A.STOP_CAPTURE | A.SEND_END);
  now = UINT32_MAX - 1000;
  o = listening();
  assert.equal(tick(o, OPEN_QUIET_MS - OPEN_AFTER_PLAY_MS - 1), 0);
  assert.equal(tick(o, 1), A.SEND_OPEN_OFF | A.SHOW_PAUSED);
});

test("a time past 2^32 ms, as a long-open page's clock could be, wraps as core's does", () => {
  now = 2 ** 32 * 3 + 50; /* the machine keeps it as a uint32_t: 50 */
  const o = talking();
  const t = now;
  now = t + OPEN_TURN_END_MS - 1;
  assert.equal(o.event(E.TICK, now), 0);
  assert.equal(o.event(E.TICK, now + 1), A.STOP_CAPTURE | A.SEND_END);
});

test("PLAYED soon after its own Turn keeps the 2 s, which is later than the 300 ms", () => {
  /* Not in core/test_open.c: open.c's played() keeps a later deaf_until. */
  const o = talking();
  ev(o, E.SPEECH_ENDED); /* deaf for 2 s */
  tick(o, 100);
  ev(o, E.OTHER_TALKING);
  tick(o, 100);
  ev(o, E.OTHER_END);
  tick(o, 100);
  assert.equal(ev(o, E.PLAYED), 0); /* 300 ms from here is 600 ms into the 2 s */
  assert.equal(tick(o, OPEN_RETAKE_MS - 300 - 1), 0);
  assert.equal(o.state, S.MUTED);
  assert.equal(tick(o, 1), A.RESET_VAD);
});

test("an event it doesn't know is a mistake in the caller", () => {
  assert.throws(() => new OpenMachine().event("swtich-on", 0), /no event/);
});
