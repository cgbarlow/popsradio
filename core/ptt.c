#include "ptt.h"

void pr_ptt_init(pr_ptt *p) {
    p->state = PR_NO_LINK;
    p->held = false;
    p->other_talking = false;
    p->line_up = false;
    p->lined = false;
    p->next = false;
}

void pr_ptt_line_up(pr_ptt *p, bool on) {
    p->line_up = on;
}

static pr_state idle(const pr_ptt *p) {
    return p->other_talking ? PR_LISTENING : PR_READY;
}

/* Out of the Line, by whatever way. */
static void unline(pr_ptt *p) {
    p->lined = false;
    p->next = false;
}

unsigned pr_ptt_event(pr_ptt *p, pr_event ev) {
    pr_state s = p->state;
    unsigned acts = 0;
    switch (ev) {
    case PR_EV_LINK_UP:
        if (s != PR_NO_LINK) return 0;
        p->other_talking = false;
        p->state = PR_READY;
        return 0;

    case PR_EV_LINK_DOWN:
        if (s == PR_NO_LINK) return 0;
        if ((s == PR_REQUESTING || s == PR_TALKING) && p->held) acts |= PR_ACT_STOP_CAPTURE;
        if (s == PR_REQUESTING) acts |= PR_ACT_DISCARD_PREROLL;
        p->other_talking = false;
        unline(p);
        p->state = PR_NO_LINK;
        return acts;

    case PR_EV_DOWN:
        if (p->held) return 0;
        p->held = true;
        if (s == PR_NO_LINK) return PR_ACT_NO_LINK;
        if (s == PR_READY || s == PR_LISTENING || s == PR_WAIT) {
            if (p->line_up && p->other_talking) {
                /* Someone holds the Floor: this press waits in the Line, so nothing is captured. */
                p->state = PR_IN_LINE;
                unline(p);
                return PR_ACT_SEND_FLOOR | PR_ACT_FLOOR_LINE;
            }
            p->state = PR_REQUESTING;
            return PR_ACT_SEND_FLOOR | PR_ACT_START_CAPTURE | (p->line_up ? PR_ACT_FLOOR_LINE : 0);
        }
        /* Pressed again before the answer to the last press: the same Turn carries on. */
        if (s == PR_REQUESTING) return PR_ACT_START_CAPTURE;
        return 0;

    case PR_EV_UP:
        if (!p->held) return 0;
        p->held = false;
        if (s == PR_TALKING) {
            p->state = PR_READY;
            return PR_ACT_STOP_CAPTURE | PR_ACT_SEND_END;
        }
        if (s == PR_REQUESTING) return PR_ACT_STOP_CAPTURE; /* keep the pre-roll; send it if granted */
        if (s == PR_IN_LINE) {
            /* Letting go leaves the Line, quietly. */
            unline(p);
            p->state = idle(p);
            return PR_ACT_SEND_END;
        }
        if (s == PR_WAIT) p->state = idle(p);
        return 0;

    case PR_EV_GRANTED:
        if (s == PR_IN_LINE) {
            /* Granted from the Line: the Pre-roll starts afresh, and the chirp says go. */
            unline(p);
            p->state = PR_TALKING;
            return PR_ACT_START_CAPTURE | PR_ACT_FLUSH_PREROLL | PR_ACT_CHIRP;
        }
        if (s != PR_REQUESTING) return 0;
        if (p->held) {
            p->state = PR_TALKING;
            return PR_ACT_FLUSH_PREROLL | PR_ACT_CHIRP;
        }
        p->state = PR_READY;
        return PR_ACT_FLUSH_PREROLL | PR_ACT_SEND_END;

    case PR_EV_DENIED:
        if (s == PR_IN_LINE) {
            /* The Line is full, the service predates it, or the Channel became Break in. */
            unline(p);
            p->state = PR_WAIT;
            return PR_ACT_BUSY;
        }
        if (s != PR_REQUESTING) return 0;
        if (p->held) {
            p->state = PR_WAIT;
            return PR_ACT_STOP_CAPTURE | PR_ACT_DISCARD_PREROLL | PR_ACT_BUSY;
        }
        p->state = idle(p);
        return PR_ACT_DISCARD_PREROLL | PR_ACT_BUSY;

    case PR_EV_NEXT_IN_LINE:
    case PR_EV_IN_LINE:
        if (s == PR_REQUESTING) {
            /* The Floor was taken before this press reached the service, which put it in the Line. */
            if (!p->held) {
                p->state = idle(p);
                return PR_ACT_DISCARD_PREROLL | PR_ACT_SEND_END; /* let go already: leave it */
            }
            p->state = PR_IN_LINE;
            acts = PR_ACT_STOP_CAPTURE | PR_ACT_DISCARD_PREROLL;
        } else if (s != PR_IN_LINE) {
            return 0;
        }
        if (!p->lined) acts |= PR_ACT_IN_LINE_TONE;
        p->lined = true;
        p->next = ev == PR_EV_NEXT_IN_LINE;
        return acts;

    case PR_EV_NOT_IN_LINE:
        /* Before its own `floor` reached the service, a `line` without it means nothing. Once in, out
         * of the Line with no `granted` or `denied` is a wait with no end: show WAIT, with no sound. */
        if (s != PR_IN_LINE || !p->lined) return 0;
        unline(p);
        p->state = PR_WAIT;
        return 0;

    case PR_EV_OTHER_TALKING:
        p->other_talking = true;
        if (s == PR_READY) p->state = PR_LISTENING;
        return 0;

    case PR_EV_END_OTHER:
        p->other_talking = false;
        if (s == PR_LISTENING) {
            p->state = PR_READY;
            return PR_ACT_ROGER;
        }
        /* First in the Line, `granted` follows: no roger, so the chirp is heard clearly. */
        if (s == PR_IN_LINE) return p->next ? 0 : PR_ACT_ROGER;
        return s == PR_WAIT ? PR_ACT_ROGER : 0;

    case PR_EV_END_MINE:
        if (s != PR_TALKING) return 0;
        p->state = PR_READY;
        return PR_ACT_STOP_CAPTURE; /* the service cut the turn; no roger for your own turn */
    }
    return 0;
}
