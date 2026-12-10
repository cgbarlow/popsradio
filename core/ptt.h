/* Push-to-talk state machine for a Radio, protocol v0.1 (docs/protocol.md, "Turn-taking"), with
 * tapping to wait in the Line on a Line up Channel, and its turn from the Line (RFC 0013 and 0014;
 * docs/protocol.md "The Line"; docs/client-behaviour.md "Taking turns"). Pure: events in, actions out.
 * No threads, no allocation. */
#ifndef PR_PTT_H
#define PR_PTT_H

#include <stdbool.h>

/* PR_IN_LINE and PR_YOUR_TURN are last so that a port's table of screens by state keeps its numbers.
 * PR_IN_LINE is reached only once the caller has turned pr_ptt_line_up on, and shows as LISTENING with
 * the place line. PR_YOUR_TURN is reached only from it: granted from the Line with the button up, it
 * shows as TALKING, red, with "Your turn: hold to talk" and the seconds left, and captures nothing
 * until a press. */
typedef enum {
    PR_NO_LINK, PR_READY, PR_REQUESTING, PR_TALKING, PR_WAIT, PR_LISTENING, PR_IN_LINE, PR_YOUR_TURN
} pr_state;

typedef enum {
    PR_EV_LINK_UP, PR_EV_LINK_DOWN, PR_EV_DOWN, PR_EV_UP, PR_EV_GRANTED, PR_EV_DENIED,
    PR_EV_OTHER_TALKING, PR_EV_END_MINE, PR_EV_END_OTHER,
    /* This Radio's own place in the Line, after each `line` and `joined`: core/turns.h's
     * pr_turns_ptt_event gives the one to send. */
    PR_EV_NEXT_IN_LINE, /* first in the Line: granted as soon as the Turn ends */
    PR_EV_IN_LINE,      /* further back in the Line */
    PR_EV_NOT_IN_LINE,
    /* `granted` with `within`: a Turn from the Line. core/turns.h's pr_turns_grant_event says which of
     * this and PR_EV_GRANTED to send. */
    PR_EV_YOUR_TURN,
    /* The your-turn window passed with no press, by this Radio's clock: pr_turns_window gave 0. */
    PR_EV_WINDOW_PASSED,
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
    PR_ACT_CHIRP_TWICE     = 1 << 12, /* your turn: the squelch chirp twice, 120 ms apart, in place of CHIRP */
    PR_ACT_MISSED_TURN     = 1 << 13, /* "Missed your turn" for 5 s, with no sound: core/turns.h's pr_turns_missed */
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
