/* Host tests for core/turns and the Line in core/ptt (RFC 0013 and 0014): the Turn's countdown, Taking
 * turns, tapping to line up, and your turn: make -C core test */
#include <assert.h>
#include <stdio.h>
#include <string.h>

#include "turns.h"

#define DOT "\xC2\xB7"          /* U+00B7 MIDDLE DOT */
#define ELLIPSIS "\xE2\x80\xA6" /* U+2026 HORIZONTAL ELLIPSIS */

/* This Radio is 2, Bob. Ann is 1, Cat is 3, Pop is 4 (open), Dan is 5. */
static const char MEMBERS[] =
    "{\"t\":\"joined\",\"v\":1,\"you\":2,\"members\":[{\"id\":1,\"name\":\"Ann\"},{\"id\":2,\"name\":\"Bob\"},"
    "{\"id\":3,\"name\":\"Cat\"},{\"id\":4,\"name\":\"Pop\",\"open\":true},{\"id\":5,\"name\":\"Dan\"}],"
    "\"talking\":null,\"private\":false}";

static unsigned rd(pr_turns *t, const char *json, uint32_t now) {
    return pr_turns_read(t, json, strlen(json), now);
}

static pr_turns joined(const char *json, uint32_t now) {
    pr_turns t;
    pr_turns_init(&t);
    assert(rd(&t, json, now) == (PR_TURNS_ACT_TURN | PR_TURNS_ACT_MODE | PR_TURNS_ACT_LINE));
    return t;
}

static pr_members members(void) {
    pr_members m;
    pr_members_init(&m);
    assert(pr_members_joined(&m, MEMBERS, strlen(MEMBERS)) == 0);
    return m;
}

#define LINE_FN(fn, ...)                                                                                      \
    do {                                                                                                     \
        out[0] = '\0';                                                                                       \
        bool up_ = fn(__VA_ARGS__, out, cap);                                                                \
        assert(up_ == (out[0] != '\0'));                                                                     \
    } while (0)

static char out[256];

static const char *left_line(const pr_turns *t, const pr_members *m, uint32_t now, size_t cap) {
    LINE_FN(pr_turns_left_line, t, m, now);
    return out;
}
static const char *place_line(const pr_turns *t, size_t cap) {
    LINE_FN(pr_turns_place_line, t);
    return out;
}
static const char *next_line(const pr_turns *t, const pr_members *m, size_t cap) {
    LINE_FN(pr_turns_next_line, t, m);
    return out;
}
static const char *waiting_line(const pr_turns *t, const pr_members *m, size_t cap) {
    LINE_FN(pr_turns_waiting_line, t, m);
    return out;
}
static const char *notice(pr_turns *t, uint32_t now, size_t cap) {
    LINE_FN(pr_turns_notice_show, t, now);
    return out;
}

#define JOINED_FREE "{\"t\":\"joined\",\"v\":1,\"you\":2,\"members\":[],\"talking\":null,\"private\":false}"
#define JOINED_LINE_UP                                                                                       \
    "{\"t\":\"joined\",\"v\":1,\"you\":2,\"members\":[],\"talking\":null,\"private\":false,\"turns\":\"line-up\"," \
    "\"line\":[]}"

/* ---- the countdown */

static void test_countdown_from_10_to_1(void) {
    pr_turns t = joined(JOINED_FREE, 0);
    assert(pr_turns_countdown(&t, 0) == 0);
    assert(rd(&t, "{\"t\":\"granted\",\"limit\":60000}", 1000) == PR_TURNS_ACT_TURN);
    assert(t.turn && t.mine && t.counting);
    assert(pr_turns_countdown(&t, 1000) == 0);
    assert(pr_turns_countdown(&t, 50999) == 0);  /* 10.001 s left: above 10 */
    assert(pr_turns_countdown(&t, 51000) == 10); /* 10 s left */
    assert(pr_turns_countdown(&t, 51001) == 10); /* rounded up */
    assert(pr_turns_countdown(&t, 52000) == 9);
    assert(pr_turns_countdown(&t, 52500) == 9);
    assert(pr_turns_countdown(&t, 58999) == 3);
    assert(pr_turns_countdown(&t, 60000) == 1);
    assert(pr_turns_countdown(&t, 60999) == 1);
    assert(pr_turns_countdown(&t, 61000) == 0); /* its time is up: the service's `end` follows */
    assert(pr_turns_countdown(&t, 70000) == 0);
    for (uint32_t now = 51000, want = 10; want >= 1; now += 1000, want--)
        assert(pr_turns_countdown(&t, now) == want);
}

static void test_countdown_for_an_open_turn_and_a_listener(void) {
    pr_turns t = joined(JOINED_FREE, 0);
    pr_members m = members();
    assert(rd(&t, "{\"t\":\"talking\",\"who\":4,\"limit\":30000}", 0) == PR_TURNS_ACT_TURN);
    assert(!t.mine && t.talker == 4);
    assert(pr_turns_countdown(&t, 19999) == 0);
    assert(pr_turns_countdown(&t, 22000) == 8);
    assert(strcmp(left_line(&t, &m, 19999, 64), "") == 0);
    assert(strcmp(left_line(&t, &m, 22000, 64), "Pop " DOT " OPEN " DOT " 8 s left") == 0);
    /* Cut, the name goes first. */
    assert(strcmp(left_line(&t, &m, 22000, 17), "P" ELLIPSIS " " DOT " 8 s left") == 0);
    assert(strcmp(left_line(&t, &m, 22000, 0), "") == 0);

    rd(&t, "{\"t\":\"talking\",\"who\":1,\"limit\":9000}", 100);
    assert(strcmp(left_line(&t, &m, 100, 64), "Ann " DOT " 9 s left") == 0);
    rd(&t, "{\"t\":\"talking\",\"who\":9,\"limit\":9000}", 100); /* not on the table */
    assert(pr_turns_countdown(&t, 100) == 9);
    assert(strcmp(left_line(&t, &m, 100, 64), "") == 0);
}

