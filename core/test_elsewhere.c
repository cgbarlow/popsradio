/* Host tests for core/elsewhere, the line for a Turn on another Channel (RFC 0009): make -C core
 * test */
#include <assert.h>
#include <stdio.h>
#include <string.h>

#include "elsewhere.h"
#include "ptt.h"

#define REF "a01b6c2d8e9f40718293a4b5c6d7e8f9"
#define TURN_ID "9b2e4c1d7a3f5e60"
#define DOT "\xC2\xB7"      /* U+00B7 MIDDLE DOT */
#define ELLIPSIS "\xE2\x80\xA6" /* U+2026 HORIZONTAL ELLIPSIS */

static const char TURN[] =
    "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\","
    "\"name\":\"Pat\"}";

static const char TRANSCRIPT[] =
    "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" TURN_ID "\","
    "\"name\":\"Pat\",\"at\":1764792000000,\"text\":\"Dinner's ready\"}";

static pr_elsewhere_line line;

/* The Radio's own Channel, by its ref: the tests number them 0 and 1. */
static const char *own(unsigned channel) {
    return channel ? "b7c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9" : "c0ffee00c0ffee00c0ffee00c0ffee00";
}

static pr_elsewhere parse(const char *json) {
    pr_elsewhere m;
    assert(pr_parse_elsewhere(json, strlen(json), &m) == 0);
    return m;
}

/* Applies msg as the service would send it, for the Channel named channel_name, and returns what
 * the Radio should do. */
static unsigned apply(const char *json, const char *channel_name, bool private_channel, unsigned channel, pr_state state, uint32_t now) {
    pr_elsewhere m = parse(json);
    return pr_elsewhere_apply(&line, &m, channel_name, private_channel, own(channel), state, now);
}

/* The line now, as the screen cap gives it. */
static const char *show(unsigned channel, uint32_t now, size_t cap) {
    static char out[PR_ELSEWHERE_LINE_MAX];
    bool up = pr_elsewhere_line_show(&line, own(channel), now, out, cap);
    assert(up == (cap > 0 && out[0] != '\0')); /* true exactly when there is something to draw */
    return out;
}

static void start(void) {
    pr_elsewhere_line_init(&line);
    assert(line.line[0] == '\0');
}

/* ---- parsing */

static void test_parse_turn(void) {
    pr_elsewhere m = parse(TURN);
    assert(strcmp(m.ref, REF) == 0);
    assert(m.event == PR_ELSEWHERE_TURN);
    assert(strcmp(m.turn, TURN_ID) == 0);
    assert(strcmp(m.name, "Pat") == 0);
    assert(m.at == 0);
    assert(m.text[0] == '\0');
    assert(!m.quiet);
}

static void test_parse_transcript(void) {
    pr_elsewhere m = parse(TRANSCRIPT);
    assert(m.event == PR_ELSEWHERE_TRANSCRIPT);
    assert(m.at == 1764792000000);
    assert(strcmp(m.text, "Dinner's ready") == 0);
    assert(!m.quiet);

    /* The RFC's second example: quiet, and a Private Turn has no text. */
    m = parse("{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\","
              "\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":1764792000000,\"quiet\":true}");
    assert(m.text[0] == '\0');
    assert(m.quiet);

    /* quiet false is the same as absent. */
    m = parse("{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\","
              "\"name\":\"Pat\",\"quiet\":false}");
    assert(!m.quiet);
}

static void test_parse_ignores_unknown_fields(void) {
    pr_elsewhere m = parse("{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\","
                           "\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"later\":{\"a\":[1,2]}}");
    assert(m.event == PR_ELSEWHERE_TURN);
}

static void test_parse_unescapes(void) {
    pr_elsewhere m = parse("{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\","
                           "\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":1,"
                           "\"text\":\"Dinner\\u0027s ready\"}");
    assert(strcmp(m.text, "Dinner's ready") == 0);
}

