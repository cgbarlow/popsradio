/* Who is on the Radio's Channel, and who of them is open (RFC 0012, docs/protocol.md "joined",
 * "member", "open", "end" and "Open Mode"; docs/client-behaviour.md "Open mode"). It reads the
 * service's `joined`, `member` and `open` into a small table of Members, reads `end` with its
 * reason, `yield` included, and makes the screen's lines for a Member that is open:
 *
 * - beside a Member's name, wherever the Radio lists who is on or who is talking: "Pop · OPEN";
 * - READY's line while another Member is open: "Pop is open";
 * - for 5 s after another Member goes open or stops: "Pop opened the Channel" or "Pop closed the
 *   Channel".
 *
 * This Radio's own `open` back is its receipt; the table records it, but the lines above are about
 * the other Members, since a Radio shows its own openness its own way (a red light or OPEN band).
 * What the Radio does with the receipt, and with `yield`, is core/open.h's.
 *
 * Pure: no allocation, no clock, no screen. The caller passes the time in milliseconds that may
 * wrap, and plays the open and closed chimes itself. */
#ifndef PR_MEMBERS_H
#define PR_MEMBERS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "elsewhere.h"

/* The service allows 10 Members on a Channel. Members past this many are left out of the table. */
#define PR_MEMBERS_MAX 16

/* A Member name is 32 characters, up to 4 bytes each, as the `elsewhere` line's Talker name. */
#define PR_MEMBER_NAME_MAX PR_ELSEWHERE_NAME_MAX

/* How long "Pop opened the Channel" stays up. */
#define PR_MEMBERS_NOTICE_MS 5000u

/* The longest line before the screen cuts it: a name and the most words around it. */
#define PR_MEMBERS_LINE_MAX (2 * PR_MEMBER_NAME_MAX + 64)

typedef struct {
    uint16_t id;                        /* the Member's sender id */
    char name[PR_MEMBER_NAME_MAX + 1];  /* one line: control characters are spaces */
    bool open;                          /* it is open now */
} pr_member;

typedef struct {
    bool joined;                        /* a `joined` has been read since init */
    uint16_t you;                       /* this Radio's own sender id, from `joined` */
    size_t count;
    pr_member list[PR_MEMBERS_MAX];     /* in the order the service listed them, then as they came */

    /* The 5 s line. */
    bool notice_up;
    bool notice_on;                     /* "opened", or "closed" */
    uint32_t notice_at;                 /* when it went up, in the caller's milliseconds */
    char notice_name[PR_MEMBER_NAME_MAX + 1];
} pr_members;

void pr_members_init(pr_members *m);

/* Reads a `t`:`joined` message into the table, in place of what was there, and takes the 5 s line
 * down. Returns 0, or -1 if it isn't one or `you` or `members` is missing or bad, in which case the
 * table is unchanged. An entry of `members` needs id (0 to 65535) and name (a string, not empty);
 * a bad entry, or a second one with the same id, is skipped. `open` counts only as `true`: absent,
 * or anything else, is not open. */
int pr_members_joined(pr_members *m, const char *json, size_t len);

/* Reads a `t`:`member` message: present `true` adds the Member, not open, as one that comes on the
 * Channel always is; `false` takes it off the table, so it is no longer open. Returns 0, or -1 if it
 * isn't one or a field is missing or bad. A Member already on the table is renamed, not added again. */
int pr_members_member(pr_members *m, const char *json, size_t len);

/* One `open` from the service. */
typedef struct {
    uint16_t who; /* the Member's sender id */
    bool on;      /* open now, or not */
} pr_open_msg;

/* Reads a `t`:`open` message from the service. Returns 0, or -1 if it isn't one, or who isn't a
 * sender id (0 to 65535), or on isn't a boolean. */
int pr_parse_open(const char *json, size_t len, pr_open_msg *out);

/* What pr_members_apply_open found. */
enum {
    PR_MEMBERS_ACT_CHANGED = 1 << 0, /* a Member's openness changed: redraw its name and READY's line */
    PR_MEMBERS_ACT_NOTICE = 1 << 1,  /* the 5 s line went up: draw it, and the chime if READY */
    PR_MEMBERS_ACT_MINE = 1 << 2,    /* it was this Radio's own: its receipt, for core/open.h */
};

/* Records msg in the table at now_ms. A Member not on the table is ignored, since there is no name
 * to show, unless it is this Radio's own. One already as msg says changes nothing. Another Member's
 * change puts up the 5 s line in place of any before it. */
unsigned pr_members_apply_open(pr_members *m, const pr_open_msg *msg, uint32_t now_ms);

/* Why a Turn ended, as `end` says. A reason this Radio doesn't know is PR_END_OTHER: the Turn has
 * still ended. */
typedef enum {
    PR_END_END,     /* the Talker sent `end` */
    PR_END_SILENCE, /* no Frames for a while */
    PR_END_LIMIT,   /* the Turn's time ran out */
    PR_END_LEFT,    /* the Talker went off the Channel */
    PR_END_YIELD,   /* an open Turn gave way to a pressed button */
    PR_END_OTHER,
} pr_end_reason;

typedef struct {
    uint16_t who;          /* the Talker's sender id */
    pr_end_reason reason;
} pr_end_msg;

/* Reads a `t`:`end` message from the service. Returns 0, or -1 if it isn't one, or who isn't a
 * sender id, or reason isn't a string. */
int pr_parse_end(const char *json, size_t len, pr_end_msg *out);

/* The Member with sender id who, or NULL when it isn't on the table. */
const pr_member *pr_members_find(const pr_members *m, uint16_t who);

/* Writes who's name as the Radio lists it into out, "Pop · OPEN" while it is open and "Pop" when
 * not, cut to cap bytes with "…" as the `elsewhere` line is (pr_elsewhere_fit): the name is cut
 * first, so " · OPEN" stays while there is room for it. Returns false with out empty when who isn't
 * on the table or cap is too small to hold any of it. */
bool pr_members_name_line(const pr_members *m, uint16_t who, char *out, size_t cap);

/* Writes READY's line into out while another Member is open: "Pop is open", "Pop and Bob are
 * open", or "Pop and 2 more are open", naming them in the table's order, cut to cap as above.
 * Returns false with out empty when no other Member is open or cap is too small. */
bool pr_members_ready_line(const pr_members *m, char *out, size_t cap);

/* Writes head followed by tail into out, cut to cap bytes as the `elsewhere` line is: head is cut
 * first, so tail stays whole while there is room for it and some of head. Returns false with out
 * empty when cap is too small to hold any of it. core/turns.h makes its lines with it too. */
bool pr_members_fit(const char *head, const char *tail, char *out, size_t cap);

/* Writes the 5 s line into out, "Pop opened the Channel" or "Pop closed the Channel", cut to cap as
 * above, and says whether there is anything to draw. It goes 5 s after it went up. */
bool pr_members_notice_show(pr_members *m, uint32_t now_ms, char *out, size_t cap);

#endif