static void test_no_listener_line_for_own_turn(void) {
    pr_turns t = joined(JOINED_FREE, 0);
    pr_members m = members();
    rd(&t, "{\"t\":\"granted\",\"limit\":5000}", 0);
    assert(pr_turns_countdown(&t, 0) == 5);
    assert(strcmp(left_line(&t, &m, 0, 64), "") == 0);
}

static void test_no_countdown_without_limit(void) {
    pr_turns t = joined(JOINED_FREE, 0);
    assert(rd(&t, "{\"t\":\"granted\"}", 0) == PR_TURNS_ACT_TURN); /* a service from before RFC 0013 */
    assert(t.turn && !t.counting);
    for (uint32_t now = 0; now < 120000; now += 500) assert(pr_turns_countdown(&t, now) == 0);

    static const char *const bad[] = {
        "{\"t\":\"talking\",\"who\":1,\"limit\":null}",   "{\"t\":\"talking\",\"who\":1,\"limit\":\"5000\"}",
        "{\"t\":\"talking\",\"who\":1,\"limit\":-1}",     "{\"t\":\"talking\",\"who\":1,\"limit\":5000.5}",
        "{\"t\":\"talking\",\"who\":1,\"limit\":1e4}",    "{\"t\":\"talking\",\"who\":1,\"limit\":86400001}",
        "{\"t\":\"talking\",\"who\":1,\"limit\":99999999999999999999}",
    };
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) {
        rd(&t, "{\"t\":\"talking\",\"who\":1,\"limit\":5000}", 0);
        assert(pr_turns_countdown(&t, 0) == 5);
        assert(rd(&t, bad[i], 0) == PR_TURNS_ACT_TURN);
        assert(t.turn && !t.counting && pr_turns_countdown(&t, 0) == 0);
    }
    /* A `talking` with no good `who` changes nothing. */
    rd(&t, "{\"t\":\"talking\",\"who\":1,\"limit\":5000}", 0);
    assert(rd(&t, "{\"t\":\"talking\",\"who\":70000,\"limit\":1000}", 0) == 0);
    assert(pr_turns_countdown(&t, 0) == 5);
}

static void test_countdown_cleared_on_end(void) {
    pr_turns t = joined(JOINED_FREE, 0);
    rd(&t, "{\"t\":\"talking\",\"who\":1,\"limit\":8000}", 0);
    assert(pr_turns_countdown(&t, 0) == 8);
    assert(rd(&t, "{\"t\":\"end\",\"who\":1,\"reason\":\"end\"}", 10) == PR_TURNS_ACT_TURN);
    assert(!t.turn && pr_turns_countdown(&t, 10) == 0);
    /* The next Turn's own limit, as when the Floor passes from the Line. */
    rd(&t, "{\"t\":\"granted\",\"limit\":60000}", 20);
    assert(pr_turns_countdown(&t, 20) == 0 && pr_turns_countdown(&t, 51020) == 9);
    rd(&t, "{\"t\":\"end\",\"who\":2,\"reason\":\"limit\"}", 51030);
    assert(pr_turns_countdown(&t, 51030) == 0);
    /* The link going down clears it too. */
    rd(&t, "{\"t\":\"talking\",\"who\":1,\"limit\":8000}", 0);
    pr_turns_link_down(&t);
    assert(pr_turns_countdown(&t, 0) == 0);
}

static void test_countdown_from_joined(void) {
    pr_turns t = joined("{\"t\":\"joined\",\"v\":1,\"you\":3,\"members\":[],\"talking\":1,\"limit\":21400,"
                        "\"private\":false,\"turns\":\"line-up\",\"line\":[5]}",
                        1000);
    assert(t.turn && t.talker == 1 && !t.mine);
    assert(pr_turns_countdown(&t, 12399) == 0);
    assert(pr_turns_countdown(&t, 12400) == 10);
    assert(pr_turns_countdown(&t, 22399) == 1);
    /* No `limit` when the Floor is free; one given anyway is not a Turn. */
    t = joined("{\"t\":\"joined\",\"v\":1,\"you\":3,\"members\":[],\"talking\":null,\"limit\":5000}", 0);
    assert(!t.turn && pr_turns_countdown(&t, 0) == 0);
    /* A `joined` from before RFC 0013, mid-Turn: no countdown. */
    t = joined("{\"t\":\"joined\",\"v\":1,\"you\":3,\"members\":[],\"talking\":1}", 0);
    assert(t.turn && pr_turns_countdown(&t, 0) == 0);
}

static void test_countdown_across_the_clock_wrapping(void) {
    pr_turns t = joined(JOINED_FREE, 0);
    uint32_t now = UINT32_MAX - 2000;
    rd(&t, "{\"t\":\"granted\",\"limit\":9000}", now);
    assert(pr_turns_countdown(&t, now) == 9);
    assert(pr_turns_countdown(&t, now + 5000) == 4); /* past the wrap */
    assert(pr_turns_countdown(&t, now + 9000) == 0);
}

/* ---- Taking turns */

