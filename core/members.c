#include "members.h"

#include <stdio.h>
#include <string.h>

#include "json.h"

#define SEPARATOR " \xC2\xB7 " /* U+00B7 MIDDLE DOT, with a space each side */

void pr_members_init(pr_members *m) {
    memset(m, 0, sizeof *m);
}

/* ---- reading */

/* `t` is want. */
static bool is_type(pr_json root, const char *want) {
    pr_json v;
    char t[16];
    return pr_json_member(root, "t", &v) && pr_json_string(v, t, sizeof t) && strcmp(t, want) == 0;
}

/* A sender id: a whole number from 0 to 65535. */
static bool sender_id(pr_json obj, const char *key, uint16_t *out) {
    pr_json v;
    int64_t n;
    if (!pr_json_member(obj, key, &v) || !pr_json_int(v, &n) || n < 0 || n > UINT16_MAX) return false;
    *out = (uint16_t)n;
    return true;
}

/* A boolean, which must be there. */
static bool boolean(pr_json obj, const char *key, bool *out) {
    pr_json v;
    if (!pr_json_member(obj, key, &v)) return false;
    if (v.n == 4 && memcmp(v.p, "true", 4) == 0) *out = true;
    else if (v.n == 5 && memcmp(v.p, "false", 5) == 0) *out = false;
    else return false;
    return true;
}

/* A Member's name: a string, not empty, on one line. */
static bool member_name(pr_json obj, char *out) {
    pr_json v;
    if (!pr_json_member(obj, "name", &v) || !pr_json_string(v, out, PR_MEMBER_NAME_MAX + 1) || !out[0]) return false;
    pr_elsewhere_one_line(out);
    return true;
}

static pr_member *find(pr_members *m, uint16_t who) {
    for (size_t i = 0; i < m->count; i++)
        if (m->list[i].id == who) return &m->list[i];
    return NULL;
}

const pr_member *pr_members_find(const pr_members *m, uint16_t who) {
    return find((pr_members *)m, who);
}

int pr_members_joined(pr_members *m, const char *json, size_t len) {
    pr_json root, list, entry;
    uint16_t you;
    if (!pr_json_parse(json, len, &root) || !is_type(root, "joined")) return -1;
    if (!sender_id(root, "you", &you)) return -1;
    if (!pr_json_member(root, "members", &list) || list.n == 0 || list.p[0] != '[') return -1;

    pr_members_init(m);
    m->joined = true;
    m->you = you;
    for (size_t i = 0; m->count < PR_MEMBERS_MAX && pr_json_index(list, i, &entry); i++) {
        pr_member *e = &m->list[m->count];
        bool open;
        if (!sender_id(entry, "id", &e->id) || find(m, e->id) || !member_name(entry, e->name)) {
            memset(e, 0, sizeof *e);
            continue;
        }
        e->open = boolean(entry, "open", &open) && open;
        m->count++;
    }
    return 0;
}

int pr_members_member(pr_members *m, const char *json, size_t len) {
    pr_json root;
    uint16_t id;
    bool present;
    char name[PR_MEMBER_NAME_MAX + 1];
    if (!pr_json_parse(json, len, &root) || !is_type(root, "member")) return -1;
    if (!sender_id(root, "id", &id) || !member_name(root, name) || !boolean(root, "present", &present)) return -1;

    pr_member *e = find(m, id);
    if (!present) {
        if (e) {
            size_t i = (size_t)(e - m->list);
            memmove(e, e + 1, (m->count - i - 1) * sizeof *e);
            m->count--;
            memset(&m->list[m->count], 0, sizeof m->list[0]);
        }
        return 0;
    }
    if (!e) {
        if (m->count == PR_MEMBERS_MAX) return 0; /* left out, as in `joined` */
        e = &m->list[m->count++];
        e->id = id;
    }
    memcpy(e->name, name, sizeof e->name);
    e->open = false; /* a Member that comes on the Channel is never open yet */
    return 0;
}

int pr_parse_open(const char *json, size_t len, pr_open_msg *out) {
    pr_json root;
    memset(out, 0, sizeof *out);
    if (!pr_json_parse(json, len, &root) || !is_type(root, "open")) return -1;
    if (!sender_id(root, "who", &out->who) || !boolean(root, "on", &out->on)) return -1;
    return 0;
}

