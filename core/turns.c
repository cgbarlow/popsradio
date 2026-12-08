#include "turns.h"

#include <stdio.h>
#include <string.h>

#include "json.h"

#define SEPARATOR " \xC2\xB7 " /* U+00B7 MIDDLE DOT, with a space each side */

void pr_turns_init(pr_turns *t) {
    memset(t, 0, sizeof *t);
}

/* ---- reading */

/* A sender id: a whole number from 0 to 65535. */
static bool sender_id(pr_json v, uint16_t *out) {
    int64_t n;
    if (!pr_json_int(v, &n) || n < 0 || n > UINT16_MAX) return false;
    *out = (uint16_t)n;
    return true;
}

static bool member_id(pr_json obj, const char *key, uint16_t *out) {
    pr_json v;
    return pr_json_member(obj, key, &v) && sender_id(v, out);
}

/* "line-up" is Line up; any other value, or none, is Break in. */
static bool is_line_up(pr_json obj, const char *key) {
    pr_json v;
    char mode[16];
    return pr_json_member(obj, key, &v) && pr_json_string(v, mode, sizeof mode) && strcmp(mode, "line-up") == 0;
}

/* The Turn now, from its Talker and its `limit`. */
static void start_turn(pr_turns *t, pr_json root, bool mine, uint16_t talker, uint32_t now_ms) {
    pr_json v;
    int64_t limit;
    t->turn = true;
    t->mine = mine;
    t->talker = talker;
    t->counting = pr_json_member(root, "limit", &v) && pr_json_int(v, &limit) && limit >= 0 &&
                  limit <= PR_TURNS_LIMIT_MAX_MS;
    t->ends_at = t->counting ? now_ms + (uint32_t)limit : 0;
    int64_t within;
    t->window = mine && pr_json_member(root, "within", &v) && pr_json_int(v, &within) && within >= 0 &&
                within <= PR_TURNS_LIMIT_MAX_MS;
    t->window_ends = t->window ? now_ms + (uint32_t)within : 0;
}

static void end_turn(pr_turns *t) {
    t->turn = false;
    t->mine = false;
    t->talker = 0;
    t->counting = false;
    t->ends_at = 0;
    t->window = false;
    t->window_ends = 0;
}

/* The Line from an array of sender ids, in place of what was there. */
static void read_line(pr_turns *t, pr_json list) {
    pr_json entry;
    t->waiting = 0;
    memset(t->line, 0, sizeof t->line);
    if (list.n == 0 || list.p[0] != '[') return;
    for (size_t i = 0; t->waiting < PR_TURNS_LINE_MAX && pr_json_index(list, i, &entry); i++)
        if (sender_id(entry, &t->line[t->waiting])) t->waiting++;
}

static unsigned read_joined(pr_turns *t, pr_json root, uint32_t now_ms) {
    pr_json v;
    uint16_t you, talker;
    if (!member_id(root, "you", &you)) return 0;
    pr_turns_init(t);
    t->joined = true;
    t->you = you;
    t->line_up = is_line_up(root, "turns");
    if (member_id(root, "talking", &talker)) start_turn(t, root, talker == you, talker, now_ms);
    if (t->line_up && pr_json_member(root, "line", &v)) read_line(t, v);
    return PR_TURNS_ACT_TURN | PR_TURNS_ACT_MODE | PR_TURNS_ACT_LINE;
}

unsigned pr_turns_read(pr_turns *t, const char *json, size_t len, uint32_t now_ms) {
    pr_json root, v;
    char type[16];
    uint16_t who;
    if (!pr_json_parse(json, len, &root) || !pr_json_member(root, "t", &v) || !pr_json_string(v, type, sizeof type))
        return 0;

    if (strcmp(type, "joined") == 0) return read_joined(t, root, now_ms);
    if (strcmp(type, "granted") == 0) {
        start_turn(t, root, true, t->you, now_ms);
        return PR_TURNS_ACT_TURN;
    }
    if (strcmp(type, "talking") == 0) {
        if (!member_id(root, "who", &who)) return 0;
        start_turn(t, root, false, who, now_ms);
        return PR_TURNS_ACT_TURN;
    }
    if (strcmp(type, "end") == 0) {
        end_turn(t);
        return PR_TURNS_ACT_TURN;
    }
    if (strcmp(type, "turns") == 0) {
        bool line_up = is_line_up(root, "mode");
        if (line_up == t->line_up) return 0;
        unsigned acts = PR_TURNS_ACT_MODE | PR_TURNS_ACT_NOTICE;
        t->line_up = line_up;
        if (!line_up && t->waiting) {
            t->waiting = 0;
            memset(t->line, 0, sizeof t->line);
            acts |= PR_TURNS_ACT_LINE;
        }
        t->notice_up = true;
        t->notice_at = now_ms;
        return acts;
    }
    if (strcmp(type, "line") == 0) {
        if (!pr_json_member(root, "order", &v) || v.n == 0 || v.p[0] != '[') return 0;
        read_line(t, v);
        return PR_TURNS_ACT_LINE;
    }
    return 0;
}

void pr_turns_link_down(pr_turns *t) {
    end_turn(t);
    t->waiting = 0;
    memset(t->line, 0, sizeof t->line);
}

/* ---- the countdown */

unsigned pr_turns_countdown(const pr_turns *t, uint32_t now_ms) {
    if (!t->turn || !t->counting) return 0;
    int32_t left = (int32_t)(t->ends_at - now_ms);
    if (left <= 0 || left > (int32_t)(PR_TURNS_COUNTDOWN_FROM * 1000u)) return 0;
    return ((unsigned)left + 999u) / 1000u;
}