static void test_parse_ignores_a_bad_message(void) {
    static const char *const bad[] = {
        "",
        "not json",
        "[]",
        "{}",
        /* t */
        "{\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\"}",
        "{\"t\":\"transcript\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\"}",
        /* ref */
        "{\"t\":\"elsewhere\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\"}",
        "{\"t\":\"elsewhere\",\"ref\":\"a01b6c2d8e9f40718293a4b5c6d7e8f\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\"}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "0\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\"}",
        "{\"t\":\"elsewhere\",\"ref\":\"g01b6c2d8e9f40718293a4b5c6d7e8f9\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\"}",
        /* turn */
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"name\":\"Pat\"}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"9b2e4c1d7a3f5e6\",\"name\":\"Pat\"}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"9b2e4c1d7a3f5e6z\",\"name\":\"Pat\"}",
        /* event */
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"words\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\"}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":true,\"turn\":\"" TURN_ID "\",\"name\":\"Pat\"}",
        /* name */
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\"}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\",\"name\":\"\"}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\",\"name\":7}",
        /* transcript's at */
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\"}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":\"1764792000000\"}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":0}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":-1}",
        /* transcript's text and quiet */
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":1,\"text\":7}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":1,\"text\":null}",
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"quiet\":\"true\"}",
    };
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) {
        pr_elsewhere m;
        if (pr_parse_elsewhere(bad[i], strlen(bad[i]), &m) == 0) {
            fprintf(stderr, "bad message %zu parsed\n", i);
            assert(0);
        }
    }
}

/* ---- the words, one row of the table at a time */

static void test_the_turn_line(void) {
    start();
    assert(apply(TURN, "family", false, 0, PR_READY, 1000) & PR_ELSEWHERE_ACT_LINE);
    assert(strcmp(show(0, 1000, 80), "family " DOT " Pat is talking") == 0);
}

static void test_the_transcript_line(void) {
    start();
    apply(TURN, "family", false, 0, PR_READY, 1000);
    assert(apply(TRANSCRIPT, "family", false, 0, PR_READY, 2000) & PR_ELSEWHERE_ACT_LINE);
    assert(strcmp(show(0, 2000, 80), "family " DOT " Pat: Dinner's ready") == 0);
}

static void test_a_transcript_without_words(void) {
    start();
    assert(apply("{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\","
                 "\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":1}",
                 "family", false, 0, PR_READY, 1000) & PR_ELSEWHERE_ACT_LINE);
    assert(strcmp(show(0, 1000, 80), "family " DOT " Pat spoke") == 0);

    /* Empty words are no words. */
    start();
    apply("{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\","
          "\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":1,\"text\":\"\"}",
          "family", false, 0, PR_READY, 1000);
    assert(strcmp(show(0, 1000, 80), "family " DOT " Pat spoke") == 0);
}

static void test_a_private_turn_never_shows_words(void) {
    start();
    assert(apply(TRANSCRIPT, "family", true, 0, PR_READY, 1000) & PR_ELSEWHERE_ACT_LINE);
    assert(strcmp(show(0, 1000, 80), "family " DOT " Pat spoke") == 0);
}

static void test_a_ref_not_on_the_list_shows_nothing(void) {
    start();
    assert(apply(TURN, NULL, false, 0, PR_READY, 1000) == 0);
    assert(!show(0, 1000, 80)[0]);
    assert(apply(TURN, "", false, 0, PR_READY, 1000) == 0);
    assert(!show(0, 1000, 80)[0]);

    /* Nor does it take down a line that is already up. */
    apply(TURN, "family", false, 0, PR_READY, 1000);
    assert(apply(TURN, NULL, false, 0, PR_READY, 2000) == 0);
    assert(strcmp(show(0, 2000, 80), "family " DOT " Pat is talking") == 0);
}

/* ---- the cut */

static void text_json(char *out, size_t cap, const char *text) {
    snprintf(out, cap,
             "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\","
             "\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":1,\"text\":\"%s\"}",
             text);
}

static void test_words_cut_at_200_characters(void) {
    char words[251], json[PR_ELSEWHERE_TEXT_MAX + 256];
    memset(words, 'a', 250);
    words[250] = '\0';
    text_json(json, sizeof json, words);

    start();
    apply(json, "family", false, 0, PR_READY, 1000);
    const char *shown = show(0, 1000, PR_ELSEWHERE_LINE_MAX);
    assert(strncmp(shown, "family " DOT " Pat: ", 15) == 0);
    assert(strlen(shown) == 15 + PR_ELSEWHERE_WORDS_CHARS + 3);
    assert(memcmp(shown + 15, words, PR_ELSEWHERE_WORDS_CHARS) == 0);
    assert(strcmp(shown + 15 + PR_ELSEWHERE_WORDS_CHARS, ELLIPSIS) == 0);

    /* Exactly 200 characters are words in full: nothing is cut. */
    words[200] = '\0';
    text_json(json, sizeof json, words);
    start();
    apply(json, "family", false, 0, PR_READY, 1000);
    shown = show(0, 1000, PR_ELSEWHERE_LINE_MAX);
    assert(strlen(shown) == 15 + 200);
    assert(strcmp(shown + 15, words) == 0);
    assert(!strstr(shown, ELLIPSIS));
}

