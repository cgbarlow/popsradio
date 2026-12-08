/* Host tests for core/members: who is on the Channel and who is open (RFC 0012), and `end`'s
 * reason: make -C core test */
#include <assert.h>
#include <stdio.h>
#include <string.h>

#include "members.h"

#define DOT "\xC2\xB7"          /* U+00B7 MIDDLE DOT */
#define ELLIPSIS "\xE2\x80\xA6" /* U+2026 HORIZONTAL ELLIPSIS */

/* This Radio is 1, Pop is 3 and Bob is 4. */
static const char JOINED[] =
    "{\"t\":\"joined\",\"v\":1,\"you\":1,\"members\":[{\"id\":1,\"name\":\"Ann\"},"
    "{\"id\":3,\"name\":\"Pop\",\"open\":true},{\"id\":4,\"name\":\"Bob\"}],\"talking\":null,\"private\":false}";

static int feed(pr_members *m, const char *json) {
    return pr_members_joined(m, json, strlen(json));
}

static pr_members joined(const char *json) {
    pr_members m;
    pr_members_init(&m);
    assert(feed(&m, json) == 0);
    return m;
}

static unsigned open_msg(pr_members *m, const char *json, uint32_t now) {
    pr_open_msg o;
    assert(pr_parse_open(json, strlen(json), &o) == 0);
    return pr_members_apply_open(m, &o, now);
}

static const char *name_line(const pr_members *m, uint16_t who, size_t cap) {
    static char out[PR_MEMBERS_LINE_MAX];
    out[0] = '\0'; /* a cap of 0 writes nothing */
    bool up = pr_members_name_line(m, who, out, cap);
    assert(up == (out[0] != '\0'));
    return out;
}

static const char *ready_line(const pr_members *m, size_t cap) {
    static char out[PR_MEMBERS_LINE_MAX];
    out[0] = '\0'; /* a cap of 0 writes nothing */
    bool up = pr_members_ready_line(m, out, cap);
    assert(up == (out[0] != '\0'));
    return out;
}

static const char *notice(pr_members *m, uint32_t now, size_t cap) {
    static char out[PR_MEMBERS_LINE_MAX];
    out[0] = '\0'; /* a cap of 0 writes nothing */
    bool up = pr_members_notice_show(m, now, out, cap);
    assert(up == (out[0] != '\0'));
    return out;
}

/* ---- `joined` */

static void test_joined_with_open(void) {
    pr_members m = joined(JOINED);
    assert(m.joined && m.you == 1 && m.count == 3);
    assert(!pr_members_find(&m, 1)->open);
    assert(pr_members_find(&m, 3)->open);
    assert(!pr_members_find(&m, 4)->open);
    assert(pr_members_find(&m, 2) == NULL);
    assert(strcmp(name_line(&m, 3, 64), "Pop " DOT " OPEN") == 0);
    assert(strcmp(name_line(&m, 4, 64), "Bob") == 0);
    assert(strcmp(name_line(&m, 2, 64), "") == 0);
    assert(strcmp(ready_line(&m, 64), "Pop is open") == 0);
    assert(strcmp(notice(&m, 0, 64), "") == 0); /* joining shows no 5 s line */
}

static void test_joined_without_open(void) {
    /* The protocol's example, from before RFC 0012: nobody is open. */
    pr_members m = joined("{\"t\":\"joined\",\"v\":1,\"you\":3,\"members\":[{\"id\":1,\"name\":\"Alice\"},"
                          "{\"id\":3,\"name\":\"Bob\"}],\"talking\":null,\"private\":false}");
    assert(m.you == 3 && m.count == 2);
    assert(!pr_members_find(&m, 1)->open && !pr_members_find(&m, 3)->open);
    assert(strcmp(name_line(&m, 1, 64), "Alice") == 0);
    assert(strcmp(ready_line(&m, 64), "") == 0);

    /* `open` counts only as true. */
    m = joined("{\"t\":\"joined\",\"you\":1,\"members\":[{\"id\":2,\"name\":\"A\",\"open\":false},"
               "{\"id\":3,\"name\":\"B\",\"open\":1},{\"id\":4,\"name\":\"C\",\"open\":\"true\"}]}");
    assert(m.count == 3);
    for (size_t i = 0; i < m.count; i++) assert(!m.list[i].open);
}

