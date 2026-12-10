#include "elsewhere.h"

#include <string.h>

#include "json.h"
#include "pairing.h"

/* The line is a Channel name from the Radio's list, a Talker's name and the words as cut. */
_Static_assert(PR_CHANNEL_NAME_MAX + 4 + PR_ELSEWHERE_NAME_MAX + 2 + PR_ELSEWHERE_WORDS_MAX + 1 <=
                   PR_ELSEWHERE_LINE_MAX,
               "the line buffer must hold the longest Channel name, Talker name and words");

#define ELLIPSIS "\xE2\x80\xA6" /* U+2026 HORIZONTAL ELLIPSIS */
#define SEPARATOR " \xC2\xB7 "     /* U+00B7 MIDDLE DOT, with a space each side */

/* Each control character in s becomes a space, in place, for a one-line screen: C0 (below 0x20),
 * DEL, and C1 (U+0080 to U+009F, which UTF-8 writes as C2 80 to C2 9F). */
void pr_elsewhere_one_line(char *s) {
    char *w = s;
    for (const char *r = s; *r;) {
        unsigned char c = (unsigned char)*r;
        if (c < 0x20 || c == 0x7F) {
            *w++ = ' ';
            r++;
        } else if (c == 0xC2 && (unsigned char)r[1] >= 0x80 && (unsigned char)r[1] <= 0x9F) {
            *w++ = ' ';
            r += 2;
        } else {
            *w++ = *r++;
        }
    }
    *w = '\0';
}

/* ---- reading the message */

static bool is_hex(const char *s, size_t len) {
    if (strlen(s) != len) return false;
    for (const char *c = s; *c; c++) {
        bool ok = (*c >= '0' && *c <= '9') || (*c >= 'a' && *c <= 'f') || (*c >= 'A' && *c <= 'F');
        if (!ok) return false;
    }
    return true;
}

static bool member_string(pr_json obj, const char *key, char *out, size_t cap) {
    pr_json v;
    return pr_json_member(obj, key, &v) && pr_json_string(v, out, cap);
}

/* Absent is false. Present, it must be a boolean. */
static bool member_bool(pr_json obj, const char *key, bool *out) {
    pr_json v;
    *out = false;
    if (!pr_json_member(obj, key, &v)) return true;
    if (v.n == 4 && memcmp(v.p, "true", 4) == 0) {
        *out = true;
        return true;
    }
    return v.n == 5 && memcmp(v.p, "false", 5) == 0;
}

int pr_parse_elsewhere(const char *json, size_t len, pr_elsewhere *out) {
    pr_json root, v;
    char t[16], event[16];
    memset(out, 0, sizeof *out);
    if (!pr_json_parse(json, len, &root)) return -1;
    if (!member_string(root, "t", t, sizeof t) || strcmp(t, "elsewhere") != 0) return -1;
    if (!member_string(root, "ref", out->ref, sizeof out->ref) || !is_hex(out->ref, PR_ELSEWHERE_REF_LEN)) return -1;
    if (!member_string(root, "turn", out->turn, sizeof out->turn) || !is_hex(out->turn, PR_ELSEWHERE_TURN_LEN)) return -1;
    if (!member_string(root, "name", out->name, sizeof out->name) || !out->name[0]) return -1;
    pr_elsewhere_one_line(out->name);
    if (!member_string(root, "event", event, sizeof event)) return -1;
    if (strcmp(event, "turn") == 0) {
        out->event = PR_ELSEWHERE_TURN;
    } else if (strcmp(event, "transcript") == 0) {
        out->event = PR_ELSEWHERE_TRANSCRIPT;
        if (!pr_json_member(root, "at", &v) || !pr_json_int(v, &out->at) || out->at <= 0) return -1;
        if (pr_json_member(root, "text", &v)) {
            /* Cut while reading, with room left for the "…": long words are cut, not refused. */
            bool cut;
            if (!pr_json_string_cut(v, out->text, sizeof out->text - 3, PR_ELSEWHERE_WORDS_CHARS, &cut)) return -1;
            pr_elsewhere_one_line(out->text);
            if (cut) strcat(out->text, ELLIPSIS);
        }
    } else {
        return -1;
    }
    if (!member_bool(root, "note", &out->note)) return -1;
    if (out->event == PR_ELSEWHERE_TURN) out->note = false; /* a Note is never a turn */
    return member_bool(root, "quiet", &out->quiet) ? 0 : -1;
}

/* ---- the line */

/* How many bytes the character starting with c takes in UTF-8. A stray continuation byte or lead
 * byte is one byte, so a cut never runs away. */
static size_t utf8_bytes(unsigned char c) {
    if (c < 0x80) return 1;
    if ((c & 0xE0) == 0xC0) return 2;
    if ((c & 0xF0) == 0xE0) return 3;
    if ((c & 0xF8) == 0xF0) return 4;
    return 1;
}

/* The first chars characters of s into out, with "…" if s goes on, and a NUL. out is
 * PR_ELSEWHERE_WORDS_MAX bytes, which holds any cut of PR_ELSEWHERE_WORDS_CHARS characters. */
static void cut_chars(const char *s, size_t chars, char *out) {
    size_t n = 0, count = 0;
    while (s[n] && count < chars) {
        size_t k = utf8_bytes((unsigned char)s[n]), got = 0;
        while (got < k && s[n + got]) got++;
        n += got;
        count++;
    }
    memcpy(out, s, n);
    if (s[n]) {
        memcpy(out + n, ELLIPSIS, 3);
        n += 3;
    }
    out[n] = '\0';
}

