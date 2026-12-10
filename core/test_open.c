#include <assert.h>
#include <stdio.h>

#include "open.h"

static uint32_t now;

static unsigned ev(pr_open *o, pr_open_ev e) { return pr_open_event(o, e, now); }
static unsigned tick(pr_open *o, uint32_t ms) { now += ms; return pr_open_event(o, PR_OPEN_EV_TICK, now); }

/* A tap: down, and let go at once. Returns what the release does. */
static unsigned tap(pr_open *o) {
    assert(ev(o, PR_OPEN_EV_BUTTON_DOWN) == 0);
    return ev(o, PR_OPEN_EV_BUTTON_UP);
}

/* Held for 3 s, the hold filling as it goes. Returns what 3 s does; the release does nothing. */
static unsigned hold(pr_open *o) {
    assert(ev(o, PR_OPEN_EV_BUTTON_DOWN) == 0);
    assert(pr_open_hold_ms(o, now) == 0);
    tick(o, 1000);
    assert(pr_open_hold_ms(o, now) == 1000);
    tick(o, PR_OPEN_HOLD_MS - 1001);
    assert(pr_open_hold_ms(o, now) == PR_OPEN_HOLD_MS - 1);
    unsigned acts = tick(o, 1);
    assert(pr_open_hold_ms(o, now) == 0); /* done: nothing more to fill */
    assert(ev(o, PR_OPEN_EV_BUTTON_UP) == 0);
    return acts;
}

/* Switched on, on the Channel, receipt in, announcement played: LISTENING. */
static void listening(pr_open *o) {
    pr_open_init(o);
    ev(o, PR_OPEN_EV_LINK_UP);
    assert(ev(o, PR_OPEN_EV_SWITCH_ON) == (PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON));
    assert(ev(o, PR_OPEN_EV_RECEIPT) == PR_OPEN_ACT_CHIME_OPEN);
    ev(o, PR_OPEN_EV_PLAYED);
    assert(tick(o, PR_OPEN_AFTER_PLAY_MS) == PR_OPEN_ACT_RESET_VAD);
    assert(o->state == PR_OPEN_LISTENING);
}

/* LISTENING, then speech and the grant: TALKING. */
static void talking(pr_open *o) {
    listening(o);
    assert(ev(o, PR_OPEN_EV_SPEECH_STARTED) == (PR_OPEN_ACT_SEND_FLOOR | PR_OPEN_ACT_START_CAPTURE));
    assert(ev(o, PR_OPEN_EV_GRANTED) == PR_OPEN_ACT_FLUSH_PREROLL);
    assert(o->state == PR_OPEN_TALKING);
}

static void nothing_opens_it_but_the_switch(void) {
    pr_open o;
    pr_open_init(&o);
    assert(o.state == PR_OPEN_CLOSED && !pr_open_hearing(&o) && !pr_open_showing(&o));
    /* Nothing received, and no time passing, sends `open` on while the switch is at PUSH. */
    pr_open_ev e[] = {PR_OPEN_EV_LINK_UP, PR_OPEN_EV_RECEIPT, PR_OPEN_EV_SPEECH_STARTED,
                         PR_OPEN_EV_GRANTED, PR_OPEN_EV_DENIED, PR_OPEN_EV_OTHER_TALKING,
                         PR_OPEN_EV_OTHER_END, PR_OPEN_EV_END_MINE, PR_OPEN_EV_PLAYED,
                         PR_OPEN_EV_BUTTON_DOWN, PR_OPEN_EV_BUTTON_UP, PR_OPEN_EV_IN_LINE,
                         PR_OPEN_EV_NEXT_IN_LINE, PR_OPEN_EV_YOUR_TURN, PR_OPEN_EV_WINDOW_PASSED,
                         PR_OPEN_EV_NOT_IN_LINE, PR_OPEN_EV_SPEECH_ENDED, PR_OPEN_EV_LINK_DOWN,
                         PR_OPEN_EV_LINK_UP, PR_OPEN_EV_SWITCH_OFF};
    for (unsigned i = 0; i < sizeof e / sizeof e[0]; i++) assert(ev(&o, e[i]) == 0);
    assert(tick(&o, PR_OPEN_QUIET_MS) == 0);
    assert(o.state == PR_OPEN_CLOSED);
    /* Switched on off the Channel: nothing yet; joining sends it. */
    ev(&o, PR_OPEN_EV_LINK_DOWN);
    assert(ev(&o, PR_OPEN_EV_SWITCH_ON) == 0 && o.state == PR_OPEN_CLOSED);
    assert(ev(&o, PR_OPEN_EV_LINK_UP) == (PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON));
    assert(o.state == PR_OPEN_WAITING);
}