static void test_turns_in_joined(void) {
    pr_turns t = joined(JOINED_LINE_UP, 0);
    assert(t.joined && t.you == 2 && t.line_up);
    t = joined(JOINED_FREE, 0); /* from before RFC 0013 */
    assert(!t.line_up);
    t = joined("{\"t\":\"joined\",\"you\":2,\"members\":[],\"talking\":null,\"turns\":\"break-in\"}", 0);
    assert(!t.line_up);
    t = joined("{\"t\":\"joined\",\"you\":2,\"members\":[],\"talking\":null,\"turns\":\"queue\"}", 0);
    assert(!t.line_up); /* anything else is Break in */
    t = joined("{\"t\":\"joined\",\"you\":2,\"members\":[],\"talking\":null,\"turns\":true}", 0);
    assert(!t.line_up);
    /* No `joined` without a good `you`: nothing changes. */
    t = joined(JOINED_LINE_UP, 0);
    assert(rd(&t, "{\"t\":\"joined\",\"you\":-1,\"turns\":\"break-in\"}", 0) == 0);
    assert(t.line_up);
    assert(strcmp(notice(&t, 0, 64), "") == 0); /* joining shows no 5 s line */
}

static void test_turns_message(void) {
    pr_turns t = joined(JOINED_FREE, 0);
    assert(rd(&t, "{\"t\":\"turns\",\"mode\":\"line-up\"}", 1000) == (PR_TURNS_ACT_MODE | PR_TURNS_ACT_NOTICE));
    assert(t.line_up);
    assert(strcmp(notice(&t, 1000, 64), "Taking turns is now Line up") == 0);
    assert(strcmp(notice(&t, 5999, 64), "Taking turns is now Line up") == 0);
    assert(strcmp(notice(&t, 6000, 64), "") == 0); /* 5 s */
    assert(strcmp(notice(&t, 1000, 64), "") == 0); /* and gone */
    assert(rd(&t, "{\"t\":\"turns\",\"mode\":\"line-up\"}", 7000) == 0); /* no change */
    assert(strcmp(notice(&t, 7000, 64), "") == 0);

    /* To Break in, the Line empties. */
    rd(&t, "{\"t\":\"line\",\"order\":[5,2]}", 7000);
    assert(t.waiting == 2);
    assert(rd(&t, "{\"t\":\"turns\",\"mode\":\"break-in\"}", 8000) ==
           (PR_TURNS_ACT_MODE | PR_TURNS_ACT_LINE | PR_TURNS_ACT_NOTICE));
    assert(!t.line_up && t.waiting == 0 && pr_turns_place(&t) == 0);
    assert(strcmp(notice(&t, 8000, 64), "Taking turns is now Break in") == 0);
    assert(strcmp(notice(&t, 8000, 20), "Taking turns is" ELLIPSIS) == 0);

    /* Anything else is Break in. */
    rd(&t, "{\"t\":\"turns\",\"mode\":\"line-up\"}", 9000);
    assert(rd(&t, "{\"t\":\"turns\",\"mode\":\"LINE-UP\"}", 9000) & PR_TURNS_ACT_MODE);
    assert(!t.line_up);
    rd(&t, "{\"t\":\"turns\",\"mode\":\"line-up\"}", 9000);
    rd(&t, "{\"t\":\"turns\"}", 9000);
    assert(!t.line_up);
    /* A new `joined` takes the 5 s line down. */
    rd(&t, "{\"t\":\"turns\",\"mode\":\"line-up\"}", 9000);
    rd(&t, JOINED_LINE_UP, 9100);
    assert(strcmp(notice(&t, 9100, 64), "") == 0);
}

static void test_other_messages_change_nothing(void) {
    pr_turns t = joined(JOINED_LINE_UP, 0);
    rd(&t, "{\"t\":\"talking\",\"who\":1,\"limit\":5000}", 0);
    rd(&t, "{\"t\":\"line\",\"order\":[2]}", 0);
    pr_turns before = t;
    static const char *const others[] = {
        "{\"t\":\"denied\",\"who\":1}", "{\"t\":\"open\",\"who\":4,\"on\":true}", "not json", "{}",
        "{\"t\":5}", "[1,2]", "{\"t\":\"line\"}", "{\"t\":\"line\",\"order\":5}",
        "{\"t\":\"line\",\"order\":null}",
    };
    for (size_t i = 0; i < sizeof others / sizeof others[0]; i++) {
        assert(rd(&t, others[i], 0) == 0);
        assert(memcmp(&t, &before, sizeof t) == 0);
    }
}

/* ---- the Line */

static void test_line_in_joined(void) {
    pr_turns t = joined("{\"t\":\"joined\",\"you\":2,\"members\":[],\"talking\":1,\"limit\":30000,"
                        "\"turns\":\"line-up\",\"line\":[5,2,3]}",
                        0);
    assert(t.waiting == 3 && t.line[0] == 5 && t.line[1] == 2 && t.line[2] == 3);
    assert(pr_turns_place(&t) == 2);
    /* On a Break in Channel there is no Line, whatever `joined` says. */
    t = joined("{\"t\":\"joined\",\"you\":2,\"members\":[],\"talking\":1,\"line\":[2]}", 0);
    assert(t.waiting == 0 && pr_turns_place(&t) == 0);
    t = joined("{\"t\":\"joined\",\"you\":2,\"members\":[],\"talking\":1,\"turns\":\"line-up\",\"line\":7}", 0);
    assert(t.waiting == 0);
}