static void test_the_screen_cuts_the_line(void) {
    /* "family · Pat: " is 15 bytes, then the words. A 20-byte screen has 16 before the "…", which
     * lands inside the second byte of "é", so the cut steps back to the character before it, and
     * past the space, so the "…" never follows a space. */
    char words[201], json[PR_ELSEWHERE_TEXT_MAX + 256];
    for (size_t i = 0; i < 100; i++) memcpy(words + 2 * i, "\xC3\xA9", 2);
    words[200] = '\0';
    text_json(json, sizeof json, words);

    start();
    apply(json, "family", false, 0, PR_READY, 1000);
    assert(strcmp(show(0, 1000, 20), "family " DOT " Pat:" ELLIPSIS) == 0);

    /* A cap too small for the "…" cuts to nothing rather than overrunning, and says so: there is
     * nothing to draw. The line is still up for a bigger screen. */
    char out[8];
    for (size_t cap = 0; cap <= 3; cap++) {
        out[0] = 'x';
        assert(!pr_elsewhere_line_show(&line, own(0), 1000, out, cap));
        if (cap) assert(out[0] == '\0');
    }
    assert(strcmp(show(0, 1000, 4), ELLIPSIS) == 0);

    /* A cut never leaves the separator hanging: "family · " cut anywhere is "family…". */
    for (size_t cap = 10; cap <= 14; cap++) assert(strcmp(show(0, 1000, cap), "family" ELLIPSIS) == 0);
    assert(strcmp(show(0, 1000, 15), "family " DOT " P" ELLIPSIS) == 0);

    /* A middle-sized cap cuts whole characters: 75 bytes of line fit before the "…". */
    char want[128];
    size_t w = 15;
    memcpy(want, "family " DOT " Pat: ", w);
    for (int i = 0; i < 30; i++, w += 2) memcpy(want + w, "\xC3\xA9", 2);
    memcpy(want + w, ELLIPSIS, 3);
    w += 3;
    want[w] = '\0';
    assert(strcmp(show(0, 1000, 80), want) == 0);
}

/* ---- replacement, the newest, and going */

static void test_a_transcript_replaces_the_turns_line(void) {
    start();
    apply(TURN, "family", false, 0, PR_READY, 1000);
    assert(strcmp(show(0, 1000, 80), "family " DOT " Pat is talking") == 0);
    apply(TRANSCRIPT, "family", false, 0, PR_READY, 2000);
    assert(strcmp(show(0, 2000, 80), "family " DOT " Pat: Dinner's ready") == 0);
    assert(strcmp(line.turn, TURN_ID) == 0);
}

static void test_the_newest_line_wins_whatever_the_channel(void) {
    start();
    apply(TRANSCRIPT, "family", false, 0, PR_READY, 1000);
    const char *kitchen =
        "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\","
        "\"name\":\"Richard\"}";
    apply(kitchen, "kitchen", false, 0, PR_READY, 2000);
    assert(strcmp(show(0, 2000, 80), "kitchen " DOT " Richard is talking") == 0);
}

static void test_the_line_goes_on_a_channel_change(void) {
    start();
    apply(TURN, "family", false, 0, PR_READY, 1000);
    assert(show(0, 1000, 80)[0]);
    assert(!show(1, 1000, 80)[0]);
    assert(!show(0, 1000, 80)[0]); /* gone for good */

    /* A new elsewhere brings one back. */
    assert(apply(TURN, "family", false, 1, PR_READY, 2000) & PR_ELSEWHERE_ACT_LINE);
    assert(show(1, 2000, 80)[0]);
}

