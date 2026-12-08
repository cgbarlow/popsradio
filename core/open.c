#include "open.h"

/* True once now has reached t, with the clock wrapping. */
static bool reached(uint32_t now, uint32_t t) { return (int32_t)(now - t) >= 0; }

void pr_open_init(pr_open *o) {
    o->state = PR_OPEN_CLOSED;
    o->switch_on = false;
    o->link = false;
    o->other_talking = false;
    o->awaiting_played = false;
    o->speech_ended = false;
    o->receipt_by = o->played_by = o->deaf_until = o->end_by = o->last_turn = 0;
}

bool pr_open_hearing(const pr_open *o) {
    return o->state == PR_OPEN_LISTENING || o->state == PR_OPEN_ASKING || o->state == PR_OPEN_TALKING;
}

bool pr_open_showing(const pr_open *o) {
    return o->state != PR_OPEN_CLOSED && o->state != PR_OPEN_PAUSED;
}

/* Shows OPEN, then sends `open` on, and waits for the receipt. */
static unsigned go_open(pr_open *o, uint32_t now) {
    o->state = PR_OPEN_WAITING;
    o->receipt_by = now + PR_OPEN_RECEIPT_MS;
    return PR_OPEN_ACT_SHOW_OPEN | PR_OPEN_ACT_SEND_OPEN_ON;
}

/* What stopping a Turn of its own takes, in whatever state it is: ASKING or TALKING. With send,
 * TALKING also sends `end`; without, the link is gone or the service ended it. */
static unsigned stop_turn(pr_open *o, bool send) {
    if (o->state == PR_OPEN_ASKING)
        return (o->speech_ended ? 0 : PR_OPEN_ACT_STOP_CAPTURE) | PR_OPEN_ACT_DISCARD_PREROLL;
    if (o->state == PR_OPEN_TALKING) return PR_OPEN_ACT_STOP_CAPTURE | (send ? PR_OPEN_ACT_SEND_END : 0);
    return 0;
}

/* Its own open Turn is over, for any reason: no `floor` for 2 s. */
static void after_own_turn(pr_open *o, uint32_t now) {
    o->state = PR_OPEN_MUTED;
    o->deaf_until = now + PR_OPEN_RETAKE_MS;
    o->last_turn = now;
}

/* The speaker has gone quiet: hear nothing for 300 ms more. */
static void played(pr_open *o, uint32_t now) {
    o->awaiting_played = false;
    uint32_t t = now + PR_OPEN_AFTER_PLAY_MS;
    if (reached(now, o->deaf_until) || reached(t, o->deaf_until)) o->deaf_until = t; /* keep a later 2 s */
}

/* Waits for the speaker to go quiet, or for PR_OPEN_PLAYED_MAX_MS. */
static void await_played(pr_open *o, uint32_t now) {
    o->awaiting_played = true;
    o->played_by = now + PR_OPEN_PLAYED_MAX_MS;
}

static unsigned pause(pr_open *o) {
    unsigned acts = stop_turn(o, true) | PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_PAUSED;
    o->state = PR_OPEN_PAUSED;
    return acts;
}

/* The clock, after every event: the receipt, the 30 s, the end of muting, the quiet pause. */
static unsigned settle(pr_open *o, uint32_t now) {
    switch (o->state) {
    case PR_OPEN_WAITING:
        if (!reached(now, o->receipt_by)) return 0;
        o->state = PR_OPEN_CLOSED;
        return PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_CLOSED | PR_OPEN_ACT_NO_RECEIPT;
    case PR_OPEN_TALKING:
        if (!reached(now, o->end_by)) return 0;
        after_own_turn(o, now);
        return PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SEND_END;
    case PR_OPEN_MUTED:
        if (o->other_talking) return 0;
        if (o->awaiting_played && reached(now, o->played_by)) played(o, now);
        if (!reached(now, o->last_turn + PR_OPEN_QUIET_MS)) {
            if (o->awaiting_played || !reached(now, o->deaf_until)) return 0;
            o->state = PR_OPEN_LISTENING;
            return PR_OPEN_ACT_RESET_VAD;
        }
        return pause(o);
    case PR_OPEN_LISTENING:
        return reached(now, o->last_turn + PR_OPEN_QUIET_MS) ? pause(o) : 0;
    default:
        return 0;
    }
}