static void test_line_message(void) {
    pr_turns t = joined(JOINED_LINE_UP, 0);
    assert(rd(&t, "{\"t\":\"line\",\"order\":[5,2]}", 0) == PR_TURNS_ACT_LINE);
    assert(t.waiting == 2 && pr_turns_place(&t) == 2 && pr_turns_ptt_event(&t) == PR_EV_IN_LINE);
    assert(rd(&t, "{\"t\":\"line\",\"order\":[2]}", 0) == PR_TURNS_ACT_LINE);
    assert(pr_turns_place(&t) == 1 && pr_turns_ptt_event(&t) == PR_EV_NEXT_IN_LINE);
    assert(rd(&t, "{\"t\":\"line\",\"order\":[]}", 0) == PR_TURNS_ACT_LINE);
    assert(t.waiting == 0 && pr_turns_place(&t) == 0 && pr_turns_ptt_event(&t) == PR_EV_NOT_IN_LINE);
    /* An entry that isn't a sender id is skipped. */
    rd(&t, "{\"t\":\"line\",\"order\":[5,\"x\",-1,65536,1.5,null,3,2]}", 0);
    assert(t.waiting == 3 && t.line[0] == 5 && t.line[1] == 3 && t.line[2] == 2);
    assert(pr_turns_place(&t) == 3);
    /* Past PR_TURNS_LINE_MAX, left out. */
    rd(&t, "{\"t\":\"line\",\"order\":[10,11,12,13,14,15,16,17,2]}", 0);
    assert(t.waiting == PR_TURNS_LINE_MAX && pr_turns_place(&t) == 0);
    /* The link going down empties it. */
    rd(&t, "{\"t\":\"line\",\"order\":[2]}", 0);
    pr_turns_link_down(&t);
    assert(t.waiting == 0 && t.line_up);
    /* Before any `joined`, this Radio has no place. */
    pr_turns_init(&t);
    rd(&t, "{\"t\":\"line\",\"order\":[0]}", 0);
    assert(pr_turns_place(&t) == 0);
}

static void test_place_line(void) {
    pr_turns t = joined(JOINED_LINE_UP, 0);
    assert(strcmp(place_line(&t, 64), "") == 0);
    rd(&t, "{\"t\":\"line\",\"order\":[2,5]}", 0);
    assert(strcmp(place_line(&t, 64), "You're next") == 0);
    assert(strcmp(place_line(&t, 11), "You're" ELLIPSIS) == 0);
    rd(&t, "{\"t\":\"line\",\"order\":[5,2]}", 0);
    assert(strcmp(place_line(&t, 64), "You're 2nd in line") == 0);
    rd(&t, "{\"t\":\"line\",\"order\":[5,3,2]}", 0);
    assert(strcmp(place_line(&t, 64), "You're 3rd in line") == 0);
    rd(&t, "{\"t\":\"line\",\"order\":[5,3,1,2]}", 0);
    assert(strcmp(place_line(&t, 64), "You're 4th in line") == 0);
    rd(&t, "{\"t\":\"line\",\"order\":[5,3,1,4,2]}", 0);
    assert(strcmp(place_line(&t, 64), "You're 5th in line") == 0);
    assert(strcmp(place_line(&t, 0), "") == 0);
}

static void test_next_and_waiting_lines(void) {
    pr_turns t = joined(JOINED_LINE_UP, 0);
    pr_members m = members();
    assert(strcmp(next_line(&t, &m, 64), "") == 0);
    assert(strcmp(waiting_line(&t, &m, 64), "") == 0);

    rd(&t, "{\"t\":\"line\",\"order\":[3]}", 0);
    assert(strcmp(next_line(&t, &m, 64), "Next: Cat") == 0);
    assert(strcmp(waiting_line(&t, &m, 64), "Cat is waiting") == 0);

    rd(&t, "{\"t\":\"line\",\"order\":[3,1]}", 0);
    assert(strcmp(next_line(&t, &m, 64), "Next: Cat, Ann") == 0);
    assert(strcmp(waiting_line(&t, &m, 64), "Cat and Ann are waiting") == 0);

    rd(&t, "{\"t\":\"line\",\"order\":[3,1,5,4]}", 0);
    assert(strcmp(next_line(&t, &m, 64), "Next: Cat, Ann, Dan, Pop") == 0);
    assert(strcmp(next_line(&t, &m, 18), "Next: Cat, Ann" ELLIPSIS) == 0);
    assert(strcmp(waiting_line(&t, &m, 64), "Cat and 3 more are waiting") == 0);
    assert(strcmp(waiting_line(&t, &m, 0), "") == 0);

    /* This Radio is left out, as is a Member not on the table. */
    rd(&t, "{\"t\":\"line\",\"order\":[2,9,3]}", 0);
    assert(strcmp(next_line(&t, &m, 64), "Next: Cat") == 0);
    assert(strcmp(waiting_line(&t, &m, 64), "Cat is waiting") == 0);
    rd(&t, "{\"t\":\"line\",\"order\":[2,9]}", 0);
    assert(strcmp(next_line(&t, &m, 64), "") == 0);
    assert(strcmp(waiting_line(&t, &m, 64), "") == 0);
}

/* ---- the talk button in the Line (core/ptt) */

static unsigned acts_(const unsigned *a, size_t n) {
    unsigned mask = 0, last = 0;
    for (size_t i = 0; i < n; i++) {
        assert(a[i] > last);
        last = a[i];
        mask |= a[i];
    }
    return mask;
}
#define ACTS(...) acts_((const unsigned[]){__VA_ARGS__}, sizeof((const unsigned[]){__VA_ARGS__}) / sizeof(unsigned))
#define NONE 0u
#define EV(p, e, want) assert(pr_ptt_event(&(p), PR_EV_##e) == (want))

/* On a Line up Channel, someone else talking. */
static pr_ptt listening(void) {
    pr_ptt p;
    pr_ptt_init(&p);
    assert(!p.line_up);
    pr_ptt_line_up(&p, true);
    EV(p, LINK_UP, NONE);
    EV(p, OTHER_TALKING, NONE);
    assert(p.state == PR_LISTENING);
    return p;
}

