/* The `elsewhere` control message (RFC 0009, docs/protocol.md "Telling a Radio on its connection:
 * `elsewhere`"): a Turn on another Channel of this Radio's list, as the service tells a Radio that
 * stays on one Channel all day, the R1 and the puck. It is the one line such a Radio shows below its
 * own Channel's screen, and the notice tone it plays with it (docs/client-behaviour.md,
 * "Notifications"). No lookup: the message carries the Talker's name and the words.
 *
 * Pure: no allocation, no clock, no screen. The caller looks the Channel's name up in its Channel
 * list, says whether that Channel is Private and what its own Channel's state is, and passes the
 * time in milliseconds that may wrap. */
#ifndef PR_ELSEWHERE_H
#define PR_ELSEWHERE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pairing.h"
#include "ptt.h"

/* A Channel reference is 32 hex characters, and a Turn's id 16 (RFC 0009). */
#define PR_ELSEWHERE_REF_LEN 32
#define PR_ELSEWHERE_TURN_LEN 16

/* A Talker's name is a Member name: 32 characters, up to 4 bytes each. */
#define PR_ELSEWHERE_NAME_MAX 128

/* The RFC's cut for words: 200 characters, and "…" where they go on beyond that. */
#define PR_ELSEWHERE_WORDS_CHARS 200
#define PR_ELSEWHERE_WORDS_MAX (PR_ELSEWHERE_WORDS_CHARS * 4 + 4)

/* A Transcript's words as kept: cut to 200 characters while they are read, however long the
 * message's are (a Turn may last 60 s), with "…" where they went on. */
#define PR_ELSEWHERE_TEXT_MAX PR_ELSEWHERE_WORDS_MAX

/* The line goes when the person changes Channel, or this long after it went up. */
#define PR_ELSEWHERE_LINE_MS 600000u /* 10 minutes */

/* A Channel name is 64 bytes of UTF-8 today, and the line is built from one, a name and the words. */
#define PR_ELSEWHERE_LINE_MAX 1024

typedef enum { PR_ELSEWHERE_TURN, PR_ELSEWHERE_TRANSCRIPT } pr_elsewhere_event;

/* One `elsewhere` message. */
typedef struct {
    char ref[PR_ELSEWHERE_REF_LEN + 1];   /* the other Channel, as the Channel list has it */
    pr_elsewhere_event event;
    char turn[PR_ELSEWHERE_TURN_LEN + 1]; /* the Turn's id, as the push payload has it */
    char name[PR_ELSEWHERE_NAME_MAX + 1]; /* the Talker's name, as `talking` has it */
    int64_t at;                           /* transcript only: when the Turn ended, ms since 1970 */
    char text[PR_ELSEWHERE_TEXT_MAX];     /* transcript only: the words as cut, or empty for none */
    bool quiet;                           /* a quiet update: no tone */
    bool note;                            /* transcript only: a Note (RFC 0011), so turn is its id */
} pr_elsewhere;

/* Reads an `t`:`elsewhere` message. Returns 0, or -1 if it isn't one or a needed field is missing
 * or bad, in which case the caller ignores the message. A `turn` needs ref (32 hex), event, turn (16
 * hex) and name; a `transcript` also needs at, and may carry text. quiet and note are absent or a
 * boolean, and note counts only on a `transcript`.
 * Words longer than 200 characters are cut, never refused. For a one-line screen, each control
 * character in name and text (C0, DEL and C1) becomes a space. */
int pr_parse_elsewhere(const char *json, size_t len, pr_elsewhere *out);

/* The one line the Radio shows, and what it should do with it. */
typedef struct {
    bool up;                        /* a line is showing */
    char channel[PR_REF_MAX + 1];   /* the Radio's own Channel's ref when it went up */
    uint32_t at;                    /* when it went up, in the caller's milliseconds */
    char turn[PR_ELSEWHERE_TURN_LEN + 1]; /* whose Turn the line tells of */
    bool transcript;                /* it tells of the Turn's words, not that it is happening */
    int64_t ended;                  /* for a transcript line, when its Turn ended (the message's at) */
    char line[PR_ELSEWHERE_LINE_MAX];     /* the words, before the screen cuts them */
} pr_elsewhere_line;

void pr_elsewhere_line_init(pr_elsewhere_line *l);

/* Takes the line down. The caller calls it whenever the person changes Channel, whether or not the
 * screen is drawn between, so going to another Channel and back never brings an old line back. */
void pr_elsewhere_line_clear(pr_elsewhere_line *l);

/* Carry out the actions in ascending bit order. */
enum {
    PR_ELSEWHERE_ACT_LINE = 1 << 0, /* the line changed: draw it */
    PR_ELSEWHERE_ACT_TONE = 1 << 1, /* play the notice tone (core/sounds.h) */
};

/* Puts up the line for msg, given the Channel's name from the Radio's list (empty or NULL when the
 * ref isn't on the list, which shows nothing and does nothing), whether that Channel is Private,
 * the ref of the Radio's own Channel, its state, and the time. Private turns never show words. A
 * Note's words read as a Transcript's, "family · Bob: On my way", and with none it is "Bob wrote".
 *
 * One line, the newest, whatever the Channel. A `turn` always goes up: it is happening now. A
 * `transcript` goes up when the line is down, when the line is for the same Turn (it replaces the
 * `turn` line), or when the line is another Turn's words that ended no later; it never replaces
 * another Turn's `turn` line, so late words don't cover a Turn that is newer. A message that
 * doesn't go up returns 0: no line, no tone. The tone plays only when the message isn't quiet and
 * the Radio's own Channel is READY. */
unsigned pr_elsewhere_apply(pr_elsewhere_line *l, const pr_elsewhere *msg, const char *channel_name,
                            bool private_channel, const char *channel, pr_state state, uint32_t now_ms);

/* Writes the line to show now into out, cut to cap bytes with "…" where the screen cuts it (never
 * leaving the " · " hanging), and says whether there is anything to draw: false with out empty when
 * no line is up or cap is too small to hold any of it. The line goes once the Radio's own Channel
 * (by ref) isn't the one it went up on, or ten minutes have passed. */
bool pr_elsewhere_line_show(pr_elsewhere_line *l, const char *channel, uint32_t now_ms, char *out, size_t cap);

/* Each control character in s becomes a space, in place, for a one-line screen: C0, DEL and C1. */
void pr_elsewhere_one_line(char *s);

/* Copies line into out, cut to cap bytes with "…" where the screen cuts it, as the line is shown: a
 * character is never cut in two, nor is the cut left on a space or the " · " separator's dot. When
 * even the "…" doesn't fit, out is empty. cap is at least 1. core/note.h cuts a Note's line so too. */
void pr_elsewhere_fit(const char *line, char *out, size_t cap);

#endif