static void listening_only_after_the_receipt(void) {
    pr_open o;
    pr_open_init(&o);
    ev(&o, PR_OPEN_EV_LINK_UP);
    /* Red light first, then `open` on, in that order of bits. */
    assert(PR_OPEN_ACT_SHOW_OPEN < PR_OPEN_ACT_SEND_OPEN_ON);
    assert(ev(&o, PR_OPEN_EV_SWITCH_ON) == (PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON));
    assert(o.state == PR_OPEN_WAITING && pr_open_showing(&o) && !pr_open_hearing(&o));
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == 0);
    assert(ev(&o, PR_OPEN_EV_SWITCH_ON) == 0); /* already on */
    /* The receipt: announce it, and hear nothing until the announcement has played and 300 ms. */
    assert(ev(&o, PR_OPEN_EV_RECEIPT) == PR_OPEN_ACT_CHIME_OPEN);
    assert(o.state == PR_OPEN_MUTED && !pr_open_hearing(&o));
    assert(ev(&o, PR_OPEN_EV_RECEIPT) == 0); /* a repeat changes nothing */
    assert(tick(&o, 1000) == 0 && o.state == PR_OPEN_MUTED);
    assert(ev(&o, PR_OPEN_EV_PLAYED) == 0);
    assert(tick(&o, PR_OPEN_AFTER_PLAY_MS - 1) == 0 && o.state == PR_OPEN_MUTED);
    assert(tick(&o, 1) == PR_OPEN_ACT_RESET_VAD);
    assert(o.state == PR_OPEN_LISTENING && pr_open_hearing(&o) && pr_open_showing(&o));
}

static void the_receipt_timeout(void) {
    pr_open o;
    pr_open_init(&o);
    ev(&o, PR_OPEN_EV_LINK_UP);
    ev(&o, PR_OPEN_EV_SWITCH_ON);
    assert(tick(&o, PR_OPEN_RECEIPT_MS - 1) == 0 && o.state == PR_OPEN_WAITING);
    assert(tick(&o, 1) ==
           (PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_CLOSED | PR_OPEN_ACT_NO_RECEIPT));
    assert(o.state == PR_OPEN_CLOSED && !pr_open_showing(&o));
    /* A receipt that comes late doesn't open it. */
    assert(ev(&o, PR_OPEN_EV_RECEIPT) == 0 && o.state == PR_OPEN_CLOSED);
    /* The person can try again with the button, the switch still at OPEN: a tap, or a 3 s hold. */
    assert(tap(&o) == (PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON));
    assert(o.state == PR_OPEN_WAITING);
    tick(&o, PR_OPEN_RECEIPT_MS);
    assert(o.state == PR_OPEN_CLOSED);
    assert(hold(&o) == (PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON));
    assert(o.state == PR_OPEN_WAITING);
}

static void an_open_turn(void) {
    pr_open o;
    listening(&o);
    /* Speech asks for the Floor; the VAD's Pre-roll goes into the Pre-roll. No chirp on the grant. */
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == (PR_OPEN_ACT_SEND_FLOOR | PR_OPEN_ACT_START_CAPTURE));
    assert(o.state == PR_OPEN_ASKING && pr_open_hearing(&o));
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == 0);
    assert(ev(&o, PR_OPEN_EV_GRANTED) == PR_OPEN_ACT_FLUSH_PREROLL);
    assert(o.state == PR_OPEN_TALKING && pr_open_hearing(&o));
    assert(ev(&o, PR_OPEN_EV_GRANTED) == 0);
    /* The speech ends: `end`, then 2 s before it can ask again. */
    assert(tick(&o, 5000) == 0);
    assert(ev(&o, PR_OPEN_EV_SPEECH_ENDED) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SEND_END));
    assert(o.state == PR_OPEN_MUTED && !pr_open_hearing(&o));
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == 0);
    assert(ev(&o, PR_OPEN_EV_END_MINE) == 0); /* the service's `end` back for it */
    assert(tick(&o, PR_OPEN_RETAKE_MS - 1) == 0 && o.state == PR_OPEN_MUTED);
    assert(tick(&o, 1) == PR_OPEN_ACT_RESET_VAD && o.state == PR_OPEN_LISTENING);
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == (PR_OPEN_ACT_SEND_FLOOR | PR_OPEN_ACT_START_CAPTURE));
}

static void end_before_30_seconds(void) {
    pr_open o;
    talking(&o);
    assert(tick(&o, PR_OPEN_TURN_END_MS - 1) == 0 && o.state == PR_OPEN_TALKING);
    assert(PR_OPEN_TURN_END_MS < 30000);
    assert(tick(&o, 1) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SEND_END));
    assert(o.state == PR_OPEN_MUTED);
    /* The speech carrying on is not heard for 2 s, then is heard afresh. */
    assert(ev(&o, PR_OPEN_EV_SPEECH_ENDED) == 0);
    assert(tick(&o, PR_OPEN_RETAKE_MS) == PR_OPEN_ACT_RESET_VAD && o.state == PR_OPEN_LISTENING);
}

