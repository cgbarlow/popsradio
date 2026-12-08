/* Push-to-talk state machine for a Radio, protocol v0.1 (docs/protocol.md, "Turn-taking"), with
 * waiting in the Line on a Line up Channel (RFC 0013; docs/protocol.md "The Line";
 * docs/client-behaviour.md "Taking turns"). Pure: events in, actions out. No threads, no allocation. */
#ifndef PR_PTT_H
#define PR_PTT_H

#include <stdbool.h>

/* PR_IN_LINE is last so that a port's table of screens by state keeps its numbers. It is reached only
 * once the caller has turned pr_ptt_line_up on, and shows as LISTENING with the place line. */
typedef enum { PR_NO_LINK, PR_READY, PR_REQUESTING, PR_TALKING, PR_WAIT, PR_LISTENING, PR_IN_LINE } pr_state;

typedef enum {
    PR_EV_LINK_UP, PR_EV_LINK_DOWN, PR_EV_DOWN, PR_EV_UP, PR_EV_GRANTED, PR_EV_DENIED,
    PR_EV_OTHER_TALKING, PR_EV_END_MINE, PR_EV_END_OTHER,
    /* This Radio's own place in the Line, after each `line` and `joined`: core/turns.h's
     * pr_turns_ptt_event gives the one to send. */
    PR_EV_NEXT_IN_LINE, /* first in the Line: granted as soon as the Turn ends */
    PR_EV_IN_LINE,      /* further back in the Line */
    PR_EV_NOT_IN_LINE,
} pr_event;

/* Carry out the actions in ascending bit order; the bits are numbered so that this is the right order
 * (stop capture before sending end, flush the pre-roll before end or the chirp). */
enum {
    PR_ACT_SEND_FLOOR      = 1 << 0,
    PR_ACT_START_CAPTURE   = 1 << 1,
    PR_ACT_STOP_CAPTURE    = 1 << 2,
    PR_ACT_FLUSH_PREROLL   = 1 << 3,
    PR_ACT_DISCARD_PREROLL = 1 << 4,
    PR_ACT_SEND_END        = 1 << 5,
    PR_ACT_CHIRP           = 1 << 6,
    PR_ACT_BUSY            = 1 << 7,
    PR_ACT_NO_LINK         = 1 << 8,
    PR_ACT_ROGER           = 1 << 9,
    PR_ACT_FLOOR_LINE      = 1 << 10, /* only with SEND_FLOOR: it is {"t":"floor","line":true} */
    PR_ACT_IN_LINE_TONE    = 1 << 11, /* the in-line tone, one soft tick, in place of the busy tone */
};

typedef struct {
    pr_state state;
    bool held;
    bool other_talking;
    bool line_up; /* a press may join the Line: pr_ptt_line_up */
    bool lined;   /* PR_IN_LINE, and a `line` has had this Radio's id in it */
    bool next;    /* lined, and first in the Line */
} pr_ptt;

void pr_ptt_init(pr_ptt *p);
unsigned pr_ptt_event(pr_ptt *p, pr_event ev);

/* Whether a press may join the Line. Turn it on only while the Channel is Line up (core/turns.h) and
 * the Radio shows the Line, as RFC 0013's rollout asks; off, every press is as on a Break in Channel.
 * It changes no state: a Radio waiting in the Line when the Channel becomes Break in is answered
 * `denied` by the service. Off after pr_ptt_init. */
void pr_ptt_line_up(pr_ptt *p, bool on);

#endif