static void test_the_line_goes_after_ten_minutes(void) {
    start();
    const uint32_t at = 100000;
    apply(TURN, "family", false, 0, PR_READY, at);
    assert(show(0, at + PR_ELSEWHERE_LINE_MS - 1, 80)[0]);
    assert(!show(0, at + PR_ELSEWHERE_LINE_MS, 80)[0]);

    /* And once gone it stays gone, until the next one. */
    assert(!show(0, at + PR_ELSEWHERE_LINE_MS + 1, 80)[0]);
    assert(apply(TRANSCRIPT, "family", false, 0, PR_READY, at + PR_ELSEWHERE_LINE_MS + 1000) & PR_ELSEWHERE_ACT_LINE);
    assert(show(0, at + PR_ELSEWHERE_LINE_MS + 1000, 80)[0]);
}

static void test_the_clock_wraps(void) {
    start();
    const uint32_t at = 0xFFFFFFFFu - 1000;
    apply(TURN, "family", false, 0, PR_READY, at);
    assert(show(0, at + 1000, 80)[0]);
    assert(!show(0, at + PR_ELSEWHERE_LINE_MS, 80)[0]);
}

/* ---- the notice tone */

static void test_the_tone_plays_only_when_ready_and_not_quiet(void) {
    start();
    unsigned acts = apply(TURN, "family", false, 0, PR_READY, 1000);
    assert(acts & PR_ELSEWHERE_ACT_TONE);
    assert(acts & PR_ELSEWHERE_ACT_LINE);

    /* Quiet: the line updates, with no tone. */
    acts = apply("{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN_ID "\","
                 "\"name\":\"Pat\",\"quiet\":true}",
                 "family", false, 0, PR_READY, 2000);
    assert(acts == PR_ELSEWHERE_ACT_LINE);

    /* Every state but READY is in the middle of a Turn or waiting for one. */
    static const pr_state busy[] = {PR_NO_LINK, PR_REQUESTING, PR_TALKING, PR_WAIT, PR_LISTENING};
    for (size_t i = 0; i < sizeof busy / sizeof busy[0]; i++) {
        acts = apply(TURN, "family", false, 0, busy[i], 3000 + (uint32_t)i);
        assert(acts == PR_ELSEWHERE_ACT_LINE);
    }
}

static void test_no_tone_for_a_channel_not_on_the_list(void) {
    start();
    assert(apply(TURN, NULL, false, 0, PR_READY, 1000) == 0);
}

/* ---- long words (#528) */

#define BIG 8192

/* A transcript's JSON with words of n copies of unit, then tail. */
static const char *long_json(const char *unit, size_t n, const char *tail) {
    static char json[BIG];
    static char words[BIG - 256];
    size_t u = strlen(unit), w = 0;
    for (size_t i = 0; i < n; i++, w += u) memcpy(words + w, unit, u);
    words[w] = '\0';
    snprintf(json, sizeof json,
             "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\","
             "\"turn\":\"" TURN_ID "\",\"name\":\"Pat\",\"at\":1,\"text\":\"%s%s\"}",
             words, tail);
    return json;
}

/* The line "family · Pat: " then n copies of unit, then end. */
static const char *long_line(const char *unit, size_t n, const char *end) {
    static char want[BIG];
    size_t u = strlen(unit), w = 15;
    memcpy(want, "family " DOT " Pat: ", w);
    for (size_t i = 0; i < n; i++, w += u) memcpy(want + w, unit, u);
    strcpy(want + w, end);
    return want;
}