static void the_service_ends_it_and_yield(void) {
    pr_open o;
    /* The service's `limit` or `silence`: stop, quietly, and wait 2 s. */
    talking(&o);
    assert(ev(&o, PR_OPEN_EV_END_MINE) == PR_OPEN_ACT_STOP_CAPTURE);
    assert(o.state == PR_OPEN_MUTED);
    assert(tick(&o, PR_OPEN_TURN_END_MS) == PR_OPEN_ACT_RESET_VAD); /* no `end` of its own later */
    assert(o.state == PR_OPEN_LISTENING);

    /* `yield`: a pressed button beat it. Nothing plays; the presser's Turn mutes it. */
    talking(&o);
    assert(ev(&o, PR_OPEN_EV_END_MINE) == PR_OPEN_ACT_STOP_CAPTURE);
    assert(ev(&o, PR_OPEN_EV_OTHER_TALKING) == 0 && o.state == PR_OPEN_MUTED);
    assert(tick(&o, PR_OPEN_RETAKE_MS * 5) == 0 && o.state == PR_OPEN_MUTED); /* still playing it */
    assert(ev(&o, PR_OPEN_EV_OTHER_END) == 0);
    assert(ev(&o, PR_OPEN_EV_PLAYED) == 0);
    assert(tick(&o, PR_OPEN_AFTER_PLAY_MS) == PR_OPEN_ACT_RESET_VAD && o.state == PR_OPEN_LISTENING);
}

static void denied_quietly(void) {
    pr_open o;
    listening(&o);
    ev(&o, PR_OPEN_EV_SPEECH_STARTED);
    /* No busy tone: discard the Pre-roll and listen again. */
    assert(ev(&o, PR_OPEN_EV_DENIED) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_DISCARD_PREROLL));
    assert(o.state == PR_OPEN_LISTENING);
    assert(ev(&o, PR_OPEN_EV_DENIED) == 0);
    /* Denied because another's Turn started first: muted for it. */
    ev(&o, PR_OPEN_EV_SPEECH_STARTED);
    assert(ev(&o, PR_OPEN_EV_OTHER_TALKING) == 0 && o.state == PR_OPEN_ASKING);
    assert(ev(&o, PR_OPEN_EV_DENIED) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_DISCARD_PREROLL));
    assert(o.state == PR_OPEN_MUTED);
}

static void speech_ends_before_the_grant(void) {
    pr_open o;
    listening(&o);
    ev(&o, PR_OPEN_EV_SPEECH_STARTED);
    /* Keep the Pre-roll; send it and `end` if granted. */
    assert(ev(&o, PR_OPEN_EV_SPEECH_ENDED) == PR_OPEN_ACT_STOP_CAPTURE);
    assert(o.state == PR_OPEN_ASKING);
    assert(ev(&o, PR_OPEN_EV_GRANTED) == (PR_OPEN_ACT_FLUSH_PREROLL | PR_OPEN_ACT_SEND_END));
    assert(o.state == PR_OPEN_MUTED);
    assert(tick(&o, PR_OPEN_RETAKE_MS) == PR_OPEN_ACT_RESET_VAD);
    /* Or denied: capture has already stopped. */
    ev(&o, PR_OPEN_EV_SPEECH_STARTED);
    ev(&o, PR_OPEN_EV_SPEECH_ENDED);
    assert(ev(&o, PR_OPEN_EV_DENIED) == PR_OPEN_ACT_DISCARD_PREROLL);
    assert(o.state == PR_OPEN_LISTENING);
}

static void nothing_heard_while_playing(void) {
    pr_open o;
    listening(&o);
    assert(ev(&o, PR_OPEN_EV_OTHER_TALKING) == 0);
    assert(o.state == PR_OPEN_MUTED && !pr_open_hearing(&o) && pr_open_showing(&o));
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == 0);
    /* A gap in the playout mid-Turn is not the end of it. */
    assert(ev(&o, PR_OPEN_EV_PLAYED) == 0);
    assert(tick(&o, 1000) == 0 && o.state == PR_OPEN_MUTED);
    /* The Turn ends; the roger tail plays; 300 ms after the speaker goes quiet it hears again. */
    assert(ev(&o, PR_OPEN_EV_OTHER_END) == 0);
    assert(tick(&o, 400) == 0 && o.state == PR_OPEN_MUTED);
    assert(ev(&o, PR_OPEN_EV_PLAYED) == 0);
    assert(tick(&o, PR_OPEN_AFTER_PLAY_MS - 1) == 0 && o.state == PR_OPEN_MUTED);
    assert(tick(&o, 1) == PR_OPEN_ACT_RESET_VAD && o.state == PR_OPEN_LISTENING);
    /* A Radio that never says PLAYED still hears again, PR_OPEN_PLAYED_MAX_MS after the end. */
    ev(&o, PR_OPEN_EV_OTHER_TALKING);
    ev(&o, PR_OPEN_EV_OTHER_END);
    assert(tick(&o, PR_OPEN_PLAYED_MAX_MS - 1) == 0 && o.state == PR_OPEN_MUTED);
    assert(tick(&o, 1) == 0);
    assert(tick(&o, PR_OPEN_AFTER_PLAY_MS) == PR_OPEN_ACT_RESET_VAD && o.state == PR_OPEN_LISTENING);
}