static void test_joined_skips_bad_entries_and_replaces_the_table(void) {
    pr_members m = joined(JOINED);
    open_msg(&m, "{\"t\":\"open\",\"who\":4,\"on\":true}", 0);
    assert(feed(&m, "{\"t\":\"joined\",\"you\":7,\"members\":[{\"id\":7,\"name\":\"Me\"},{\"id\":-1,\"name\":\"X\"},"
                    "{\"id\":70000,\"name\":\"X\"},{\"id\":8},{\"id\":9,\"name\":\"\"},{\"name\":\"X\"},5,"
                    "{\"id\":7,\"name\":\"Again\"},{\"id\":10,\"name\":\"Ten\\nLine\",\"open\":true}]}") == 0);
    assert(m.you == 7 && m.count == 2);
    assert(strcmp(pr_members_find(&m, 7)->name, "Me") == 0);
    assert(strcmp(pr_members_find(&m, 10)->name, "Ten Line") == 0); /* one line */
    assert(pr_members_find(&m, 3) == NULL);
    assert(strcmp(notice(&m, 1, 64), "") == 0); /* the old line went with the old table */
    assert(strcmp(ready_line(&m, 64), "Ten Line is open") == 0);
}

static void test_joined_refuses_a_broken_one(void) {
    static const char *const bad[] = {
        "", "[]", "{}", "{\"t\":\"joined\"",
        "{\"t\":\"member\",\"you\":1,\"members\":[]}",
        "{\"t\":\"joined\",\"members\":[]}",
        "{\"t\":\"joined\",\"you\":1}",
        "{\"t\":\"joined\",\"you\":1,\"members\":{}}",
        "{\"t\":\"joined\",\"you\":-1,\"members\":[]}",
        "{\"t\":\"joined\",\"you\":65536,\"members\":[]}",
    };
    pr_members m = joined(JOINED);
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) assert(feed(&m, bad[i]) == -1);
    /* Every cut-short message is refused, and reads nothing past its length. */
    for (size_t n = 0; n < strlen(JOINED); n++) assert(pr_members_joined(&m, JOINED, n) == -1);
    assert(m.count == 3 && m.you == 1); /* unchanged */
}

static void test_joined_keeps_at_most_the_table(void) {
    char json[4096] = "{\"t\":\"joined\",\"you\":0,\"members\":[";
    for (int i = 0; i < PR_MEMBERS_MAX + 4; i++)
        snprintf(json + strlen(json), sizeof json - strlen(json), "%s{\"id\":%d,\"name\":\"M%d\"}", i ? "," : "", i, i);
    strcat(json, "]}");
    pr_members m = joined(json);
    assert(m.count == PR_MEMBERS_MAX);
}

/* ---- `member` */

static void test_member_comes_and_goes(void) {
    pr_members m = joined(JOINED);
    const char *on = "{\"t\":\"member\",\"id\":5,\"name\":\"Cat\",\"present\":true}";
    assert(pr_members_member(&m, on, strlen(on)) == 0);
    assert(m.count == 4 && !pr_members_find(&m, 5)->open);

    /* Pop goes off, and so is no longer open. */
    const char *off = "{\"t\":\"member\",\"id\":3,\"name\":\"Pop\",\"present\":false}";
    assert(pr_members_member(&m, off, strlen(off)) == 0);
    assert(pr_members_find(&m, 3) == NULL && m.count == 3);
    assert(strcmp(ready_line(&m, 64), "") == 0);

    /* Back on, Pop is not open until it says so. */
    const char *back = "{\"t\":\"member\",\"id\":3,\"name\":\"Pop\",\"present\":true}";
    assert(pr_members_member(&m, back, strlen(back)) == 0);
    assert(!pr_members_find(&m, 3)->open);
    assert(pr_members_member(&m, back, strlen(back)) == 0); /* again: renamed, not added twice */
    assert(m.count == 4);

    static const char *const bad[] = {
        "{\"t\":\"member\",\"id\":3,\"name\":\"Pop\"}",
        "{\"t\":\"member\",\"id\":3,\"name\":\"Pop\",\"present\":1}",
        "{\"t\":\"member\",\"name\":\"Pop\",\"present\":true}",
        "{\"t\":\"member\",\"id\":3,\"present\":true}",
        "{\"t\":\"member\",\"id\":3,\"name\":\"\",\"present\":true}",
        "{\"t\":\"open\",\"id\":3,\"name\":\"Pop\",\"present\":true}",
    };
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) assert(pr_members_member(&m, bad[i], strlen(bad[i])) == -1);
    assert(m.count == 4);
}