static unsigned event(pr_open *o, pr_open_ev ev, uint32_t now) {
    pr_open_state s = o->state;
    unsigned acts;
    switch (ev) {
    case PR_OPEN_EV_SWITCH_ON:
        if (o->switch_on) return 0;
        o->switch_on = true;
        return o->link ? go_open(o, now) : 0;

    case PR_OPEN_EV_SWITCH_OFF:
        if (!o->switch_on) return 0;
        o->switch_on = false;
        acts = stop_turn(o, true);
        o->state = PR_OPEN_CLOSED;
        if (s == PR_OPEN_CLOSED) return 0;
        if (s == PR_OPEN_PAUSED) return PR_OPEN_ACT_SHOW_CLOSED; /* `open` off went with the pause */
        if (s == PR_OPEN_WAITING) return PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_CLOSED;
        return acts | PR_OPEN_ACT_SEND_OPEN_OFF | PR_OPEN_ACT_SHOW_CLOSED | PR_OPEN_ACT_CHIME_CLOSED;

    case PR_OPEN_EV_RECEIPT:
        if (s != PR_OPEN_WAITING) return 0;
        o->state = PR_OPEN_MUTED;
        o->last_turn = now;
        o->deaf_until = now; /* open from now: nothing older counts */
        await_played(o, now); /* the announcement */
        return PR_OPEN_ACT_CHIME_OPEN;

    case PR_OPEN_EV_LINK_UP:
        if (o->link) return 0;
        o->link = true;
        o->other_talking = false;
        return o->switch_on && s == PR_OPEN_CLOSED ? go_open(o, now) : 0;

    case PR_OPEN_EV_LINK_DOWN:
        if (!o->link) return 0;
        o->link = false;
        o->other_talking = false;
        if (s == PR_OPEN_CLOSED || s == PR_OPEN_PAUSED) return 0;
        acts = stop_turn(o, false);
        o->state = PR_OPEN_CLOSED;
        return acts | PR_OPEN_ACT_SHOW_CLOSED;

    case PR_OPEN_EV_SPEECH_STARTED:
        if (s != PR_OPEN_LISTENING) return 0;
        o->state = PR_OPEN_ASKING;
        o->speech_ended = false;
        return PR_OPEN_ACT_SEND_FLOOR | PR_OPEN_ACT_START_CAPTURE;

    case PR_OPEN_EV_SPEECH_ENDED:
        if (s == PR_OPEN_ASKING && !o->speech_ended) {
            o->speech_ended = true; /* keep the Pre-roll; send it and `end` if granted */
            return PR_OPEN_ACT_STOP_CAPTURE;
        }
        if (s != PR_OPEN_TALKING) return 0;
        after_own_turn(o, now);
        return PR_OPEN_ACT_STOP_CAPTURE | PR_OPEN_ACT_SEND_END;

    case PR_OPEN_EV_GRANTED:
        if (s != PR_OPEN_ASKING) return 0;
        if (o->speech_ended) {
            after_own_turn(o, now);
            return PR_OPEN_ACT_FLUSH_PREROLL | PR_OPEN_ACT_SEND_END;
        }
        o->state = PR_OPEN_TALKING;
        o->end_by = now + PR_OPEN_TURN_END_MS;
        o->last_turn = now;
        return PR_OPEN_ACT_FLUSH_PREROLL;

    case PR_OPEN_EV_DENIED:
        if (s != PR_OPEN_ASKING) return 0;
        acts = stop_turn(o, false);
        o->state = o->other_talking ? PR_OPEN_MUTED : PR_OPEN_LISTENING;
        return acts;

    case PR_OPEN_EV_OTHER_TALKING:
        if (!o->link) return 0;
        o->other_talking = true;
        o->last_turn = now;
        if (s == PR_OPEN_LISTENING) o->state = PR_OPEN_MUTED;
        return 0;

    case PR_OPEN_EV_OTHER_END:
        if (!o->other_talking) return 0;
        o->other_talking = false;
        o->last_turn = now;
        await_played(o, now); /* the rest of the playout and the roger tail */
        return 0;

    case PR_OPEN_EV_END_MINE:
        if (s != PR_OPEN_TALKING) return 0;
        after_own_turn(o, now);
        return PR_OPEN_ACT_STOP_CAPTURE;

    case PR_OPEN_EV_PLAYED:
        if (o->awaiting_played && !o->other_talking) played(o, now);
        return 0;

    case PR_OPEN_EV_BUTTON:
        if (!o->switch_on) return 0;
        if (!o->link) return PR_OPEN_ACT_NO_LINK;
        if (s == PR_OPEN_CLOSED || s == PR_OPEN_PAUSED) return go_open(o, now);
        return pause(o);

    case PR_OPEN_EV_TICK:
        return 0;
    }
    return 0;
}

unsigned pr_open_event(pr_open *o, pr_open_ev ev, uint32_t now_ms) {
    unsigned acts = event(o, ev, now_ms);
    return acts | settle(o, now_ms);
}