static void a_3_second_hold_pauses_and_resumes(void) {
    pr_open o;
    const unsigned pause = PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED;
    listening(&o);
    /* At 3 s, not on the release. */
    assert(hold(&o) == pause);
    assert(o.state == PR_OPEN_PAUSED && !pr_open_showing(&o) && !pr_open_hearing(&o));
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == 0);
    assert(tick(&o, PR_OPEN_QUIET_MS * 2) == 0);
    /* Resuming goes open again: the receipt and the announcement before it listens. */
    assert(hold(&o) == (PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON));
    assert(o.state == PR_OPEN_WAITING);
    assert(ev(&o, PR_OPEN_EV_RECEIPT) == PR_OPEN_ACT_CHIME_OPEN);

    /* While talking: `end`, then `open` off. */
    talking(&o);
    assert(hold(&o) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SEND_END | pause));
    assert(ev(&o, PR_OPEN_EV_END_MINE) == 0 && o.state == PR_OPEN_PAUSED);

    /* While asking: the service ends a grant that crosses `open` off; this Radio ignores it. */
    listening(&o);
    ev(&o, PR_OPEN_EV_SPEECH_STARTED);
    assert(hold(&o) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_DISCARD_PREROLL | pause));
    assert(ev(&o, PR_OPEN_EV_GRANTED) == 0 && ev(&o, PR_OPEN_EV_END_MINE) == 0);
    assert(o.state == PR_OPEN_PAUSED);

    /* While waiting for the receipt, or muted. */
    pr_open_init(&o);
    ev(&o, PR_OPEN_EV_LINK_UP);
    ev(&o, PR_OPEN_EV_SWITCH_ON);
    assert(hold(&o) == pause);
    assert(ev(&o, PR_OPEN_EV_RECEIPT) == 0 && o.state == PR_OPEN_PAUSED);
    assert(tick(&o, PR_OPEN_RECEIPT_MS) == 0);
    listening(&o);
    ev(&o, PR_OPEN_EV_OTHER_TALKING);
    assert(hold(&o) == pause);
    /* Resumed while another's Turn plays: muted once the receipt comes. */
    hold(&o);
    ev(&o, PR_OPEN_EV_RECEIPT);
    ev(&o, PR_OPEN_EV_PLAYED); /* the playout's gap, not the end */
    assert(tick(&o, PR_OPEN_PLAYED_MAX_MS * 2) == 0 && o.state == PR_OPEN_MUTED);
    ev(&o, PR_OPEN_EV_OTHER_END);
    ev(&o, PR_OPEN_EV_PLAYED);
    assert(tick(&o, PR_OPEN_AFTER_PLAY_MS) == PR_OPEN_ACT_RESET_VAD);

    /* Held on past 3 s: one pause, not a pause and a resume. */
    listening(&o);
    ev(&o, PR_OPEN_EV_BUTTON_DOWN);
    assert(tick(&o, PR_OPEN_HOLD_MS) == pause);
    assert(tick(&o, PR_OPEN_HOLD_MS * 3) == 0 && o.state == PR_OPEN_PAUSED);
    assert(ev(&o, PR_OPEN_EV_BUTTON_UP) == 0 && o.state == PR_OPEN_PAUSED);
}

static void a_release_at_2_9_seconds_does_not_pause(void) {
    pr_open o;
    listening(&o);
    assert(ev(&o, PR_OPEN_EV_BUTTON_DOWN) == 0);
    assert(tick(&o, 2900) == 0);
    assert(pr_open_hold_ms(&o, now) == 2900);
    /* Let go at 2.9 s: cancelled, and the tap's hint, since it does nothing else here. */
    assert(ev(&o, PR_OPEN_EV_BUTTON_UP) == PR_OPEN_ACT_TAP_HINT);
    assert(pr_open_hold_ms(&o, now) == 0);
    assert(tick(&o, PR_OPEN_HOLD_MS) == 0 && o.state == PR_OPEN_LISTENING);
    /* Paused, the same: a release at 2.9 s doesn't carry on. */
    hold(&o);
    ev(&o, PR_OPEN_EV_BUTTON_DOWN);
    tick(&o, 2900);
    assert(ev(&o, PR_OPEN_EV_BUTTON_UP) == PR_OPEN_ACT_PAUSED_HINT && o.state == PR_OPEN_PAUSED);
    assert(tick(&o, PR_OPEN_HOLD_MS) == 0 && o.state == PR_OPEN_PAUSED);
    /* A hold cut short by the link or the switch does nothing at 3 s, and its release nothing. */
    listening(&o);
    ev(&o, PR_OPEN_EV_BUTTON_DOWN);
    ev(&o, PR_OPEN_EV_LINK_DOWN);
    assert(tick(&o, PR_OPEN_HOLD_MS) == 0 && ev(&o, PR_OPEN_EV_BUTTON_UP) == 0);
    listening(&o);
    ev(&o, PR_OPEN_EV_BUTTON_DOWN);
    ev(&o, PR_OPEN_EV_SWITCH_OFF);
    assert(tick(&o, PR_OPEN_HOLD_MS) == 0 && ev(&o, PR_OPEN_EV_BUTTON_UP) == 0);
    assert(o.state == PR_OPEN_CLOSED);
}

