/* Host tests for core/note, a Member's Note on the Radio's own Channel (RFC 0011), and for `note` on
 * `elsewhere`: make -C core test */
#include <assert.h>
#include <stdio.h>
#include <string.h>

#include "elsewhere.h"
#include "note.h"

#define PENCIL "\xE2\x9C\x8E"   /* U+270E LOWER RIGHT PENCIL */
#define DOT "\xC2\xB7"          /* U+00B7 MIDDLE DOT */
#define ELLIPSIS "\xE2\x80\xA6" /* U+2026 HORIZONTAL ELLIPSIS */
#define REF "a01b6c2d8e9f40718293a4b5c6d7e8f9"
#define NOTE_ID "5c0d9e8f7a6b4c3d"
#define OWN "c0ffee00c0ffee00c0ffee00c0ffee00"

/* The protocol's example. */
static const char NOTE[] = "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1764792060000}";

static pr_note parse(const char *json) {
    pr_note n;
    assert(pr_parse_note(json, strlen(json), &n) == 0);
    return n;
}

/* The Note's line, as a screen of cap bytes shows it. */
static const char *line_of(const char *json, size_t cap) {
    static char out[PR_NOTE_LINE_MAX];
    pr_note n = parse(json);
    bool up = pr_note_line(&n, out, cap);
    assert(up == (cap > 0 && out[0] != '\0'));
    return out;
}

/* ---- reading `note` */

static void test_parse_a_whole_note(void) {
    pr_note n = parse(NOTE);
    assert(n.who == 3);
    assert(strcmp(n.name, "Bob") == 0);
    assert(strcmp(n.text, "On my way") == 0);
    assert(n.at == 1764792060000);

    /* Unknown fields are ignored, and the order doesn't matter. */
    n = parse("{\"at\":1,\"later\":{\"a\":[1,2]},\"text\":\"Hi\",\"name\":\"Bob\",\"who\":0,\"t\":\"note\"}");
    assert(n.who == 0);
    assert(strcmp(n.text, "Hi") == 0);

    /* The highest sender id, and escapes. */
    n = parse("{\"t\":\"note\",\"who\":65535,\"name\":\"Bob\",\"text\":\"It\\u0027s \\\"late\\\"\",\"at\":1}");
    assert(n.who == 65535);
    assert(strcmp(n.text, "It's \"late\"") == 0);
}

static void test_parse_ignores_a_broken_note(void) {
    static const char *const bad[] = {
        "",
        "not json",
        "[]",
        "{}",
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1764792060000",
        /* t */
        "{\"who\":3,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1}",
        "{\"t\":\"transcript\",\"who\":3,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1}",
        "{\"t\":\"Note\",\"who\":3,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1}",
        /* who */
        "{\"t\":\"note\",\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1}",
        "{\"t\":\"note\",\"who\":\"3\",\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1}",
        "{\"t\":\"note\",\"who\":-1,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1}",
        "{\"t\":\"note\",\"who\":65536,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1}",
        "{\"t\":\"note\",\"who\":3.5,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1}",
        "{\"t\":\"note\",\"who\":null,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":1}",
        /* name */
        "{\"t\":\"note\",\"who\":3,\"text\":\"On my way\",\"at\":1}",
        "{\"t\":\"note\",\"who\":3,\"name\":\"\",\"text\":\"On my way\",\"at\":1}",
        "{\"t\":\"note\",\"who\":3,\"name\":7,\"text\":\"On my way\",\"at\":1}",
        /* text */
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"at\":1}",
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":\"\",\"at\":1}",
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":null,\"at\":1}",
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":[\"On my way\"],\"at\":1}",
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":\"bad \\x escape\",\"at\":1}",
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":\"a NUL \\u0000\",\"at\":1}",
        /* at */
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":\"On my way\"}",
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":0}",
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":-5}",
        "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":\"On my way\",\"at\":\"1764792060000\"}",
    };
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) {
        pr_note n;
        if (pr_parse_note(bad[i], strlen(bad[i]), &n) == 0) {
            fprintf(stderr, "bad note %zu parsed\n", i);
            assert(0);
        }
    }
}