static void test_ptt_tap_joins_and_letting_go_stays(void) {
    pr_ptt p = listening();
    /* A PUSH Radio acts on the press. No capture while it waits. */
    EV(p, DOWN, ACTS(PR_ACT_SEND_FLOOR, PR_ACT_FLOOR_LINE));
    assert(p.state == PR_IN_LINE && !p.lined);
    /* Letting go stays in the Line: nothing is sent. */
    EV(p, UP, NONE);
    assert(p.state == PR_IN_LINE && !p.held);
    /* Its own id in `line` is the answer: one soft tick, no busy tone. */
    EV(p, IN_LINE, PR_ACT_IN_LINE_TONE);
    assert(p.state == PR_IN_LINE && p.lined && !p.next);
    EV(p, IN_LINE, NONE); /* once */
    EV(p, NEXT_IN_LINE, NONE);
    assert(p.next);
    /* The Turn ends: next in the Line, so no roger, and the chirps follow. */
    EV(p, END_OTHER, NONE);
    assert(p.state == PR_IN_LINE);
}

static void test_ptt_second_tap_leaves_with_end(void) {
    pr_ptt p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_UP);
    pr_ptt_event(&p, PR_EV_NEXT_IN_LINE);
    /* The next press leaves the Line, quietly, on the press. */
    EV(p, DOWN, PR_ACT_SEND_END);
    assert(p.state == PR_LISTENING && !p.lined && !p.next);
    EV(p, UP, NONE);
    assert(p.state == PR_LISTENING);
    EV(p, NOT_IN_LINE, NONE);
    /* A `granted` that crossed its `end` is the service's to end: nothing here. */
    EV(p, GRANTED, NONE);
    EV(p, YOUR_TURN, NONE);
    assert(p.state == PR_LISTENING);
    EV(p, END_OTHER, PR_ACT_ROGER);
    assert(p.state == PR_READY);

    /* A tap before the service answered, then another, leaves too. */
    p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_UP);
    EV(p, DOWN, PR_ACT_SEND_END);
    assert(p.state == PR_LISTENING);
    EV(p, IN_LINE, NONE); /* the `line` sent before its `end` arrived */
    assert(p.state == PR_LISTENING);
}

static void test_ptt_held_throughout_talks_at_once(void) {
    pr_ptt p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_NEXT_IN_LINE);
    pr_ptt_event(&p, PR_EV_END_OTHER);
    /* Your turn, with the button down: two chirps, and it captures at once, the Pre-roll afresh. */
    EV(p, YOUR_TURN, ACTS(PR_ACT_START_CAPTURE, PR_ACT_FLUSH_PREROLL, PR_ACT_CHIRP_TWICE));
    assert(p.state == PR_TALKING && !p.lined && !p.next);
    EV(p, NOT_IN_LINE, NONE); /* the `line` with the rest, after `granted` */
    assert(p.state == PR_TALKING);
    EV(p, UP, ACTS(PR_ACT_STOP_CAPTURE, PR_ACT_SEND_END));
    assert(p.state == PR_READY);

    /* From a service built to RFC 0013, with no `within`: one chirp, as any grant. */
    p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_NEXT_IN_LINE);
    pr_ptt_event(&p, PR_EV_END_OTHER);
    EV(p, GRANTED, ACTS(PR_ACT_START_CAPTURE, PR_ACT_FLUSH_PREROLL, PR_ACT_CHIRP));
    assert(p.state == PR_TALKING);
}

/* Tapped into the Line, let go, and next: the Turn ends and it is this Radio's turn. */
static pr_ptt your_turn(void) {
    pr_ptt p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_UP);
    pr_ptt_event(&p, PR_EV_NEXT_IN_LINE);
    pr_ptt_event(&p, PR_EV_END_OTHER);
    /* Two chirps, and "Your turn: hold to talk". Nothing captured until a press. */
    EV(p, YOUR_TURN, PR_ACT_CHIRP_TWICE);
    assert(p.state == PR_YOUR_TURN && !p.lined && !p.next);
    EV(p, NOT_IN_LINE, NONE);
    EV(p, UP, NONE);
    assert(p.state == PR_YOUR_TURN);
    return p;
}

static void test_ptt_press_within_the_window(void) {
    pr_ptt p = your_turn();
    /* A press within the window captures and sends live: its Frames go from the press. */
    EV(p, DOWN, ACTS(PR_ACT_START_CAPTURE, PR_ACT_FLUSH_PREROLL));
    assert(p.state == PR_TALKING);
    EV(p, UP, ACTS(PR_ACT_STOP_CAPTURE, PR_ACT_SEND_END));
    assert(p.state == PR_READY);
    EV(p, END_MINE, NONE); /* the service's echo of its `end` */
    assert(p.state == PR_READY);

    /* A press that crossed the service's `end`: the Turn is cut, as any. */
    p = your_turn();
    pr_ptt_event(&p, PR_EV_DOWN);
    EV(p, END_MINE, PR_ACT_STOP_CAPTURE);
    assert(p.state == PR_READY);
}