static void a_taps_hint(void) {
    pr_open o;
    /* Break in: no Line, whoever talks. */
    listening(&o);
    assert(tap(&o) == PR_OPEN_ACT_TAP_HINT && o.state == PR_OPEN_LISTENING);
    ev(&o, PR_OPEN_EV_OTHER_TALKING);
    assert(tap(&o) == PR_OPEN_ACT_TAP_HINT && o.state == PR_OPEN_MUTED && !o.in_line);
    /* Line up, nobody talking. */
    listening(&o);
    pr_open_line_up(&o, true);
    assert(tap(&o) == PR_OPEN_ACT_TAP_HINT && !o.in_line);
    /* In its own Turn, or waiting for the receipt. */
    talking(&o);
    assert(tap(&o) == PR_OPEN_ACT_TAP_HINT && o.state == PR_OPEN_TALKING);
    pr_open_init(&o);
    ev(&o, PR_OPEN_EV_LINK_UP);
    ev(&o, PR_OPEN_EV_SWITCH_ON);
    assert(tap(&o) == PR_OPEN_ACT_TAP_HINT && o.state == PR_OPEN_WAITING);
    /* Paused: the paused words, and nothing starts. */
    listening(&o);
    hold(&o);
    assert(tap(&o) == PR_OPEN_ACT_PAUSED_HINT && o.state == PR_OPEN_PAUSED);
    /* Off the Channel, the buzz on the press. */
    ev(&o, PR_OPEN_EV_LINK_DOWN);
    assert(ev(&o, PR_OPEN_EV_BUTTON_DOWN) == PR_OPEN_ACT_NO_LINK);
    assert(ev(&o, PR_OPEN_EV_BUTTON_UP) == 0);
}

/* Open on a Line up Channel, another Member talking. */
static void line_up_while_another_talks(pr_open *o) {
    listening(o);
    pr_open_line_up(o, true);
    ev(o, PR_OPEN_EV_OTHER_TALKING);
    assert(o->state == PR_OPEN_MUTED);
}

/* ... and tapped into the Line, its place come back. */
static void in_the_line(pr_open *o, pr_open_ev place) {
    line_up_while_another_talks(o);
    assert(tap(o) == (PR_OPEN_ACT_SEND_FLOOR | PR_OPEN_ACT_FLOOR_LINE));
    assert(ev(o, place) == PR_OPEN_ACT_IN_LINE_TONE);
}

static void a_tap_joins_and_leaves_the_line(void) {
    pr_open o;
    line_up_while_another_talks(&o);
    /* On the release, not the press. No capture. */
    assert(ev(&o, PR_OPEN_EV_BUTTON_DOWN) == 0);
    assert(ev(&o, PR_OPEN_EV_BUTTON_UP) == (PR_OPEN_ACT_SEND_FLOOR | PR_OPEN_ACT_FLOOR_LINE));
    assert(o.in_line && o.state == PR_OPEN_MUTED && pr_open_showing(&o));
    /* A `line` sent before its `floor` arrived means nothing. */
    assert(ev(&o, PR_OPEN_EV_NOT_IN_LINE) == 0 && o.in_line);
    /* Its place: the soft tick once. */
    assert(ev(&o, PR_OPEN_EV_IN_LINE) == PR_OPEN_ACT_IN_LINE_TONE);
    assert(ev(&o, PR_OPEN_EV_NEXT_IN_LINE) == 0 && o.next);
    /* Another tap leaves, quietly. */
    assert(tap(&o) == PR_OPEN_ACT_SEND_END && !o.in_line);
    assert(ev(&o, PR_OPEN_EV_NOT_IN_LINE) == 0);
    assert(ev(&o, PR_OPEN_EV_IN_LINE) == 0); /* not joined: nothing */
    /* And again joins. */
    assert(tap(&o) == (PR_OPEN_ACT_SEND_FLOOR | PR_OPEN_ACT_FLOOR_LINE) && o.in_line);

    /* Taken out of the Line by the service, once in it. */
    in_the_line(&o, PR_OPEN_EV_IN_LINE);
    assert(ev(&o, PR_OPEN_EV_NOT_IN_LINE) == 0 && !o.in_line);
    assert(tap(&o) == (PR_OPEN_ACT_SEND_FLOOR | PR_OPEN_ACT_FLOOR_LINE));

    /* A full Line, or a service that predates it: `denied`, the busy tone and WAIT. */
    line_up_while_another_talks(&o);
    tap(&o);
    assert(ev(&o, PR_OPEN_EV_DENIED) == PR_OPEN_ACT_BUSY && !o.in_line && o.state == PR_OPEN_MUTED);

    /* A 3 s hold never lines it up first, and in the Line pauses with `end` before `open` off. */
    line_up_while_another_talks(&o);
    assert(hold(&o) == (PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED));
    in_the_line(&o, PR_OPEN_EV_IN_LINE);
    assert(hold(&o) == (PR_OPEN_ACT_SEND_END | PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED));
    assert(!o.in_line && o.state == PR_OPEN_PAUSED);
    /* Switched to PUSH in the Line: `end` too. Off the Channel: nothing to send. */
    in_the_line(&o, PR_OPEN_EV_IN_LINE);
    assert(ev(&o, PR_OPEN_EV_SWITCH_OFF) == (PR_OPEN_ACT_SEND_END | PR_OPEN_ACT_SEND_OPEN_OFF |
                                             PR_OPEN_ACT_SHOW_CLOSED | PR_OPEN_ACT_CHIME_CLOSED));
    in_the_line(&o, PR_OPEN_EV_IN_LINE);
    assert(ev(&o, PR_OPEN_EV_LINK_DOWN) == PR_OPEN_ACT_SHOW_CLOSED && !o.in_line);
}

