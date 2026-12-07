#include "elsewhere.h"

#include <string.h>

#include "json.h"
#include "pairing.h"

/* The line is a Channel name from the Radio's list, a Talker's name and the words as cut. */
_Static_assert(PR_CHANNEL_NAME_MAX + 4 + PR_ELSEWHERE_NAME_MAX + 2 + PR_ELSEWHERE_WORDS_MAX + 1 <=
                   PR_ELSEWHERE_LINE_MAX,
               "the line buffer must hold the longest Channel name, Talker name and words");

#define ELLIPSIS "\xE2\x80\xA6" /* U+2026 HORIZONTAL ELLIPSIS */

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
static bool member_quiet(pr_json obj, const char *key, bool *out) {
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
    if (!member_string(root, "event", event, sizeof event)) return -1;
    if (strcmp(event, "turn") == 0) {
        out->event = PR_ELSEWHERE_TURN;
    } else if (strcmp(event, "transcript") == 0) {
        out->event = PR_ELSEWHERE_TRANSCRIPT;
        if (!pr_json_member(root, "at", &v) || !pr_json_int(v, &out->at) || out->at <= 0) return -1;
        if (pr_json_member(root, "text", &v) && !pr_json_string(v, out->text, sizeof out->text)) return -1;
    } else {
        return -1;
    }
    return member_quiet(root, "quiet", &out->quiet) ? 0 : -1;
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
 * cut in two; when even the "…" doesn't fit, the cut is empty. */
static void fit(const char *line, char *out, size_t cap) {
    size_t n = strlen(line);
    if (n + 1 <= cap) {
        memcpy(out, line, n + 1);
        return;
    }
    size_t room = cap > 4 ? cap - 4 : 0; /* "…" and the NUL */
    while (room > 0 && ((unsigned char)line[room] & 0xC0) == 0x80) room--; /* not mid-character */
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

unsigned pr_elsewhere_apply(pr_elsewhere_line *l, const pr_elsewhere *msg, const char *channel_name,
                            bool private_channel, unsigned channel, pr_state state, uint32_t now_ms) {
    if (!channel_name || !channel_name[0]) return 0; /* not on the Radio's list: nothing to show */
    char built[PR_ELSEWHERE_LINE_MAX];
    size_t n = 0;
    built[0] = '\0';
    n = put(built, n, sizeof built, channel_name);
    n = put(built, n, sizeof built, " \xC2\xB7 "); /* U+00B7 MIDDLE DOT */
    n = put(built, n, sizeof built, msg->name);
    if (msg->event == PR_ELSEWHERE_TURN) {
        put(built, n, sizeof built, " is talking");
    } else if (private_channel || !msg->text[0]) {
        put(built, n, sizeof built, " spoke"); /* a Private Turn never shows words */
    } else {
        char words[PR_ELSEWHERE_WORDS_MAX];
        cut_chars(msg->text, PR_ELSEWHERE_WORDS_CHARS, words);
        n = put(built, n, sizeof built, ": ");
        put(built, n, sizeof built, words);
    }

    l->up = true;
    l->channel = channel;
    l->at = now_ms;
    memcpy(l->turn, msg->turn, sizeof l->turn);
    memcpy(l->line, built, strlen(built) + 1);

    unsigned acts = PR_ELSEWHERE_ACT_LINE;
    if (!msg->quiet && state == PR_READY) acts |= PR_ELSEWHERE_ACT_TONE;
    return acts;
}

bool pr_elsewhere_line_show(pr_elsewhere_line *l, unsigned channel, uint32_t now_ms, char *out, size_t cap) {
    if (!l->up || channel != l->channel || (uint32_t)(now_ms - l->at) >= PR_ELSEWHERE_LINE_MS) {
        l->up = false;
        l->line[0] = '\0';
        if (cap > 0) out[0] = '\0';
        return false;
    }
    if (cap > 0) fit(l->line, out, cap);
    return true;
}