static void test_control_characters_become_spaces(void) {
    pr_note n = parse("{\"t\":\"note\",\"who\":3,\"name\":\"Bo\\nb\",\"text\":\"On\\tmy\\u0085way\\u001b[2J\",\"at\":1}");
    assert(strcmp(n.name, "Bo b") == 0);
    assert(strcmp(n.text, "On my way [2J") == 0);
}

/* ---- the line */

static void test_the_line(void) {
    assert(strcmp(line_of(NOTE, 80), PENCIL " Bob: On my way") == 0);
    /* Exactly the line and its NUL: nothing is cut. */
    assert(strcmp(line_of(NOTE, sizeof(PENCIL " Bob: On my way")), PENCIL " Bob: On my way") == 0);
}

static void test_the_screen_cuts_the_line(void) {
    /* "✎ Bob: On my way" is 18 bytes, "✎ Bob: " the first 9. A 12-byte screen has 8 before the
     * "…", which ends on the colon. */
    assert(strcmp(line_of(NOTE, 12), PENCIL " Bob:" ELLIPSIS) == 0);
    assert(strcmp(line_of(NOTE, 18), PENCIL " Bob: On my" ELLIPSIS) == 0);

    /* Never in the middle of the pencil, and nothing when even the "…" doesn't fit. */
    assert(strcmp(line_of(NOTE, 6), ELLIPSIS) == 0);
    assert(strcmp(line_of(NOTE, 4), ELLIPSIS) == 0);
    for (size_t cap = 0; cap <= 3; cap++) {
        char out[8] = "x";
        pr_note n = parse(NOTE);
        assert(!pr_note_line(&n, out, cap));
        if (cap) assert(out[0] == '\0');
    }
}

#define BIG 8192

/* A Note's JSON with text of n copies of unit, then tail. */
static const char *long_note(const char *unit, size_t n, const char *tail) {
    static char json[BIG];
    static char words[BIG - 256];
    size_t u = strlen(unit), w = 0;
    for (size_t i = 0; i < n; i++, w += u) memcpy(words + w, unit, u);
    words[w] = '\0';
    snprintf(json, sizeof json, "{\"t\":\"note\",\"who\":3,\"name\":\"Bob\",\"text\":\"%s%s\",\"at\":1}", words, tail);
    return json;
}

static void test_a_long_text(void) {
    /* 500 characters, the most a Note has: kept whole. */
    pr_note n = parse(long_note("a", 500, ""));
    assert(strlen(n.text) == 500);
    assert(!strstr(n.text, ELLIPSIS));
    const char *line = line_of(long_note("a", 500, ""), PR_NOTE_LINE_MAX);
    assert(strlen(line) == 9 + 500);

    /* More than the service sends is cut, not refused: 500 characters and "…". */
    n = parse(long_note("a", 1500, ""));
    assert(strlen(n.text) == 500 + 3);
    assert(strcmp(n.text + 500, ELLIPSIS) == 0);

    /* 500 four-byte characters, as they come and as \u escapes, all fit. */
    static const char *const grin[] = {"\xF0\x9F\x98\x80", "\\ud83d\\ude00"};
    for (size_t i = 0; i < 2; i++) {
        n = parse(long_note(grin[i], 600, ""));
        assert(strlen(n.text) == 500 * 4 + 3);
        assert(memcmp(n.text, "\xF0\x9F\x98\x80", 4) == 0);
        assert(strcmp(n.text + 2000, ELLIPSIS) == 0);
        line = line_of(long_note(grin[i], 600, ""), PR_NOTE_LINE_MAX);
        assert(strlen(line) == 9 + 2000 + 3);
    }

    /* A screen cuts it at a whole character: 21 bytes hold "✎ Bob: " (9), two grins (8), "…" and
     * the NUL, and 20 only one grin. */
    assert(strcmp(line_of(long_note("\xF0\x9F\x98\x80", 500, ""), 20), PENCIL " Bob: \xF0\x9F\x98\x80" ELLIPSIS) == 0);
    assert(strcmp(line_of(long_note("\xF0\x9F\x98\x80", 500, ""), 21),
                  PENCIL " Bob: \xF0\x9F\x98\x80\xF0\x9F\x98\x80" ELLIPSIS) == 0);

    /* Long text still has to be good JSON past the cut. */
    const char *bad = long_note("a", 1500, "\\x");
    assert(pr_parse_note(bad, strlen(bad), &n) == -1);
}