static void test_long_words_are_cut_not_dropped(void) {
    /* 1500 bytes of words, more than the old 1024: a cut line, and the tone. */
    start();
    unsigned acts = apply(long_json("a", 1500, ""), "family", false, 0, PR_READY, 1000);
    assert(acts == (PR_ELSEWHERE_ACT_LINE | PR_ELSEWHERE_ACT_TONE));
    assert(strcmp(show(0, 1000, PR_ELSEWHERE_LINE_MAX), long_line("a", 200, ELLIPSIS)) == 0);

    /* 300 four-byte characters, 1200 bytes, as they come and as \u escapes. */
    static const char *const grin[] = {"\xF0\x9F\x98\x80", "\\ud83d\\ude00"};
    for (size_t i = 0; i < 2; i++) {
        start();
        acts = apply(long_json(grin[i], 300, ""), "family", false, 0, PR_READY, 1000);
        assert(acts == (PR_ELSEWHERE_ACT_LINE | PR_ELSEWHERE_ACT_TONE));
        assert(strcmp(show(0, 1000, PR_ELSEWHERE_LINE_MAX), long_line("\xF0\x9F\x98\x80", 200, ELLIPSIS)) == 0);
    }

    /* A four-byte character as the 200th is kept whole, and the 201st goes. */
    start();
    apply(long_json("a", 199, "\xF0\x9F\x98\x80" "b"), "family", false, 0, PR_READY, 1000);
    assert(strcmp(show(0, 1000, PR_ELSEWHERE_LINE_MAX), long_line("a", 199, "\xF0\x9F\x98\x80" ELLIPSIS)) == 0);

    /* Exactly 200 characters, the last of four bytes: nothing is cut. */
    start();
    apply(long_json("a", 199, "\xF0\x9F\x98\x80"), "family", false, 0, PR_READY, 1000);
    assert(strcmp(show(0, 1000, PR_ELSEWHERE_LINE_MAX), long_line("a", 199, "\xF0\x9F\x98\x80")) == 0);

    /* Long words still have to be good JSON past the cut. */
    pr_elsewhere m;
    const char *bad = long_json("a", 1500, "\\x");
    assert(pr_parse_elsewhere(bad, strlen(bad), &m) == -1);
}

/* ---- which Turn the line tells of (#528) */

#define TURN2_ID "1c2d3e4f5a6b7c8d"
#define TURN0_ID "0a0b0c0d0e0f0a0b"

static const char SAM_TURN[] =
    "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"turn\",\"turn\":\"" TURN2_ID "\","
    "\"name\":\"Sam\"}";

static const char *transcript_of(const char *turn, const char *name, long long at, const char *text) {
    static char json[512];
    snprintf(json, sizeof json,
             "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"%s\","
             "\"name\":\"%s\",\"at\":%lld,\"text\":\"%s\"}",
             turn, name, at, text);
    return json;
}

static void test_a_late_transcript_does_not_replace_a_newer_turn(void) {
    start();
    apply(TURN, "family", false, 0, PR_READY, 1000);
    apply(SAM_TURN, "work", false, 0, PR_READY, 2000);
    /* Pat's words come 30 s after Pat's end, while Sam is talking on work. */
    assert(apply(TRANSCRIPT, "family", false, 0, PR_READY, 32000) == 0);
    assert(strcmp(show(0, 32000, 80), "work " DOT " Sam is talking") == 0);

    /* Sam's own words do replace it. */
    assert(apply(transcript_of(TURN2_ID, "Sam", 1764792030000, "On my way"), "work", false, 0, PR_READY, 33000) &
           PR_ELSEWHERE_ACT_LINE);
    assert(strcmp(show(0, 33000, 80), "work " DOT " Sam: On my way") == 0);
}

static void test_a_transcript_shows_on_an_empty_line(void) {
    start();
    assert(apply(TRANSCRIPT, "family", false, 0, PR_READY, 1000) & PR_ELSEWHERE_ACT_LINE);
    assert(strcmp(show(0, 1000, 80), "family " DOT " Pat: Dinner's ready") == 0);

    /* And on a line that has gone, by Channel change or by time. */
    apply(SAM_TURN, "work", false, 0, PR_READY, 2000);
    pr_elsewhere_line_clear(&line);
    assert(apply(TRANSCRIPT, "family", false, 0, PR_READY, 3000) & PR_ELSEWHERE_ACT_LINE);
    assert(strcmp(show(0, 3000, 80), "family " DOT " Pat: Dinner's ready") == 0);

    apply(SAM_TURN, "work", false, 0, PR_READY, 4000);
    assert(!show(0, 4000 + PR_ELSEWHERE_LINE_MS, 80)[0]);
    assert(apply(TRANSCRIPT, "family", false, 0, PR_READY, 5000 + PR_ELSEWHERE_LINE_MS) & PR_ELSEWHERE_ACT_LINE);

    /* Ten minutes on with no show() between, the line counts as gone too. */
    start();
    apply(SAM_TURN, "work", false, 0, PR_READY, 4000);
    assert(apply(TRANSCRIPT, "family", false, 0, PR_READY, 4000 + PR_ELSEWHERE_LINE_MS) & PR_ELSEWHERE_ACT_LINE);
}

