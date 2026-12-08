/* The Turn's countdown, the Channel's Taking turns, and the Line (RFC 0013; docs/protocol.md "The
 * Countdown", "The Line", "Taking Turns", and `joined`, `granted`, `talking`, `end`, `turns` and
 * `line`; docs/client-behaviour.md "The countdown" and "Taking turns"). It reads those messages into
 * a small record and makes the screen's lines:
 *
 * - the seconds left in the Turn, from 10 down to 1, for the Talker's TALKING band;
 * - a listener's "Pop · 8 s left";
 * - a waiter's "You're next. Keep holding" or "You're 2nd in line. Keep holding";
 * - LISTENING's "Next: Bob, Cat", and the Talker's "Bob is waiting";
 * - for 5 s after a `turns`: "Taking turns is now Line up" (or "Break in"), with no sound.
 *
 * What the talk button does in the Line is core/ptt.h's: pr_turns_ptt_event says which event to send
 * it after a `line` or `joined`, and pr_turns.line_up whether to turn on pr_ptt_line_up.
 *
 * Pure: no allocation, no clock, no screen. The caller passes its own time in milliseconds, which
 * may wrap. */
#ifndef PR_TURNS_H
#define PR_TURNS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "members.h"
#include "ptt.h"

/* The service lets 5 wait in the Line. Ids past this many are left out. */
#define PR_TURNS_LINE_MAX 8

/* The countdown shows from this many seconds left. */
#define PR_TURNS_COUNTDOWN_FROM 10u

/* A `limit` over this many milliseconds is not one: no countdown. */
#define PR_TURNS_LIMIT_MAX_MS 86400000

/* How long "Taking turns is now Line up" stays up. */
#define PR_TURNS_NOTICE_MS 5000u

typedef struct {
    bool joined;      /* a `joined` has been read since init */
    uint16_t you;     /* this Radio's own sender id, from `joined` */
    bool line_up;     /* the Channel's Taking turns is Line up; Break in when not */

    /* The Turn now, if any. */
    bool turn;        /* someone holds the Floor */
    uint16_t talker;  /* its Talker's sender id, from `talking` */
    bool mine;        /* this Radio's own, from `granted` */
    bool counting;    /* the Turn came with a `limit` */
    uint32_t ends_at; /* when it ends at its limit, in the caller's milliseconds */

    /* The Line, first first. */
    size_t waiting;
    uint16_t line[PR_TURNS_LINE_MAX];

    /* The 5 s line. */
    bool notice_up;
    uint32_t notice_at;
} pr_turns;

void pr_turns_init(pr_turns *t);

/* What pr_turns_read found. */
enum {
    PR_TURNS_ACT_TURN = 1 << 0,   /* the Turn or its countdown changed: redraw */
    PR_TURNS_ACT_MODE = 1 << 1,   /* the Taking turns changed: set pr_ptt_line_up again */
    PR_TURNS_ACT_LINE = 1 << 2,   /* the Line changed: redraw, and send the ptt pr_turns_ptt_event */
    PR_TURNS_ACT_NOTICE = 1 << 3, /* a `turns` changed the setting: the 5 s line went up, no sound */
};

/* Reads one control message from the service at now_ms, and says what it changed:
 *
 * - `joined`: in place of everything before. `turns` "line-up" is Line up, and anything else, or
 *   none, Break in. `talking`, when a sender id, is the Turn on, with its `limit`. `line` is the Line,
 *   read only on a Line up Channel. No 5 s line. A `joined` with no good `you` changes nothing.
 * - `granted`: this Radio's own Turn; `talking`: another's. Each with its `limit`, or no countdown
 *   without one.
 * - `end`: the Turn is over, and its countdown with it.
 * - `turns`: the setting from `mode`, as `joined`'s `turns`. A change puts up the 5 s line; to Break
 *   in, it empties the Line too.
 * - `line`: the Line from `order`. An entry that isn't a sender id is skipped.
 *
 * A `limit` counts only as a whole number from 0 to PR_TURNS_LIMIT_MAX_MS. Any other message, and
 * one that isn't JSON, changes nothing and gives 0. */
unsigned pr_turns_read(pr_turns *t, const char *json, size_t len, uint32_t now_ms);

/* The link went down: no Turn, no Line. The setting stays until the next `joined`. */
void pr_turns_link_down(pr_turns *t);

/* The seconds the Turn has left at now_ms, rounded up, from PR_TURNS_COUNTDOWN_FROM down to 1; 0
 * when there is no Turn, it came with no `limit`, it has more than 10 s left, or its time is up. Any
 * Turn: the Talker's own Radio and every listener count the same. */
unsigned pr_turns_countdown(const pr_turns *t, uint32_t now_ms);

/* Writes a listener's line into out while the countdown shows: the Talker's name as members.h lists
 * it, then " · 8 s left", cut to cap with the name cut first. Returns false with out empty when the
 * countdown doesn't show, the Turn is this Radio's own, or the Talker isn't on the table. */
bool pr_turns_left_line(const pr_turns *t, const pr_members *m, uint32_t now_ms, char *out, size_t cap);

/* This Radio's place in the Line: 1 is next, 0 is not in it. */
unsigned pr_turns_place(const pr_turns *t);

/* The event to send core/ptt.h after a `line` or `joined`: PR_EV_NEXT_IN_LINE, PR_EV_IN_LINE or
 * PR_EV_NOT_IN_LINE. */
pr_event pr_turns_ptt_event(const pr_turns *t);

/* Writes a waiter's line into out: "You're next. Keep holding", or "You're 2nd in line. Keep
 * holding" (3rd, 4th ...). Returns false with out empty when this Radio is not in the Line or cap is
 * too small. */
bool pr_turns_place_line(const pr_turns *t, char *out, size_t cap);

/* Writes LISTENING's line into out: "Next: Bob, Cat", naming the others in the Line in order, cut to
 * cap. This Radio is left out, since it shows its own place. A Member not on the table is left out
 * too. Returns false with out empty when nobody else with a name waits. */
bool pr_turns_next_line(const pr_turns *t, const pr_members *m, char *out, size_t cap);

/* Writes the Talker's line into out: "Bob is waiting", "Bob and Cat are waiting", or "Bob and 2 more
 * are waiting", in the Line's order, with the name cut first. Returns false with out empty when
 * nobody else with a name waits. */
bool pr_turns_waiting_line(const pr_turns *t, const pr_members *m, char *out, size_t cap);

/* Writes the 5 s line into out, "Taking turns is now Line up" or "Taking turns is now Break in", and
 * says whether there is anything to draw. It goes 5 s after it went up, or at a `joined`. */
bool pr_turns_notice_show(pr_turns *t, uint32_t now_ms, char *out, size_t cap);

#endif