/* ---- `note` on `elsewhere` */

static pr_elsewhere_line line;

static const char *elsewhere(const char *json, bool private_channel, unsigned *acts) {
    static char out[PR_ELSEWHERE_LINE_MAX];
    pr_elsewhere m;
    assert(pr_parse_elsewhere(json, strlen(json), &m) == 0);
    pr_elsewhere_line_init(&line);
    *acts = pr_elsewhere_apply(&line, &m, "family", private_channel, OWN, PR_READY, 1000);
    pr_elsewhere_line_show(&line, OWN, 1000, out, sizeof out);
    return out;
}

static void test_elsewhere_with_note(void) {
    /* The protocol's example: a Note's words read as a Transcript's. */
    const char *with_text = "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" NOTE_ID "\","
                            "\"name\":\"Bob\",\"at\":1764792060000,\"text\":\"On my way\",\"note\":true}";
    pr_elsewhere m;
    assert(pr_parse_elsewhere(with_text, strlen(with_text), &m) == 0);
    assert(m.note);
    unsigned acts;
    assert(strcmp(elsewhere(with_text, false, &acts), "family " DOT " Bob: On my way") == 0);
    assert(acts == (PR_ELSEWHERE_ACT_LINE | PR_ELSEWHERE_ACT_TONE));

    /* No text, as on a Private Channel: Bob wrote, not spoke. */
    const char *no_text = "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" NOTE_ID "\","
                          "\"name\":\"Bob\",\"at\":1764792060000,\"note\":true}";
    assert(strcmp(elsewhere(no_text, false, &acts), "family " DOT " Bob wrote") == 0);
    assert(strcmp(elsewhere(with_text, true, &acts), "family " DOT " Bob wrote") == 0);

    /* note false or absent is a Turn's. */
    const char *spoke = "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" NOTE_ID "\","
                        "\"name\":\"Bob\",\"at\":1,\"note\":false}";
    assert(pr_parse_elsewhere(spoke, strlen(spoke), &m) == 0);
    assert(!m.note);
    assert(strcmp(elsewhere(spoke, false, &acts), "family " DOT " Bob spoke") == 0);

    /* A quiet Note updates the line with no tone, as any quiet one does. */
    const char *quiet = "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" NOTE_ID "\","
                        "\"name\":\"Bob\",\"at\":1,\"note\":true,\"quiet\":true}";
    assert(strcmp(elsewhere(quiet, false, &acts), "family " DOT " Bob wrote") == 0);
    assert(acts == PR_ELSEWHERE_ACT_LINE);

    /* note is a boolean or it's a bad message. */
    const char *bad = "{\"t\":\"elsewhere\",\"ref\":\"" REF "\",\"event\":\"transcript\",\"turn\":\"" NOTE_ID "\","
                      "\"name\":\"Bob\",\"at\":1,\"note\":\"true\"}";
    assert(pr_parse_elsewhere(bad, strlen(bad), &m) == -1);
}

int main(void) {
    test_parse_a_whole_note();
    test_parse_ignores_a_broken_note();
    test_control_characters_become_spaces();
    test_the_line();
    test_the_screen_cuts_the_line();
    test_a_long_text();
    test_elsewhere_with_note();
    puts("note: all tests passed");
    return 0;
}