static void no_voice_floor_in_the_line(void) {
    pr_open o;
    in_the_line(&o, PR_OPEN_EV_IN_LINE); /* 2nd: another is granted next */
    ev(&o, PR_OPEN_EV_OTHER_END);
    ev(&o, PR_OPEN_EV_PLAYED);
    assert(tick(&o, PR_OPEN_AFTER_PLAY_MS) == PR_OPEN_ACT_RESET_VAD && o.state == PR_OPEN_LISTENING);
    /* Its person speaks: no `floor`, no capture. */
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == 0 && o.state == PR_OPEN_LISTENING);
    assert(ev(&o, PR_OPEN_EV_SPEECH_ENDED) == 0);
    /* The next Turn mutes it as ever; once out of the Line, its voice asks again. */
    ev(&o, PR_OPEN_EV_OTHER_TALKING);
    assert(tap(&o) == PR_OPEN_ACT_SEND_END);
    ev(&o, PR_OPEN_EV_OTHER_END);
    ev(&o, PR_OPEN_EV_PLAYED);
    tick(&o, PR_OPEN_AFTER_PLAY_MS);
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == (PR_OPEN_ACT_SEND_FLOOR | PR_OPEN_ACT_START_CAPTURE));
}

/* In the Line and next; the Turn before ends and this Radio is granted with `within`. */
static void granted_from_the_line(pr_open *o) {
    in_the_line(o, PR_OPEN_EV_NEXT_IN_LINE);
    assert(ev(o, PR_OPEN_EV_OTHER_END) == 0);
    /* Two chirps; deaf while they play and 300 ms after. */
    assert(ev(o, PR_OPEN_EV_YOUR_TURN) == PR_OPEN_ACT_CHIRP_TWICE);
    assert(!o->in_line && o->state == PR_OPEN_MUTED && !pr_open_hearing(o) && pr_open_showing(o));
    assert(ev(o, PR_OPEN_EV_NOT_IN_LINE) == 0); /* the `line` after `granted` */
    assert(ev(o, PR_OPEN_EV_SPEECH_STARTED) == 0);
    assert(tick(o, 500) == 0);
    ev(o, PR_OPEN_EV_PLAYED);
    assert(tick(o, PR_OPEN_AFTER_PLAY_MS - 1) == 0 && !pr_open_hearing(o));
    assert(tick(o, 1) == PR_OPEN_ACT_RESET_VAD);
    assert(o->state == PR_OPEN_YOUR_TURN && pr_open_hearing(o) && pr_open_showing(o));
}

static void a_turn_from_the_line(void) {
    pr_open o;
    granted_from_the_line(&o);
    uint32_t granted_at = now - 500 - PR_OPEN_AFTER_PLAY_MS;
    assert(tick(&o, 1000) == 0 && o.state == PR_OPEN_YOUR_TURN);
    /* Speech starts the open Turn: the ring as Pre-roll, then live. No `floor`: it has the Floor. */
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == (PR_OPEN_ACT_START_CAPTURE | PR_OPEN_ACT_FLUSH_PREROLL));
    assert(o.state == PR_OPEN_TALKING && !o.your_turn);
    /* It ends as any open Turn: 29 s from `granted` at most. */
    assert(tick(&o, granted_at + PR_OPEN_TURN_END_MS - 1 - now) == 0);
    assert(tick(&o, 1) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SEND_END) && o.state == PR_OPEN_MUTED);
    assert(tick(&o, PR_OPEN_RETAKE_MS) == PR_OPEN_ACT_RESET_VAD && o.state == PR_OPEN_LISTENING);

    /* Or by its speech ending. */
    granted_from_the_line(&o);
    ev(&o, PR_OPEN_EV_SPEECH_STARTED);
    assert(ev(&o, PR_OPEN_EV_SPEECH_ENDED) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SEND_END));
    assert(o.state == PR_OPEN_MUTED);

    /* Paused in its turn: `end` before `open` off. */
    granted_from_the_line(&o);
    assert(hold(&o) == (PR_OPEN_ACT_SEND_END | PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED));
    assert(!o.your_turn && ev(&o, PR_OPEN_EV_END_MINE) == 0);
    /* A tap in its turn gives it up. */
    granted_from_the_line(&o);
    assert(tap(&o) == PR_OPEN_ACT_SEND_END && o.state == PR_OPEN_LISTENING && !o.your_turn);
    assert(ev(&o, PR_OPEN_EV_END_MINE) == 0);
}