/* ---- `open` */

static void test_parse_a_whole_open(void) {
    pr_open_msg o;
    const char *a = "{\"t\":\"open\",\"who\":3,\"on\":true}"; /* the protocol's example */
    assert(pr_parse_open(a, strlen(a), &o) == 0 && o.who == 3 && o.on);
    const char *b = "{\"on\":false,\"later\":[1],\"who\":65535,\"t\":\"open\"}";
    assert(pr_parse_open(b, strlen(b), &o) == 0 && o.who == 65535 && !o.on);
}

static void test_parse_refuses_a_broken_open(void) {
    static const char *const bad[] = {
        "", "not json", "{}", "[]",
        "{\"t\":\"open\",\"who\":3,\"on\":true",
        "{\"t\":\"opened\",\"who\":3,\"on\":true}",
        "{\"t\":\"open\",\"on\":true}",
        "{\"t\":\"open\",\"who\":3}",
        "{\"t\":\"open\",\"who\":-1,\"on\":true}",
        "{\"t\":\"open\",\"who\":65536,\"on\":true}",
        "{\"t\":\"open\",\"who\":3.5,\"on\":true}",
        "{\"t\":\"open\",\"who\":\"3\",\"on\":true}",
        "{\"t\":\"open\",\"who\":3,\"on\":1}",
        "{\"t\":\"open\",\"who\":3,\"on\":\"true\"}",
        "{\"t\":\"open\",\"who\":3,\"on\":null}",
    };
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) {
        pr_open_msg o;
        assert(pr_parse_open(bad[i], strlen(bad[i]), &o) == -1);
    }
}

static void test_open_and_close_show_for_5_s(void) {
    pr_members m = joined(JOINED);
    uint32_t t = 0xFFFFF000u; /* the clock wraps on the way */

    assert(open_msg(&m, "{\"t\":\"open\",\"who\":4,\"on\":true}", t) ==
           (PR_MEMBERS_ACT_CHANGED | PR_MEMBERS_ACT_NOTICE));
    assert(pr_members_find(&m, 4)->open);
    assert(strcmp(name_line(&m, 4, 64), "Bob " DOT " OPEN") == 0);
    assert(strcmp(notice(&m, t, 64), "Bob opened the Channel") == 0);
    assert(strcmp(notice(&m, t + PR_MEMBERS_NOTICE_MS - 1, 64), "Bob opened the Channel") == 0);
    assert(strcmp(notice(&m, t + PR_MEMBERS_NOTICE_MS, 64), "") == 0);
    assert(strcmp(notice(&m, t, 64), "") == 0); /* gone is gone */

    /* The same again changes nothing. */
    assert(open_msg(&m, "{\"t\":\"open\",\"who\":4,\"on\":true}", t + 6000) == 0);
    assert(strcmp(notice(&m, t + 6000, 64), "") == 0);

    t += 10000;
    assert(open_msg(&m, "{\"t\":\"open\",\"who\":3,\"on\":false}", t) ==
           (PR_MEMBERS_ACT_CHANGED | PR_MEMBERS_ACT_NOTICE));
    assert(strcmp(name_line(&m, 3, 64), "Pop") == 0);
    assert(strcmp(notice(&m, t + 10, 64), "Pop closed the Channel") == 0);

    /* A newer change replaces the line, and its 5 s start again. */
    assert(open_msg(&m, "{\"t\":\"open\",\"who\":3,\"on\":true}", t + 4000) != 0);
    assert(strcmp(notice(&m, t + 8000, 64), "Pop opened the Channel") == 0);
}