bool pr_turns_left_line(const pr_turns *t, const pr_members *m, uint32_t now_ms, char *out, size_t cap) {
    if (cap > 0) out[0] = '\0';
    unsigned secs = pr_turns_countdown(t, now_ms);
    if (secs == 0 || t->mine) return false;
    char name[PR_MEMBERS_LINE_MAX], tail[32];
    if (!pr_members_name_line(m, t->talker, name, sizeof name)) return false;
    snprintf(tail, sizeof tail, SEPARATOR "%u s left", secs);
    return pr_members_fit(name, tail, out, cap);
}

/* ---- the Line */

unsigned pr_turns_place(const pr_turns *t) {
    if (!t->joined) return 0;
    for (size_t i = 0; i < t->waiting; i++)
        if (t->line[i] == t->you) return (unsigned)i + 1;
    return 0;
}

pr_event pr_turns_ptt_event(const pr_turns *t) {
    unsigned place = pr_turns_place(t);
    return place == 1 ? PR_EV_NEXT_IN_LINE : place ? PR_EV_IN_LINE : PR_EV_NOT_IN_LINE;
}

bool pr_turns_place_line(const pr_turns *t, char *out, size_t cap) {
    if (cap > 0) out[0] = '\0';
    unsigned place = pr_turns_place(t);
    if (place == 0 || cap == 0) return false;
    /* Cut from the end. */
    char line[64];
    if (place == 1) {
        snprintf(line, sizeof line, "You're next");
    } else {
        const char *suffix = place % 100 / 10 == 1 ? "th" : place % 10 == 1 ? "st" : place % 10 == 2 ? "nd"
                             : place % 10 == 3 ? "rd" : "th";
        snprintf(line, sizeof line, "You're %u%s in line", place, suffix);
    }
    pr_elsewhere_fit(line, out, cap);
    return out[0] != '\0';
}

/* The others in the Line with a name on the table, in order, up to max of them; how many in all. */
static size_t others(const pr_turns *t, const pr_members *m, const pr_member **out, size_t max) {
    size_t n = 0;
    for (size_t i = 0; i < t->waiting; i++) {
        if (t->joined && t->line[i] == t->you) continue;
        const pr_member *e = pr_members_find(m, t->line[i]);
        if (!e) continue;
        if (n < max) out[n] = e;
        n++;
    }
    return n;
}

bool pr_turns_next_line(const pr_turns *t, const pr_members *m, char *out, size_t cap) {
    if (cap > 0) out[0] = '\0';
    const pr_member *names[PR_TURNS_LINE_MAX];
    size_t n = others(t, m, names, PR_TURNS_LINE_MAX);
    if (n == 0 || cap == 0) return false;
    char line[6 + PR_TURNS_LINE_MAX * (PR_MEMBER_NAME_MAX + 2) + 1];
    size_t used = (size_t)snprintf(line, sizeof line, "Next: ");
    for (size_t i = 0; i < n; i++)
        used += (size_t)snprintf(line + used, sizeof line - used, "%s%s", i ? ", " : "", names[i]->name);
    pr_elsewhere_fit(line, out, cap);
    return out[0] != '\0';
}

bool pr_turns_waiting_line(const pr_turns *t, const pr_members *m, char *out, size_t cap) {
    if (cap > 0) out[0] = '\0';
    const pr_member *names[2];
    size_t n = others(t, m, names, 2);
    if (n == 0) return false;
    if (n == 1) return pr_members_fit(names[0]->name, " is waiting", out, cap);
    if (n == 2) {
        char head[2 * PR_MEMBER_NAME_MAX + 8];
        snprintf(head, sizeof head, "%s and %s", names[0]->name, names[1]->name);
        return pr_members_fit(head, " are waiting", out, cap);
    }
    char tail[48];
    snprintf(tail, sizeof tail, " and %zu more are waiting", n - 1);
    return pr_members_fit(names[0]->name, tail, out, cap);
}

bool pr_turns_notice_show(pr_turns *t, uint32_t now_ms, char *out, size_t cap) {
    if (cap > 0) out[0] = '\0';
    if (t->notice_up && (uint32_t)(now_ms - t->notice_at) >= PR_TURNS_NOTICE_MS) t->notice_up = false;
    if (!t->notice_up || cap == 0) return false;
    pr_elsewhere_fit(t->line_up ? "Taking turns is now Line up" : "Taking turns is now Break in", out, cap);
    return out[0] != '\0';
}

/* ---- your turn */

pr_event pr_turns_grant_event(const pr_turns *t) {
    return t->turn && t->mine && t->window ? PR_EV_YOUR_TURN : PR_EV_GRANTED;
}

unsigned pr_turns_window(const pr_turns *t, uint32_t now_ms) {
    if (!t->turn || !t->mine || !t->window) return 0;
    int32_t left = (int32_t)(t->window_ends - now_ms);
    if (left <= 0) return 0;
    return ((unsigned)left + 999u) / 1000u;
}

bool pr_turns_your_turn_line(const pr_turns *t, uint32_t now_ms, char *out, size_t cap) {
    if (cap > 0) out[0] = '\0';
    if (pr_turns_window(t, now_ms) == 0 || cap == 0) return false;
    pr_elsewhere_fit("Your turn: hold to talk", out, cap);
    return out[0] != '\0';
}

void pr_turns_missed(pr_turns *t, uint32_t now_ms) {
    t->missed_up = true;
    t->missed_at = now_ms;
}

bool pr_turns_missed_show(pr_turns *t, uint32_t now_ms, char *out, size_t cap) {
    if (cap > 0) out[0] = '\0';
    if (t->missed_up && (uint32_t)(now_ms - t->missed_at) >= PR_TURNS_NOTICE_MS) t->missed_up = false;
    if (!t->missed_up || cap == 0) return false;
    pr_elsewhere_fit("Missed your turn", out, cap);
    return out[0] != '\0';
}