static void a_turn_from_the_line_missed(void) {
    pr_open o;
    /* The service's `end`, `silence`: "Missed your turn", nothing sent, and out of the Line. */
    granted_from_the_line(&o);
    assert(tick(&o, 4000) == 0);
    assert(ev(&o, PR_OPEN_EV_END_MINE) == PR_OPEN_ACT_MISSED_TURN);
    assert(o.state == PR_OPEN_LISTENING && !o.your_turn && !o.in_line);
    /* Its voice is its own again: the Floor is free. */
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == (PR_OPEN_ACT_SEND_FLOOR | PR_OPEN_ACT_START_CAPTURE));

    /* Or its own count first; the service's `end` after it changes nothing. */
    granted_from_the_line(&o);
    assert(ev(&o, PR_OPEN_EV_WINDOW_PASSED) == PR_OPEN_ACT_MISSED_TURN && o.state == PR_OPEN_LISTENING);
    assert(ev(&o, PR_OPEN_EV_END_MINE) == 0 && ev(&o, PR_OPEN_EV_WINDOW_PASSED) == 0);

    /* Missed while its chirps still play. */
    in_the_line(&o, PR_OPEN_EV_NEXT_IN_LINE);
    ev(&o, PR_OPEN_EV_OTHER_END);
    ev(&o, PR_OPEN_EV_YOUR_TURN);
    assert(ev(&o, PR_OPEN_EV_END_MINE) == PR_OPEN_ACT_MISSED_TURN && o.state == PR_OPEN_MUTED);
    ev(&o, PR_OPEN_EV_PLAYED);
    assert(tick(&o, PR_OPEN_AFTER_PLAY_MS) == PR_OPEN_ACT_RESET_VAD && o.state == PR_OPEN_LISTENING);

    /* A service with no `within`: granted from the Line, it gives the Turn up at once. */
    in_the_line(&o, PR_OPEN_EV_NEXT_IN_LINE);
    ev(&o, PR_OPEN_EV_OTHER_END);
    assert(ev(&o, PR_OPEN_EV_GRANTED) == (PR_OPEN_ACT_SEND_END | PR_OPEN_ACT_MISSED_TURN));
    assert(!o.in_line && o.state == PR_OPEN_MUTED);

    /* `within` with no tap: not from this Radio's Line, so nothing. */
    listening(&o);
    assert(ev(&o, PR_OPEN_EV_YOUR_TURN) == 0 && o.state == PR_OPEN_LISTENING);
}

static void the_quiet_pause(void) {
    pr_open o;
    const unsigned pause = PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED;
    /* 10 minutes from going open with no Turn. */
    listening(&o);
    assert(tick(&o, PR_OPEN_QUIET_MS - PR_OPEN_AFTER_PLAY_MS - 1) == 0);
    assert(tick(&o, 1) == pause && o.state == PR_OPEN_PAUSED);

    /* Another Member's Turn counts, from its end. */
    listening(&o);
    tick(&o, PR_OPEN_QUIET_MS - 5000);
    ev(&o, PR_OPEN_EV_OTHER_TALKING);
    assert(tick(&o, 30000) == 0); /* never during a Turn */
    ev(&o, PR_OPEN_EV_OTHER_END);
    ev(&o, PR_OPEN_EV_PLAYED);
    assert(tick(&o, PR_OPEN_QUIET_MS - 1) == PR_OPEN_ACT_RESET_VAD);
    assert(tick(&o, 1) == pause);

    /* Its own Turn counts, from its end. */
    talking(&o);
    tick(&o, 20000);
    ev(&o, PR_OPEN_EV_SPEECH_ENDED);
    assert(tick(&o, PR_OPEN_QUIET_MS - 1) == PR_OPEN_ACT_RESET_VAD);
    assert(tick(&o, 1) == pause);
}