unsigned pr_members_apply_open(pr_members *m, const pr_open_msg *msg, uint32_t now_ms) {
    bool mine = m->joined && msg->who == m->you;
    unsigned acts = mine ? PR_MEMBERS_ACT_MINE : 0;
    pr_member *e = find(m, msg->who);
    if (!e || e->open == msg->on) return acts;
    e->open = msg->on;
    acts |= PR_MEMBERS_ACT_CHANGED;
    if (mine) return acts;
    m->notice_up = true;
    m->notice_on = msg->on;
    m->notice_at = now_ms;
    memcpy(m->notice_name, e->name, sizeof m->notice_name);
    return acts | PR_MEMBERS_ACT_NOTICE;
}

int pr_parse_end(const char *json, size_t len, pr_end_msg *out) {
    static const struct {
        const char *word;
        pr_end_reason reason;
    } reasons[] = {
        {"end", PR_END_END},   {"silence", PR_END_SILENCE}, {"limit", PR_END_LIMIT},
        {"left", PR_END_LEFT}, {"yield", PR_END_YIELD},
    };
    pr_json root, v;
    char reason[16];
    memset(out, 0, sizeof *out);
    if (!pr_json_parse(json, len, &root) || !is_type(root, "end")) return -1;
    if (!sender_id(root, "who", &out->who)) return -1;
    if (!pr_json_member(root, "reason", &v)) return -1;
    out->reason = PR_END_OTHER;
    if (!pr_json_string(v, reason, sizeof reason)) {
        /* A string too long for any reason known here is still a reason: an unknown one. */
        return v.n > 0 && v.p[0] == '"' ? 0 : -1;
    }
    for (size_t i = 0; i < sizeof reasons / sizeof reasons[0]; i++)
        if (strcmp(reason, reasons[i].word) == 0) out->reason = reasons[i].reason;
    return 0;
}

/* ---- the lines */

/* head followed by tail into out, cut to cap: head is cut first, so tail stays whole while there is
 * room for it and some of head; otherwise the whole is cut as the `elsewhere` line is. */
bool pr_members_fit(const char *head, const char *tail, char *out, size_t cap) {
    if (cap == 0) return false;
    char line[PR_MEMBERS_LINE_MAX];
    snprintf(line, sizeof line, "%s%s", head, tail);
    size_t t = strlen(tail);
    if (strlen(line) + 1 > cap && cap > t) {
        pr_elsewhere_fit(head, out, cap - t);
        if (out[0]) {
            strcat(out, tail);
            return true;
        }
    }
    pr_elsewhere_fit(line, out, cap);
    return out[0] != '\0';
}

bool pr_members_name_line(const pr_members *m, uint16_t who, char *out, size_t cap) {
    if (cap > 0) out[0] = '\0';
    const pr_member *e = pr_members_find(m, who);
    if (!e) return false;
    return pr_members_fit(e->name, e->open ? SEPARATOR "OPEN" : "", out, cap);
}

bool pr_members_ready_line(const pr_members *m, char *out, size_t cap) {
    if (cap > 0) out[0] = '\0';
    const pr_member *first = NULL, *second = NULL;
    size_t open = 0;
    for (size_t i = 0; i < m->count; i++) {
        const pr_member *e = &m->list[i];
        if (!e->open || (m->joined && e->id == m->you)) continue;
        if (open == 0) first = e;
        else if (open == 1) second = e;
        open++;
    }
    if (open == 0) return false;
    if (open == 1) return pr_members_fit(first->name, " is open", out, cap);
    char head[PR_MEMBERS_LINE_MAX];
    if (open == 2) {
        snprintf(head, sizeof head, "%s and %s", first->name, second->name);
        return pr_members_fit(head, " are open", out, cap);
    }
    char tail[48];
    snprintf(tail, sizeof tail, " and %zu more are open", open - 1);
    return pr_members_fit(first->name, tail, out, cap);
}

bool pr_members_notice_show(pr_members *m, uint32_t now_ms, char *out, size_t cap) {
    if (cap > 0) out[0] = '\0';
    if (m->notice_up && (uint32_t)(now_ms - m->notice_at) >= PR_MEMBERS_NOTICE_MS) m->notice_up = false;
    if (!m->notice_up) return false;
    return pr_members_fit(m->notice_name, m->notice_on ? " opened the Channel" : " closed the Channel", out, cap);
}