static void test_ptt_missed_window(void) {
    /* The service ends the Turn with `silence`: "Missed your turn", with no sound, and READY. */
    pr_ptt p = your_turn();
    EV(p, END_MINE, PR_ACT_MISSED_TURN);
    assert(p.state == PR_READY);
    EV(p, OTHER_TALKING, NONE); /* the next in the Line is granted */
    assert(p.state == PR_LISTENING);
    /* A tap joins again at the back. */
    EV(p, DOWN, ACTS(PR_ACT_SEND_FLOOR, PR_ACT_FLOOR_LINE));
    assert(p.state == PR_IN_LINE);

    /* Its own count runs out first: the same, and nothing sent. Then the service's `end` is nothing. */
    p = your_turn();
    EV(p, WINDOW_PASSED, PR_ACT_MISSED_TURN);
    assert(p.state == PR_READY);
    EV(p, END_MINE, NONE);
    EV(p, WINDOW_PASSED, NONE);
    assert(p.state == PR_READY);

    /* The link drops in the window: nothing to stop. */
    p = your_turn();
    EV(p, LINK_DOWN, NONE);
    assert(p.state == PR_NO_LINK);

    /* A service that doesn't send `within` yet: granted from the Line with the button up sends `end`
     * at once, so the next is granted, and shows "Missed your turn". */
    p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_UP);
    pr_ptt_event(&p, PR_EV_NEXT_IN_LINE);
    pr_ptt_event(&p, PR_EV_END_OTHER);
    EV(p, GRANTED, ACTS(PR_ACT_SEND_END, PR_ACT_MISSED_TURN));
    assert(p.state == PR_READY && !p.lined);
    EV(p, END_MINE, NONE);
}

static void test_ptt_behind_in_the_line_hears_the_roger(void) {
    pr_ptt p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_UP);
    EV(p, IN_LINE, PR_ACT_IN_LINE_TONE);
    /* Another is granted from the Line ahead of it. */
    EV(p, END_OTHER, PR_ACT_ROGER);
    EV(p, OTHER_TALKING, NONE);
    EV(p, NEXT_IN_LINE, NONE);
    assert(p.state == PR_IN_LINE && p.next);
    EV(p, END_OTHER, NONE);
    EV(p, YOUR_TURN, PR_ACT_CHIRP_TWICE);
}

static void test_ptt_line_full_is_denied(void) {
    pr_ptt p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    EV(p, DENIED, PR_ACT_BUSY); /* nothing captured, so nothing to stop or drop */
    assert(p.state == PR_WAIT);
    EV(p, END_OTHER, PR_ACT_ROGER);
    EV(p, UP, NONE);
    assert(p.state == PR_READY);
    /* A tap already let go: the busy tone, and back to LISTENING, as a short press denied. */
    p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_UP);
    EV(p, DENIED, PR_ACT_BUSY);
    assert(p.state == PR_LISTENING);
    /* Denied after waiting: the Channel became Break in. */
    p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_IN_LINE);
    EV(p, DENIED, PR_ACT_BUSY);
    assert(p.state == PR_WAIT && !p.lined);
    EV(p, NOT_IN_LINE, NONE);
    assert(p.state == PR_WAIT);
}

static void test_ptt_press_on_a_free_floor_is_lined_by_a_race(void) {
    pr_ptt p;
    pr_ptt_init(&p);
    pr_ptt_line_up(&p, true);
    pr_ptt_event(&p, PR_EV_LINK_UP);
    /* The Floor looks free: capture, as on any press, but ask to wait if it isn't. */
    EV(p, DOWN, ACTS(PR_ACT_SEND_FLOOR, PR_ACT_START_CAPTURE, PR_ACT_FLOOR_LINE));
    assert(p.state == PR_REQUESTING);
    EV(p, OTHER_TALKING, NONE);
    EV(p, IN_LINE, ACTS(PR_ACT_STOP_CAPTURE, PR_ACT_DISCARD_PREROLL, PR_ACT_IN_LINE_TONE));
    assert(p.state == PR_IN_LINE && p.lined);
    EV(p, END_OTHER, PR_ACT_ROGER);
    EV(p, OTHER_TALKING, NONE);

    /* Let go before the `line` came: the Pre-roll goes, and it stays in the Line, as a tap. */
    pr_ptt_init(&p);
    pr_ptt_line_up(&p, true);
    pr_ptt_event(&p, PR_EV_LINK_UP);
    pr_ptt_event(&p, PR_EV_DOWN);
    EV(p, UP, PR_ACT_STOP_CAPTURE);
    EV(p, OTHER_TALKING, NONE);
    EV(p, NEXT_IN_LINE, ACTS(PR_ACT_DISCARD_PREROLL, PR_ACT_IN_LINE_TONE));
    assert(p.state == PR_IN_LINE && p.lined && p.next);
}

static void test_ptt_a_line_before_its_floor_arrived_means_nothing(void) {
    pr_ptt p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    EV(p, NOT_IN_LINE, NONE); /* another's change to the Line, sent before this `floor` reached it */
    assert(p.state == PR_IN_LINE);
    pr_ptt_event(&p, PR_EV_IN_LINE);
    /* Out of the Line with no answer: WAIT, quietly. */
    EV(p, NOT_IN_LINE, NONE);
    assert(p.state == PR_WAIT);
    EV(p, UP, NONE);
    assert(p.state == PR_LISTENING);
    /* Let go already: straight back, with no WAIT to let go of. */
    p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_UP);
    pr_ptt_event(&p, PR_EV_IN_LINE);
    EV(p, NOT_IN_LINE, NONE);
    assert(p.state == PR_LISTENING && !p.lined);
}

static void test_ptt_granted_before_the_line(void) {
    /* The Turn ended while the `floor` was on its way: granted at once, Pre-roll afresh. */
    pr_ptt p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    EV(p, END_OTHER, PR_ACT_ROGER);
    EV(p, GRANTED, ACTS(PR_ACT_START_CAPTURE, PR_ACT_FLUSH_PREROLL, PR_ACT_CHIRP));
    assert(p.state == PR_TALKING);
}

static void test_ptt_link_drops_in_the_line(void) {
    pr_ptt p = listening();
    pr_ptt_event(&p, PR_EV_DOWN);
    pr_ptt_event(&p, PR_EV_NEXT_IN_LINE);
    EV(p, LINK_DOWN, NONE);
    assert(p.state == PR_NO_LINK && !p.lined && !p.next);
}

