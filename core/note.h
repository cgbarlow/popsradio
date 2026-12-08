/* The `note` control message (RFC 0011, docs/protocol.md "note" and "Notes"): a Member's Note on the
 * Radio's own Channel, as the service sends it to every Member there, the sender included. A Radio
 * that shows Notes but sends none, the puck, shows it as one line, "✎ Bob: On my way"
 * (docs/client-behaviour.md, "Notes"). A Note on another Channel comes as `elsewhere` with `note`
 * (core/elsewhere.h).
 *
 * Pure: no allocation, no clock, no screen. Whether to play the notice tone is the caller's: once,
 * when the Radio is READY and who isn't its own sender id. */
#ifndef PR_NOTE_H
#define PR_NOTE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "elsewhere.h"

/* A Note is at most 500 characters. More than that is cut while it is read, with "…". */
#define PR_NOTE_CHARS 500
#define PR_NOTE_TEXT_MAX (PR_NOTE_CHARS * 4 + 4)

/* The line: "✎ ", the sender's name, ": " and the text. */
#define PR_NOTE_LINE_MAX (4 + PR_ELSEWHERE_NAME_MAX + 2 + PR_NOTE_TEXT_MAX)

/* One `note` message. */
typedef struct {
    uint16_t who;                         /* the sender's sender id */
    char name[PR_ELSEWHERE_NAME_MAX + 1]; /* the sender's name at the time */
    char text[PR_NOTE_TEXT_MAX];          /* the words, never empty */
    int64_t at;                           /* when the service got it, ms since 1970 */
} pr_note;

/* Reads a `t`:`note` message. Returns 0, or -1 if it isn't one or a field is missing or bad, in
 * which case the caller ignores the message. It needs who (a sender id, 0 to 65535), name and text
 * (strings, not empty) and at (above 0). Text over 500 characters is cut, never refused. For a
 * one-line screen, each control character in name and text (C0, DEL and C1) becomes a space. */
int pr_parse_note(const char *json, size_t len, pr_note *out);

/* Writes the Note's line into out, "✎ Bob: On my way", cut to cap bytes with "…" as the `elsewhere`
 * line is (pr_elsewhere_fit), and says whether there is anything to draw: false with out empty when
 * cap is too small to hold any of it. */
bool pr_note_line(const pr_note *note, char *out, size_t cap);

#endif