static void test_ready_line_names_who_is_open(void) {
    pr_members m = joined(JOINED);
    assert(strcmp(ready_line(&m, 64), "Pop is open") == 0);
    open_msg(&m, "{\"t\":\"open\",\"who\":4,\"on\":true}", 0);
    assert(strcmp(ready_line(&m, 64), "Pop and Bob are open") == 0);
    const char *cat = "{\"t\":\"member\",\"id\":5,\"name\":\"Cat\",\"present\":true}";
    pr_members_member(&m, cat, strlen(cat));
    open_msg(&m, "{\"t\":\"open\",\"who\":5,\"on\":true}", 0);
    assert(strcmp(ready_line(&m, 64), "Pop and 2 more are open") == 0);
    open_msg(&m, "{\"t\":\"open\",\"who\":3,\"on\":false}", 0);
    open_msg(&m, "{\"t\":\"open\",\"who\":4,\"on\":false}", 0);
    assert(strcmp(ready_line(&m, 64), "Cat is open") == 0);
    open_msg(&m, "{\"t\":\"open\",\"who\":5,\"on\":false}", 0);
    assert(strcmp(ready_line(&m, 64), "") == 0);
}

static void test_own_open_is_the_receipt(void) {
    pr_members m = joined(JOINED);
    assert(open_msg(&m, "{\"t\":\"open\",\"who\":1,\"on\":true}", 0) == (PR_MEMBERS_ACT_CHANGED | PR_MEMBERS_ACT_MINE));
    assert(pr_members_find(&m, 1)->open);
    assert(strcmp(notice(&m, 0, 64), "") == 0);          /* its own is shown its own way */
    assert(strcmp(ready_line(&m, 64), "Pop is open") == 0); /* and isn't on READY's line */
    assert(open_msg(&m, "{\"t\":\"open\",\"who\":1,\"on\":true}", 0) == PR_MEMBERS_ACT_MINE); /* a receipt still */

    /* A Radio not on its own list still gets its receipt. */
    pr_members bare;
    pr_members_init(&bare);
    assert(feed(&bare, "{\"t\":\"joined\",\"you\":9,\"members\":[]}") == 0);
    assert(open_msg(&bare, "{\"t\":\"open\",\"who\":9,\"on\":true}", 0) == PR_MEMBERS_ACT_MINE);
}

static void test_open_for_someone_not_on_the_table_is_ignored(void) {
    pr_members m = joined(JOINED);
    assert(open_msg(&m, "{\"t\":\"open\",\"who\":42,\"on\":true}", 0) == 0);
    assert(strcmp(notice(&m, 0, 64), "") == 0);

    /* Before any `joined`, nothing is this Radio's own either. */
    pr_members none;
    pr_members_init(&none);
    assert(open_msg(&none, "{\"t\":\"open\",\"who\":0,\"on\":true}", 0) == 0);
}

/* ---- a long name, cut to fit */