static void a_dropped_link_closes(void) {
    pr_open o;
    /* Talking: stop, show closed; nothing to send without a link. */
    talking(&o);
    assert(ev(&o, PR_OPEN_EV_LINK_DOWN) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SHOW_CLOSED));
    assert(o.state == PR_OPEN_CLOSED && !pr_open_showing(&o));
    assert(ev(&o, PR_OPEN_EV_BUTTON_DOWN) == PR_OPEN_ACT_NO_LINK);
    ev(&o, PR_OPEN_EV_BUTTON_UP);
    assert(tick(&o, PR_OPEN_QUIET_MS) == 0);
    /* Rejoined with the switch at OPEN: open again, through the receipt. */
    assert(ev(&o, PR_OPEN_EV_LINK_UP) == (PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON));
    assert(ev(&o, PR_OPEN_EV_RECEIPT) == PR_OPEN_ACT_CHIME_OPEN);

    /* Asking, waiting or muted. */
    listening(&o);
    ev(&o, PR_OPEN_EV_SPEECH_STARTED);
    assert(ev(&o, PR_OPEN_EV_LINK_DOWN) ==
           (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_DISCARD_PREROLL | PR_OPEN_ACT_SHOW_CLOSED));
    ev(&o, PR_OPEN_EV_LINK_UP);
    assert(ev(&o, PR_OPEN_EV_LINK_DOWN) == PR_OPEN_ACT_SHOW_CLOSED);
    assert(tick(&o, PR_OPEN_RECEIPT_MS) == 0);
    ev(&o, PR_OPEN_EV_LINK_UP);
    ev(&o, PR_OPEN_EV_RECEIPT);
    ev(&o, PR_OPEN_EV_OTHER_TALKING);
    assert(ev(&o, PR_OPEN_EV_LINK_DOWN) == PR_OPEN_ACT_SHOW_CLOSED);
    /* Another's Turn doesn't outlive the link. */
    ev(&o, PR_OPEN_EV_LINK_UP);
    ev(&o, PR_OPEN_EV_RECEIPT);
    ev(&o, PR_OPEN_EV_PLAYED);
    assert(tick(&o, PR_OPEN_AFTER_PLAY_MS) == PR_OPEN_ACT_RESET_VAD);

    /* Paused: it stays paused through the drop and the rejoin. */
    listening(&o);
    hold(&o);
    assert(ev(&o, PR_OPEN_EV_LINK_DOWN) == 0);
    assert(ev(&o, PR_OPEN_EV_LINK_UP) == 0 && o.state == PR_OPEN_PAUSED);
    ev(&o, PR_OPEN_EV_LINK_DOWN);
    assert(ev(&o, PR_OPEN_EV_BUTTON_DOWN) == PR_OPEN_ACT_NO_LINK && o.state == PR_OPEN_PAUSED);
    assert(tick(&o, PR_OPEN_HOLD_MS) == 0 && ev(&o, PR_OPEN_EV_BUTTON_UP) == 0);

    /* Switched to PUSH while off the Channel: the rejoin doesn't open it. */
    talking(&o);
    ev(&o, PR_OPEN_EV_LINK_DOWN);
    assert(ev(&o, PR_OPEN_EV_SWITCH_OFF) == 0);
    assert(ev(&o, PR_OPEN_EV_LINK_UP) == 0 && o.state == PR_OPEN_CLOSED);
}

static void switched_to_push(void) {
    pr_open o;
    const unsigned closed = PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_CLOSED | PR_OPEN_ACT_CHIME_CLOSED;
    listening(&o);
    assert(ev(&o, PR_OPEN_EV_SWITCH_OFF) == closed);
    assert(o.state == PR_OPEN_CLOSED && !pr_open_showing(&o));
    assert(ev(&o, PR_OPEN_EV_SWITCH_OFF) == 0);
    assert(ev(&o, PR_OPEN_EV_BUTTON_DOWN) == 0); /* the button is ptt.h's again */
    assert(tick(&o, PR_OPEN_HOLD_MS) == 0 && ev(&o, PR_OPEN_EV_BUTTON_UP) == 0);

    talking(&o);
    assert(ev(&o, PR_OPEN_EV_SWITCH_OFF) ==
           (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SEND_END | closed));
    listening(&o);
    ev(&o, PR_OPEN_EV_SPEECH_STARTED);
    assert(ev(&o, PR_OPEN_EV_SWITCH_OFF) ==
           (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_DISCARD_PREROLL | closed));
    listening(&o);
    ev(&o, PR_OPEN_EV_OTHER_TALKING);
    assert(ev(&o, PR_OPEN_EV_SWITCH_OFF) == closed);

    /* Waiting: it never said it was open, so no chime. */
    pr_open_init(&o);
    ev(&o, PR_OPEN_EV_LINK_UP);
    ev(&o, PR_OPEN_EV_SWITCH_ON);
    assert(ev(&o, PR_OPEN_EV_SWITCH_OFF) == (PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_CLOSED));
    /* Paused: `open` off has gone already. */
    listening(&o);
    hold(&o);
    assert(ev(&o, PR_OPEN_EV_SWITCH_OFF) == PR_OPEN_ACT_SHOW_CLOSED && o.state == PR_OPEN_CLOSED);
    /* And switched back to OPEN after a pause: open, not paused. */
    assert(ev(&o, PR_OPEN_EV_SWITCH_ON) == (PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON));
}

static void the_clock_wraps(void) {
    pr_open o;
    now = UINT32_MAX - 100;
    talking(&o);
    assert(now < 1000); /* went past zero on the way */
    assert(tick(&o, PR_OPEN_TURN_END_MS - 1) == 0);
    assert(tick(&o, 1) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SEND_END));
    now = UINT32_MAX - 1000;
    listening(&o);
    assert(tick(&o, PR_OPEN_QUIET_MS - PR_OPEN_AFTER_PLAY_MS - 1) == 0);
    assert(tick(&o, 1) == (PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED));
}

int main(void) {
    nothing_opens_it_but_the_switch();
    listening_only_after_the_receipt();
    the_receipt_timeout();
    an_open_turn();
    end_before_30_seconds();
    the_service_ends_it_and_yield();
    denied_quietly();
    speech_ends_before_the_grant();
    nothing_heard_while_playing();
    a_3_second_hold_pauses_and_resumes();
    a_release_at_2_9_seconds_does_not_pause();
    a_taps_hint();
    a_tap_joins_and_leaves_the_line();
    no_voice_floor_in_the_line();
    a_turn_from_the_line();
    a_turn_from_the_line_missed();
    the_quiet_pause();
    a_dropped_link_closes();
    switched_to_push();
    the_clock_wraps();
    puts("open ok");
    return 0;
}
