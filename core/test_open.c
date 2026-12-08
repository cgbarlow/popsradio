#include <assert.h>
#include <stdio.h>

#include "open.h"

static uint32_t now;

static unsigned ev(pr_open *o, pr_open_ev e) { return pr_open_event(o, e, now); }
static unsigned tick(pr_open *o, uint32_t ms) { now += ms; return pr_open_event(o, PR_OPEN_EV_TICK, now); }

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
                         PR_OPEN_EV_BUTTON, PR_OPEN_EV_SPEECH_ENDED, PR_OPEN_EV_LINK_DOWN,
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
    /* The person can try again with the button, the switch still at OPEN. */
    assert(ev(&o, PR_OPEN_EV_BUTTON) == (PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON));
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

static void the_button_pauses_and_resumes(void) {
    pr_open o;
    listening(&o);
    assert(ev(&o, PR_OPEN_EV_BUTTON) == (PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED));
    assert(o.state == PR_OPEN_PAUSED && !pr_open_showing(&o) && !pr_open_hearing(&o));
    assert(ev(&o, PR_OPEN_EV_SPEECH_STARTED) == 0);
    assert(tick(&o, PR_OPEN_QUIET_MS * 2) == 0);
    /* Resuming goes open again: the receipt and the announcement before it listens. */
    assert(ev(&o, PR_OPEN_EV_BUTTON) == (PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON));
    assert(o.state == PR_OPEN_WAITING);
    assert(ev(&o, PR_OPEN_EV_RECEIPT) == PR_OPEN_ACT_CHIME_OPEN);

    /* While talking: `end`, then `open` off. */
    talking(&o);
    assert(ev(&o, PR_OPEN_EV_BUTTON) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SEND_END |
                                         PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED));
    assert(ev(&o, PR_OPEN_EV_END_MINE) == 0 && o.state == PR_OPEN_PAUSED);

    /* While asking: the service ends a grant that crosses `open` off; this Radio ignores it. */
    listening(&o);
    ev(&o, PR_OPEN_EV_SPEECH_STARTED);
    assert(ev(&o, PR_OPEN_EV_BUTTON) == (PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_DISCARD_PREROLL |
                                         PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED));
    assert(ev(&o, PR_OPEN_EV_GRANTED) == 0 && ev(&o, PR_OPEN_EV_END_MINE) == 0);
    assert(o.state == PR_OPEN_PAUSED);

    /* While waiting for the receipt, or muted. */
    pr_open_init(&o);
    ev(&o, PR_OPEN_EV_LINK_UP);
    ev(&o, PR_OPEN_EV_SWITCH_ON);
    assert(ev(&o, PR_OPEN_EV_BUTTON) == (PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED));
    assert(ev(&o, PR_OPEN_EV_RECEIPT) == 0 && o.state == PR_OPEN_PAUSED);
    assert(tick(&o, PR_OPEN_RECEIPT_MS) == 0);
    listening(&o);
    ev(&o, PR_OPEN_EV_OTHER_TALKING);
    assert(ev(&o, PR_OPEN_EV_BUTTON) == (PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED));
    /* Resumed while another's Turn plays: muted once the receipt comes. */
    ev(&o, PR_OPEN_EV_BUTTON);
    ev(&o, PR_OPEN_EV_RECEIPT);
    ev(&o, PR_OPEN_EV_PLAYED); /* the playout's gap, not the end */
    assert(tick(&o, PR_OPEN_PLAYED_MAX_MS * 2) == 0 && o.state == PR_OPEN_MUTED);
    ev(&o, PR_OPEN_EV_OTHER_END);
    ev(&o, PR_OPEN_EV_PLAYED);
    assert(tick(&o, PR_OPEN_AFTER_PLAY_MS) == PR_OPEN_ACT_RESET_VAD);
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
    assert(ev(&o, PR_OPEN_EV_BUTTON) == PR_OPEN_ACT_NO_LINK);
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
    ev(&o, PR_OPEN_EV_BUTTON);
    assert(ev(&o, PR_OPEN_EV_LINK_DOWN) == 0);
    assert(ev(&o, PR_OPEN_EV_LINK_UP) == 0 && o.state == PR_OPEN_PAUSED);
    ev(&o, PR_OPEN_EV_LINK_DOWN);
    assert(ev(&o, PR_OPEN_EV_BUTTON) == PR_OPEN_ACT_NO_LINK && o.state == PR_OPEN_PAUSED);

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
    assert(ev(&o, PR_OPEN_EV_BUTTON) == 0); /* the button is ptt.h's again */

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
    ev(&o, PR_OPEN_EV_BUTTON);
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
    the_button_pauses_and_resumes();
    the_quiet_pause();
    a_dropped_link_closes();
    switched_to_push();
    the_clock_wraps();
    puts("open ok");
    return 0;
}