static void test_a_long_name_is_cut_to_fit(void) {
    /* 32 characters, the longest Member name. */
    pr_members m = joined("{\"t\":\"joined\",\"you\":1,\"members\":[{\"id\":2,"
                          "\"name\":\"Grandad Pop of the Kitchen Table\",\"open\":true}]}");
    assert(strcmp(name_line(&m, 2, 64), "Grandad Pop of the Kitchen Table " DOT " OPEN") == 0);

    /* The name is cut, never at a space, and " · OPEN" stays. */
    assert(strcmp(name_line(&m, 2, 24), "Grandad Pop" ELLIPSIS " " DOT " OPEN") == 0);
    assert(strlen(name_line(&m, 2, 24)) < 24);
    assert(strcmp(ready_line(&m, 24), "Grandad Pop" ELLIPSIS " is open") == 0);

    open_msg(&m, "{\"t\":\"open\",\"who\":2,\"on\":false}", 0);
    assert(strcmp(notice(&m, 1, 30), "Grandad" ELLIPSIS " closed the Channel") == 0);
    assert(strlen(notice(&m, 1, 30)) < 30);

    /* Every cap: fits, never splits a character, and is empty only when nothing fits. */
    for (size_t cap = 1; cap <= 64; cap++) {
        const char *s = name_line(&m, 2, cap);
        assert(strlen(s) < cap);
        for (const char *c = s; *c; c++) assert((unsigned char)*c != 0xC2 || c[1]);
        if (cap >= 4) assert(s[0]);
    }
    assert(strcmp(name_line(&m, 2, 0), "") == 0);
    assert(strcmp(name_line(&m, 2, 3), "") == 0);

    /* A name of many-byte characters is never cut in two. */
    pr_members u = joined("{\"t\":\"joined\",\"you\":1,\"members\":[{\"id\":2,\"name\":\"\xC3\xA9\xC3\xA9\xC3\xA9\xC3\xA9"
                          "\xC3\xA9\xC3\xA9\",\"open\":true}]}");
    assert(strcmp(name_line(&u, 2, 16), "\xC3\xA9\xC3\xA9" ELLIPSIS " " DOT " OPEN") == 0);
}

/* ---- `end` */

static pr_end_reason reason_of(const char *json) {
    pr_end_msg e;
    assert(pr_parse_end(json, strlen(json), &e) == 0);
    return e.reason;
}

static void test_end_reasons(void) {
    pr_end_msg e;
    const char *a = "{\"t\":\"end\",\"who\":1,\"reason\":\"end\"}"; /* the protocol's example */
    assert(pr_parse_end(a, strlen(a), &e) == 0 && e.who == 1 && e.reason == PR_END_END);
    assert(reason_of("{\"t\":\"end\",\"who\":3,\"reason\":\"yield\"}") == PR_END_YIELD);
    assert(reason_of("{\"t\":\"end\",\"who\":3,\"reason\":\"silence\"}") == PR_END_SILENCE);
    assert(reason_of("{\"t\":\"end\",\"who\":3,\"reason\":\"limit\"}") == PR_END_LIMIT);
    assert(reason_of("{\"t\":\"end\",\"who\":3,\"reason\":\"left\"}") == PR_END_LEFT);
    assert(reason_of("{\"t\":\"end\",\"who\":3,\"reason\":\"later\"}") == PR_END_OTHER);
    assert(reason_of("{\"t\":\"end\",\"who\":3,\"reason\":\"Yield\"}") == PR_END_OTHER);

    static const char *const bad[] = {
        "", "{}", "{\"t\":\"end\",\"who\":3}",
        "{\"t\":\"end\",\"reason\":\"yield\"}",
        "{\"t\":\"end\",\"who\":-3,\"reason\":\"yield\"}",
        "{\"t\":\"end\",\"who\":3,\"reason\":1}",
        "{\"t\":\"open\",\"who\":3,\"reason\":\"yield\"}",
    };
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) assert(pr_parse_end(bad[i], strlen(bad[i]), &e) == -1);
}

int main(void) {
    test_joined_with_open();
    test_joined_without_open();
    test_joined_skips_bad_entries_and_replaces_the_table();
    test_joined_refuses_a_broken_one();
    test_joined_keeps_at_most_the_table();
    test_member_comes_and_goes();
    test_parse_a_whole_open();
    test_parse_refuses_a_broken_open();
    test_open_and_close_show_for_5_s();
    test_ready_line_names_who_is_open();
    test_own_open_is_the_receipt();
    test_open_for_someone_not_on_the_table_is_ignored();
    test_a_long_name_is_cut_to_fit();
    test_end_reasons();
    puts("members: all tests passed");
    return 0;
}