static void test_ptt_break_in_is_as_before(void) {
    /* Line up off, as on a Break in Channel or a Radio that doesn't show the Line yet. */
    pr_ptt p = listening();
    pr_ptt_line_up(&p, false);
    EV(p, DOWN, ACTS(PR_ACT_SEND_FLOOR, PR_ACT_START_CAPTURE));
    assert(p.state == PR_REQUESTING);
    EV(p, DENIED, ACTS(PR_ACT_STOP_CAPTURE, PR_ACT_DISCARD_PREROLL, PR_ACT_BUSY));
    assert(p.state == PR_WAIT);
    /* A stray `line` is nothing outside the Line, and neither is a window passing. */
    EV(p, IN_LINE, NONE);
    EV(p, NEXT_IN_LINE, NONE);
    EV(p, WINDOW_PASSED, NONE);
    assert(p.state == PR_WAIT);
    EV(p, UP, NONE);
    EV(p, END_OTHER, PR_ACT_ROGER);
    assert(p.state == PR_READY);
    /* A press and let go on a free Floor: granted, and it sends its Pre-roll and `end`, as before. */
    EV(p, DOWN, ACTS(PR_ACT_SEND_FLOOR, PR_ACT_START_CAPTURE));
    EV(p, UP, PR_ACT_STOP_CAPTURE);
    EV(p, GRANTED, ACTS(PR_ACT_FLUSH_PREROLL, PR_ACT_SEND_END));
    assert(p.state == PR_READY);
}

/* ---- your turn, in core/turns */

static void test_within_in_granted(void) {
    pr_turns t = joined(JOINED_LINE_UP, 0);
    assert(pr_turns_window(&t, 0) == 0);
    assert(rd(&t, "{\"t\":\"granted\",\"limit\":60000,\"within\":5000}", 1000) == PR_TURNS_ACT_TURN);
    assert(t.mine && t.window && pr_turns_grant_event(&t) == PR_EV_YOUR_TURN);
    /* The seconds left in the window, rounded up. */
    assert(pr_turns_window(&t, 1000) == 5);
    assert(pr_turns_window(&t, 2000) == 4);
    assert(pr_turns_window(&t, 2001) == 4);
    assert(pr_turns_window(&t, 5999) == 1);
    assert(pr_turns_window(&t, 6000) == 0); /* passed: send ptt PR_EV_WINDOW_PASSED */
    assert(pr_turns_window(&t, 9000) == 0);
    assert(pr_turns_countdown(&t, 51000) == 10); /* the limit counts from the grant, as ever */
    /* `end` closes it. */
    rd(&t, "{\"t\":\"end\",\"who\":2,\"reason\":\"silence\"}", 4000);
    assert(!t.window && pr_turns_window(&t, 4000) == 0);

    /* No `within`, or one that isn't a whole number from 0 to a day: a plain grant. */
    static const char *const plain[] = {
        "{\"t\":\"granted\",\"limit\":60000}",
        "{\"t\":\"granted\",\"limit\":60000,\"within\":-1}",
        "{\"t\":\"granted\",\"limit\":60000,\"within\":1.5}",
        "{\"t\":\"granted\",\"limit\":60000,\"within\":\"5000\"}",
        "{\"t\":\"granted\",\"limit\":60000,\"within\":null}",
        "{\"t\":\"granted\",\"limit\":60000,\"within\":86400001}",
    };
    for (size_t i = 0; i < sizeof plain / sizeof plain[0]; i++) {
        rd(&t, plain[i], 0);
        assert(t.mine && !t.window && pr_turns_window(&t, 0) == 0 && pr_turns_grant_event(&t) == PR_EV_GRANTED);
    }
    /* Another's Turn has no window here. */
    rd(&t, "{\"t\":\"granted\",\"within\":5000}", 0);
    rd(&t, "{\"t\":\"talking\",\"who\":1,\"within\":5000}", 0);
    assert(!t.window && pr_turns_window(&t, 0) == 0);
    /* Across the clock wrapping. */
    uint32_t now = UINT32_MAX - 1000;
    rd(&t, "{\"t\":\"granted\",\"within\":5000}", now);
    assert(pr_turns_window(&t, now + 2500) == 3 && pr_turns_window(&t, now + 5000) == 0);
    /* The link going down closes it. */
    pr_turns_link_down(&t);
    assert(pr_turns_window(&t, now) == 0);
}

static const char *your_turn_line(const pr_turns *t, uint32_t now, size_t cap) {
    LINE_FN(pr_turns_your_turn_line, t, now);
    return out;
}
static const char *missed_line(pr_turns *t, uint32_t now, size_t cap) {
    LINE_FN(pr_turns_missed_show, t, now);
    return out;
}

static void test_your_turn_and_missed_lines(void) {
    pr_turns t = joined(JOINED_LINE_UP, 0);
    assert(strcmp(your_turn_line(&t, 0, 64), "") == 0);
    rd(&t, "{\"t\":\"granted\",\"limit\":60000,\"within\":5000}", 1000);
    assert(strcmp(your_turn_line(&t, 1000, 64), "Your turn: hold to talk") == 0);
    assert(strcmp(your_turn_line(&t, 1000, 15), "Your turn:" ELLIPSIS) == 0);
    assert(strcmp(your_turn_line(&t, 1000, 0), "") == 0);
    assert(strcmp(your_turn_line(&t, 6000, 64), "") == 0); /* the window has passed */

    /* "Missed your turn" for 5 s, from when core/ptt said PR_ACT_MISSED_TURN. */
    assert(strcmp(missed_line(&t, 6000, 64), "") == 0);
    pr_turns_missed(&t, 6000);
    assert(strcmp(missed_line(&t, 6000, 64), "Missed your turn") == 0);
    assert(strcmp(missed_line(&t, 10999, 64), "Missed your turn") == 0);
    assert(strcmp(missed_line(&t, 11000, 64), "") == 0);
    assert(strcmp(missed_line(&t, 6000, 64), "") == 0); /* and gone */
    /* A `joined` takes it down. */
    pr_turns_missed(&t, 12000);
    rd(&t, JOINED_LINE_UP, 12100);
    assert(strcmp(missed_line(&t, 12100, 64), "") == 0);
}