static void test_the_newer_transcript_wins(void) {
    /* Two Turns' words with no turn between, as after a reconnect: the Turn that ended later wins. */
    start();
    apply(transcript_of(TURN_ID, "Pat", 2000, "first"), "family", false, 0, PR_READY, 1000);
    assert(apply(transcript_of(TURN2_ID, "Sam", 3000, "second"), "work", false, 0, PR_READY, 2000) & PR_ELSEWHERE_ACT_LINE);
    assert(strcmp(show(0, 2000, 80), "work " DOT " Sam: second") == 0);
    assert(apply(transcript_of(TURN0_ID, "Lee", 1000, "zeroth"), "kitchen", false, 0, PR_READY, 3000) == 0);
    assert(strcmp(show(0, 3000, 80), "work " DOT " Sam: second") == 0);

    /* A turn always goes up: it is happening now. */
    assert(apply(TURN, "family", false, 0, PR_READY, 4000) & PR_ELSEWHERE_ACT_LINE);
    assert(strcmp(show(0, 4000, 80), "family " DOT " Pat is talking") == 0);
}

/* ---- the line goes on a Channel change (#528) */

static void test_a_channel_change_with_no_show_between_clears_the_line(void) {
    /* 0 -> 1 -> 0 with no redraw: the caller clears the line on each change. */
    start();
    apply(TURN, "family", false, 0, PR_READY, 1000);
    pr_elsewhere_line_clear(&line); /* to 1 */
    pr_elsewhere_line_clear(&line); /* back to 0 */
    assert(!show(0, 1000, 80)[0]);
    assert(!line.up);

    /* The line keeps the own Channel's ref, not where it sits in the list: a re-fetched, reordered
     * list leaves it up on the same Channel, and another Channel's ref takes it down. */
    start();
    pr_elsewhere m = parse(TURN);
    pr_elsewhere_apply(&line, &m, "family", false, "11111111111111111111111111111111", PR_READY, 1000);
    char out[80];
    assert(pr_elsewhere_line_show(&line, "11111111111111111111111111111111", 1000, out, sizeof out));
    assert(!pr_elsewhere_line_show(&line, "22222222222222222222222222222222", 1000, out, sizeof out));
    assert(!pr_elsewhere_line_show(&line, "11111111111111111111111111111111", 1000, out, sizeof out));
}

/* ---- one line on the screen (#528) */

static void test_control_characters_become_spaces(void) {
    const char *json = "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" TURN_ID "\","
                       "\"name\":\"Pa\\nt\",\"at\":1,\"text\":\"Dinner\\r\\nis\\tready\\u0085now\\u007f!\\u001b[2J\"}";
    pr_elsewhere m = parse(json);
    assert(strcmp(m.name, "Pa t") == 0);
    assert(strcmp(m.text, "Dinner  is ready now ! [2J") == 0);
    start();
    apply(json, "fam\nily", false, 0, PR_READY, 1000);
    assert(strcmp(show(0, 1000, 80), "fam ily " DOT " Pa t: Dinner  is ready now ! [2J") == 0);
}

int main(void) {
    test_parse_turn();
    test_parse_transcript();
    test_parse_ignores_unknown_fields();
    test_parse_unescapes();
    test_parse_ignores_a_bad_message();
    test_the_turn_line();
    test_the_transcript_line();
    test_a_transcript_without_words();
    test_a_private_turn_never_shows_words();
    test_a_ref_not_on_the_list_shows_nothing();
    test_words_cut_at_200_characters();
    test_the_screen_cuts_the_line();
    test_a_transcript_replaces_the_turns_line();
    test_the_newest_line_wins_whatever_the_channel();
    test_the_line_goes_on_a_channel_change();
    test_the_line_goes_after_ten_minutes();
    test_the_clock_wraps();
    test_the_tone_plays_only_when_ready_and_not_quiet();
    test_no_tone_for_a_channel_not_on_the_list();
    test_long_words_are_cut_not_dropped();
    test_a_late_transcript_does_not_replace_a_newer_turn();
    test_a_transcript_shows_on_an_empty_line();
    test_the_newer_transcript_wins();
    test_a_channel_change_with_no_show_between_clears_the_line();
    test_control_characters_become_spaces();
    puts("elsewhere: all tests passed");
    return 0;
}
