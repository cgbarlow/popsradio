#include "note.h"

#include <string.h>

#include "json.h"

#define PENCIL "\xE2\x9C\x8E"   /* U+270E LOWER RIGHT PENCIL */
#define ELLIPSIS "\xE2\x80\xA6" /* U+2026 HORIZONTAL ELLIPSIS */

int pr_parse_note(const char *json, size_t len, pr_note *out) {
    pr_json root, v;
    char t[8];
    int64_t who;
    memset(out, 0, sizeof *out);
    if (!pr_json_parse(json, len, &root)) return -1;
    if (!pr_json_member(root, "t", &v) || !pr_json_string(v, t, sizeof t) || strcmp(t, "note") != 0) return -1;
    if (!pr_json_member(root, "who", &v) || !pr_json_int(v, &who) || who < 0 || who > UINT16_MAX) return -1;
    out->who = (uint16_t)who;
    if (!pr_json_member(root, "name", &v) || !pr_json_string(v, out->name, sizeof out->name) || !out->name[0])
        return -1;
    pr_elsewhere_one_line(out->name);
    /* Cut while reading, with room left for the "…": a long Note is cut, not refused. */
    bool cut;
    if (!pr_json_member(root, "text", &v) ||
        !pr_json_string_cut(v, out->text, sizeof out->text - 3, PR_NOTE_CHARS, &cut) || !out->text[0])
        return -1;
    pr_elsewhere_one_line(out->text);
    if (cut) strcat(out->text, ELLIPSIS);
    if (!pr_json_member(root, "at", &v) || !pr_json_int(v, &out->at) || out->at <= 0) return -1;
    return 0;
}

bool pr_note_line(const pr_note *note, char *out, size_t cap) {
    if (cap == 0) return false;
    char line[PR_NOTE_LINE_MAX];
    size_t n = 0;
    const char *parts[] = {PENCIL " ", note->name, ": ", note->text};
    for (size_t i = 0; i < sizeof parts / sizeof parts[0]; i++) {
        size_t k = strlen(parts[i]);
        if (k > sizeof line - 1 - n) k = sizeof line - 1 - n;
        memcpy(line + n, parts[i], k);
        n += k;
    }
    line[n] = '\0';
    pr_elsewhere_one_line(line); /* a pr_note the caller filled itself */
    pr_elsewhere_fit(line, out, cap);
    return out[0] != '\0';
}