/* ---- the Overline example, from Bob's Radio */

static void test_the_example_turn(void) {
    pr_turns t;
    pr_members m = members(); /* Bob is 2 */
    pr_ptt p;
    pr_turns_init(&t);
    pr_ptt_init(&p);
    pr_ptt_event(&p, PR_EV_LINK_UP);
    assert(rd(&t, "{\"t\":\"joined\",\"you\":2,\"members\":[],\"talking\":null,\"turns\":\"line-up\",\"line\":[]}",
              0) & PR_TURNS_ACT_MODE);
    pr_ptt_line_up(&p, t.line_up);

    /* Ann holds the Floor. */
    rd(&t, "{\"t\":\"talking\",\"who\":1,\"limit\":60000}", 0);
    EV(p, OTHER_TALKING, NONE);
    /* Bob taps, and lets go. */
    EV(p, DOWN, ACTS(PR_ACT_SEND_FLOOR, PR_ACT_FLOOR_LINE));
    EV(p, UP, NONE);
    assert(rd(&t, "{\"t\":\"line\",\"order\":[2]}", 1000) == PR_TURNS_ACT_LINE);
    assert(pr_ptt_event(&p, pr_turns_ptt_event(&t)) == PR_ACT_IN_LINE_TONE);
    assert(strcmp(place_line(&t, 64), "You're next") == 0);
    /* Pop taps. */
    rd(&t, "{\"t\":\"line\",\"order\":[2,4]}", 2000);
    assert(pr_ptt_event(&p, pr_turns_ptt_event(&t)) == NONE);
    assert(strcmp(next_line(&t, &m, 64), "Next: Pop") == 0);
    assert(pr_turns_countdown(&t, 52000) == 8);
    assert(strcmp(left_line(&t, &m, 52000, 64), "Ann " DOT " 8 s left") == 0);
    /* Ann lets go: `end`, then Bob's turn, then the Line is Pop. */
    rd(&t, "{\"t\":\"end\",\"who\":1,\"reason\":\"end\"}", 53000);
    EV(p, END_OTHER, NONE); /* no roger: the chirps are next */
    rd(&t, "{\"t\":\"granted\",\"limit\":60000,\"within\":5000}", 53000);
    assert(pr_ptt_event(&p, pr_turns_grant_event(&t)) == PR_ACT_CHIRP_TWICE);
    rd(&t, "{\"t\":\"line\",\"order\":[4]}", 53000);
    EV(p, NOT_IN_LINE, NONE);
    assert(p.state == PR_YOUR_TURN);
    assert(strcmp(your_turn_line(&t, 53000, 64), "Your turn: hold to talk") == 0);
    assert(pr_turns_window(&t, 53000) == 5);
    assert(strcmp(waiting_line(&t, &m, 64), "Pop is waiting") == 0);
    /* Bob has left the room. 5 seconds later the service ends it with `silence`. */
    assert(pr_turns_window(&t, 58000) == 0);
    rd(&t, "{\"t\":\"end\",\"who\":2,\"reason\":\"silence\"}", 58000);
    assert(pr_ptt_event(&p, PR_EV_END_MINE) == PR_ACT_MISSED_TURN);
    pr_turns_missed(&t, 58000);
    assert(p.state == PR_READY);
    assert(strcmp(missed_line(&t, 58000, 64), "Missed your turn") == 0);
    /* Pop's turn: Bob listens. */
    rd(&t, "{\"t\":\"talking\",\"who\":4,\"limit\":30000}", 58000);
    EV(p, OTHER_TALKING, NONE);
    rd(&t, "{\"t\":\"line\",\"order\":[]}", 58000);
    EV(p, NOT_IN_LINE, NONE);
    assert(p.state == PR_LISTENING && pr_turns_place(&t) == 0);
    assert(strcmp(your_turn_line(&t, 58000, 64), "") == 0);
}

int main(void) {
    test_countdown_from_10_to_1();
    test_countdown_for_an_open_turn_and_a_listener();
    test_no_listener_line_for_own_turn();
    test_no_countdown_without_limit();
    test_countdown_cleared_on_end();
    test_countdown_from_joined();
    test_countdown_across_the_clock_wrapping();
    test_turns_in_joined();
    test_turns_message();
    test_other_messages_change_nothing();
    test_line_in_joined();
    test_line_message();
    test_place_line();
    test_next_and_waiting_lines();
    test_ptt_tap_joins_and_letting_go_stays();
    test_ptt_second_tap_leaves_with_end();
    test_ptt_held_throughout_talks_at_once();
    test_ptt_press_within_the_window();
    test_ptt_missed_window();
    test_ptt_behind_in_the_line_hears_the_roger();
    test_ptt_line_full_is_denied();
    test_ptt_press_on_a_free_floor_is_lined_by_a_race();
    test_ptt_a_line_before_its_floor_arrived_means_nothing();
    test_ptt_granted_before_the_line();
    test_ptt_link_drops_in_the_line();
    test_ptt_break_in_is_as_before();
    test_within_in_granted();
    test_your_turn_and_missed_lines();
    test_the_example_turn();
    puts("turns: all tests passed");
    return 0;
}