/* Appends s to the line being built, cutting at the line buffer's end. */
static size_t put(char *out, size_t n, size_t cap, const char *s) {
    size_t len = strlen(s);
    if (len > cap - 1 - n) len = cap - 1 - n;
    memcpy(out + n, s, len);
    out[n + len] = '\0';
    return n + len;
}

/* Copies line into out, cut to cap bytes, with "…" where the screen cuts it. A character is never
 * cut in two, nor is the cut left on a space or the separator's dot; when even the "…" doesn't
 * fit, the cut is empty. */
void pr_elsewhere_fit(const char *line, char *out, size_t cap) {
    size_t n = strlen(line);
    if (n + 1 <= cap) {
        memcpy(out, line, n + 1);
        return;
    }
    size_t room = cap > 4 ? cap - 4 : 0; /* "…" and the NUL */
    while (room > 0 && ((unsigned char)line[room] & 0xC0) == 0x80) room--; /* not mid-character */
    for (;;) { /* not "family ·…" or "family …" */
        if (room > 0 && line[room - 1] == ' ') room--;
        else if (room > 1 && memcmp(line + room - 2, "\xC2\xB7", 2) == 0) room -= 2;
        else break;
    }
    memcpy(out, line, room);
    if (cap >= 4) {
        memcpy(out + room, ELLIPSIS, 3);
        room += 3;
    }
    out[room] = '\0';
}

void pr_elsewhere_line_init(pr_elsewhere_line *l) {
    memset(l, 0, sizeof *l);
}

void pr_elsewhere_line_clear(pr_elsewhere_line *l) {
    l->up = false;
    l->line[0] = '\0';
}

/* Whether the line is still up for the Radio's own Channel at now_ms, taking it down if not. */
static bool still_up(pr_elsewhere_line *l, const char *channel, uint32_t now_ms) {
    if (l->up && strcmp(channel ? channel : "", l->channel) == 0 && (uint32_t)(now_ms - l->at) < PR_ELSEWHERE_LINE_MS)
        return true;
    pr_elsewhere_line_clear(l);
    return false;
}

/* Whether msg's line goes up over the line there now (#528). A turn is happening now, so it always
 * does. A transcript replaces the line for its own Turn, or another Turn's words that ended no
 * later, but never another Turn's turn line, which is newer than any words that come late. */
static bool goes_up(pr_elsewhere_line *l, const pr_elsewhere *msg, const char *channel, uint32_t now_ms) {
    if (msg->event == PR_ELSEWHERE_TURN || !still_up(l, channel, now_ms)) return true;
    if (strcmp(l->turn, msg->turn) == 0) return true;
    return l->transcript && msg->at >= l->ended;
}

unsigned pr_elsewhere_apply(pr_elsewhere_line *l, const pr_elsewhere *msg, const char *channel_name,
                            bool private_channel, const char *channel, pr_state state, uint32_t now_ms) {
    if (!channel_name || !channel_name[0]) return 0; /* not on the Radio's list: nothing to show */
    if (!channel) channel = "";
    if (!goes_up(l, msg, channel, now_ms)) return 0;
    char built[PR_ELSEWHERE_LINE_MAX];
    size_t n = 0;
    built[0] = '\0';
    n = put(built, n, sizeof built, channel_name);
    n = put(built, n, sizeof built, SEPARATOR);
    n = put(built, n, sizeof built, msg->name);
    if (msg->event == PR_ELSEWHERE_TURN) {
        put(built, n, sizeof built, " is talking");
    } else if (private_channel || !msg->text[0]) {
        put(built, n, sizeof built, msg->note ? " wrote" : " spoke"); /* a Private Turn never shows words */
    } else {
        char words[PR_ELSEWHERE_WORDS_MAX];
        cut_chars(msg->text, PR_ELSEWHERE_WORDS_CHARS, words);
        n = put(built, n, sizeof built, ": ");
        put(built, n, sizeof built, words);
    }

    pr_elsewhere_one_line(built); /* the Channel name too, and a pr_elsewhere the caller filled itself */

    l->up = true;
    size_t ref = strlen(channel);
    if (ref >= sizeof l->channel) ref = sizeof l->channel - 1; /* longer than a ref: never matches again */
    memcpy(l->channel, channel, ref);
    l->channel[ref] = '\0';
    l->at = now_ms;
    memcpy(l->turn, msg->turn, sizeof l->turn);
    l->transcript = msg->event == PR_ELSEWHERE_TRANSCRIPT;
    l->ended = l->transcript ? msg->at : 0;
    memcpy(l->line, built, strlen(built) + 1);

    unsigned acts = PR_ELSEWHERE_ACT_LINE;
    if (!msg->quiet && state == PR_READY) acts |= PR_ELSEWHERE_ACT_TONE;
    return acts;
}

bool pr_elsewhere_line_show(pr_elsewhere_line *l, const char *channel, uint32_t now_ms, char *out, size_t cap) {
    if (cap == 0) {
        still_up(l, channel, now_ms);
        return false;
    }
    out[0] = '\0';
    if (!still_up(l, channel, now_ms)) return false;
    pr_elsewhere_fit(l->line, out, cap);
    return out[0] != '\0';
}
