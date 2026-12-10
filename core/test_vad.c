/* Host tests for core/vad, voice activity for an open Radio, and its vectors in vectors/vad/:
 * make -C core test */
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "json.h"
#include "vad.h"

static int16_t frame[PR_PCM16_SAMPLES];

/* A Frame whose level is exactly a * a. */
static const int16_t *steady(int16_t a) {
    for (int i = 0; i < PR_PCM16_SAMPLES; i++) frame[i] = (int16_t)(i % 2 ? -a : a);
    return frame;
}

/* Hears n Frames of steady(a) and asserts that none says anything. */
static void hear_none(pr_vad *v, int16_t a, int n) {
    for (int i = 0; i < n; i++) assert(pr_vad_frame(v, steady(a), NULL) == PR_VAD_NONE);
}

/* Hears n Frames of steady(a), whatever they say. */
static void hear(pr_vad *v, int16_t a, int n) {
    for (int i = 0; i < n; i++) pr_vad_frame(v, steady(a), NULL);
}

#define QUIET 100  /* level 10000, the floor below */
#define LOUD 400   /* level 160000: 16x, just over 12 dB above it */
#define ALMOST 398 /* level 158404: just under */

/* ---- the level and the floor */

static void test_level_is_the_mean_square(void) {
    assert(pr_vad_level(steady(0)) == 0);
    assert(pr_vad_level(steady(100)) == 10000);
    assert(pr_vad_level(steady(-32768)) == 1073741824u);
    assert(pr_vad_level(steady(32767)) == 1073676289u);
    /* Rounded down: one sample of 17 in a Frame of zeros is 289 / 320. */
    memset(frame, 0, sizeof frame);
    frame[7] = 17;
    assert(pr_vad_level(frame) == 0);
    frame[8] = -17;
    assert(pr_vad_level(frame) == 1);
}

static void test_loud_is_more_than_12_db_over_the_floor(void) {
    pr_vad v;
    pr_vad_init(&v);
    hear_none(&v, QUIET, 20);
    assert(v.floor == 10000);
    /* 12 dB is 15.849 times: 158404 is under 158490, 160000 is over. */
    hear_none(&v, ALMOST, 60);
    assert(v.state == PR_VAD_QUIET);
    hear_none(&v, LOUD, 2);
    assert(v.state == PR_VAD_QUIET);
    hear_none(&v, LOUD, 1);
    assert(v.state == PR_VAD_ONSET);
}

static void test_the_floor_never_goes_below_its_least(void) {
    pr_vad v;
    pr_vad_init(&v);
    hear_none(&v, 0, 10);
    assert(v.floor == PR_VAD_FLOOR_MIN);
    /* 64 * 64 = 4096 is 16x the least floor: loud. 63 * 63 is not. */
    hear_none(&v, 63, 20);
    assert(v.state == PR_VAD_QUIET);
    hear_none(&v, 64, 3);
    assert(v.state == PR_VAD_ONSET);
}

static void test_the_floor_is_the_quietest_of_the_last_3_s(void) {
    pr_vad v;
    pr_vad_init(&v);
    /* The floor counts this Frame: steady noise from the start is never loud. */
    hear_none(&v, LOUD, 20);
    assert(v.floor == 160000);
    hear(&v, QUIET, 1);
    hear(&v, LOUD, PR_VAD_FLOOR_FRAMES - 1);
    assert(v.floor == 10000);
    hear(&v, LOUD, 1); /* the quiet Frame is now 3 s back, and gone */
    assert(v.floor == 160000);
}

/* ---- starting */

static void test_two_loud_frames_are_not_speech(void) {
    pr_vad v;
    pr_vad_init(&v);
    hear_none(&v, QUIET, 20);
    for (int i = 0; i < 10; i++) {
        hear_none(&v, LOUD, PR_VAD_ONSET_FRAMES - 1);
        hear_none(&v, QUIET, 1);
    }
    assert(v.state == PR_VAD_QUIET);
}

/* Hears quiet Frames, then loud ones until the Turn starts. Returns how many loud ones it took. */
static int start(pr_vad *v, int quiet, unsigned *preroll) {
    hear_none(v, QUIET, quiet);
    for (int n = 1; n < 1000; n++) {
        pr_vad_event e = pr_vad_frame(v, steady(LOUD), preroll);
        assert(e != PR_VAD_ENDED);
        if (e == PR_VAD_STARTED) return n;
    }
    assert(!"never started");
    return 0;
}

static void test_a_turn_starts_after_200_ms_of_speech(void) {
    pr_vad v;
    unsigned preroll = 0;
    pr_vad_init(&v);
    assert(start(&v, 20, &preroll) == PR_VAD_SHORTEST_FRAMES);
    assert(v.state == PR_VAD_TURN);
    assert(preroll == PR_VAD_RING_FRAMES);
    /* It started once. */
    hear_none(&v, LOUD, 30);
}

static void test_speech_shorter_than_200_ms_is_not_a_turn(void) {
    pr_vad v;
    pr_vad_init(&v);
    hear_none(&v, QUIET, 20);
    hear_none(&v, LOUD, PR_VAD_SHORTEST_FRAMES - 1);
    assert(v.state == PR_VAD_ONSET);
    hear_none(&v, QUIET, PR_VAD_END_FRAMES - 1);
    assert(v.state == PR_VAD_ONSET);
    hear_none(&v, QUIET, 1); /* 800 ms after it: dropped, and nothing was sent */
    assert(v.state == PR_VAD_QUIET);
    hear_none(&v, QUIET, 100);
}

static void test_speech_with_short_gaps_counts_its_loud_frames(void) {
    pr_vad v;
    unsigned preroll = 0;
    pr_vad_init(&v);
    hear_none(&v, QUIET, 20);
    hear_none(&v, LOUD, 4);
    hear_none(&v, QUIET, 5);
    hear_none(&v, LOUD, 5);
    /* The tenth loud Frame since speech started. */
    assert(pr_vad_frame(&v, steady(LOUD), &preroll) == PR_VAD_STARTED);
    assert(preroll == PR_VAD_RING_FRAMES);
}

static void test_the_preroll_is_what_was_heard_since_the_last_turn(void) {
    pr_vad v;
    unsigned preroll = 0;
    /* Just opened: only 2 Frames before the speech are in the ring. */
    pr_vad_init(&v);
    assert(start(&v, 2, &preroll) == PR_VAD_SHORTEST_FRAMES);
    assert(preroll == 2 + PR_VAD_SHORTEST_FRAMES);
    /* The Turn ends... */
    hear_none(&v, QUIET, PR_VAD_END_FRAMES - 1);
    assert(pr_vad_frame(&v, steady(QUIET), NULL) == PR_VAD_ENDED);
    /* ...and speech comes again at once: the Frames before are in the last Turn. */
    assert(start(&v, 0, &preroll) == PR_VAD_SHORTEST_FRAMES);
    assert(preroll == PR_VAD_SHORTEST_FRAMES);
    /* NULL is allowed. */
    hear_none(&v, QUIET, PR_VAD_END_FRAMES - 1);
    assert(pr_vad_frame(&v, steady(QUIET), NULL) == PR_VAD_ENDED);
    assert(start(&v, 1, NULL) == PR_VAD_SHORTEST_FRAMES);
}

/* ---- ending */

static void test_a_turn_ends_800_ms_after_the_last_speech(void) {
    pr_vad v;
    pr_vad_init(&v);
    start(&v, 20, NULL);
    /* Pauses up to 780 ms keep it going. */
    for (int i = 0; i < 3; i++) {
        hear_none(&v, QUIET, PR_VAD_END_FRAMES - 1);
        hear_none(&v, LOUD, 1);
    }
    hear_none(&v, QUIET, PR_VAD_END_FRAMES - 1);
    assert(pr_vad_frame(&v, steady(QUIET), NULL) == PR_VAD_ENDED);
    assert(v.state == PR_VAD_QUIET);
    hear_none(&v, QUIET, 100);
}

static void test_a_new_turn_needs_its_own_onset(void) {
    pr_vad v;
    pr_vad_init(&v);
    start(&v, 20, NULL);
    hear_none(&v, QUIET, PR_VAD_END_FRAMES - 1);
    assert(pr_vad_frame(&v, steady(QUIET), NULL) == PR_VAD_ENDED);
    hear_none(&v, LOUD, PR_VAD_ONSET_FRAMES - 1);
    hear_none(&v, QUIET, 1);
    assert(v.state == PR_VAD_QUIET);
}

static void test_a_steady_noise_ends_once_the_floor_reaches_it(void) {
    pr_vad v;
    pr_vad_init(&v);
    hear_none(&v, QUIET, 20);
    /* A television comes on: it is a Turn at first, as any sudden sound is... */
    int n = start(&v, 0, NULL);
    assert(n == PR_VAD_SHORTEST_FRAMES);
    /* ...until the floor is the television, when the last quiet Frame, 19, is 3 s back: Frame
     * 19 + 150 = 169. The Turn started at Frame 29, its last loud Frame is 168, and it ends 800 ms
     * after that. */
    hear_none(&v, LOUD, 168 - 29);
    hear_none(&v, LOUD, PR_VAD_END_FRAMES - 1);
    assert(pr_vad_frame(&v, steady(LOUD), NULL) == PR_VAD_ENDED);
    hear_none(&v, LOUD, 300);
}

/* ---- the vectors every Radio's voice activity passes */

static char *slurp(const char *path, size_t *len) {
    FILE *f = fopen(path, "rb");
    if (!f) {
        perror(path);
        exit(1);
    }
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    char *buf = malloc((size_t)n + 1);
    assert(buf && fread(buf, 1, (size_t)n, f) == (size_t)n);
    buf[n] = '\0';
    fclose(f);
    *len = (size_t)n;
    return buf;
}

static uint32_t le32(const unsigned char *p) {
    return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}

/* The samples of a 16 kHz, 16-bit mono WAV. */
static int16_t *wav_samples(const char *path, size_t *count) {
    size_t len;
    unsigned char *w = (unsigned char *)slurp(path, &len);
    assert(len >= 12 && memcmp(w, "RIFF", 4) == 0 && memcmp(w + 8, "WAVE", 4) == 0);
    bool fmt = false;
    for (size_t at = 12; at + 8 <= len;) {
        uint32_t size = le32(w + at + 4);
        const unsigned char *body = w + at + 8;
        assert(at + 8 + size <= len);
        if (memcmp(w + at, "fmt ", 4) == 0) {
            assert(body[0] == 1 && body[2] == 1);   /* PCM, mono */
            assert(le32(body + 4) == 16000);       /* 16 kHz */
            assert(body[14] == 16);                /* 16-bit */
            fmt = true;
        } else if (memcmp(w + at, "data", 4) == 0) {
            assert(fmt);
            int16_t *pcm = malloc(size + 2);
            assert(pcm);
            for (uint32_t i = 0; i < size / 2; i++) pcm[i] = (int16_t)(uint16_t)(body[2 * i] | body[2 * i + 1] << 8);
            *count = size / 2;
            free(w);
            return pcm;
        }
        at += 8 + size + (size & 1);
    }
    assert(!"no data");
    return NULL;
}

static int64_t member_int(pr_json obj, const char *key) {
    pr_json v;
    int64_t n;
    assert(pr_json_member(obj, key, &v) && pr_json_int(v, &n));
    return n;
}

static void test_vector(const char *name) {
    char path[128];
    size_t len, count;
    snprintf(path, sizeof path, "vectors/vad/%s.json", name);
    char *text = slurp(path, &len);
    pr_json doc, turns, speech, t;
    assert(pr_json_parse(text, len, &doc));
    assert(pr_json_member(doc, "turns", &turns) && pr_json_member(doc, "speech", &speech));

    snprintf(path, sizeof path, "vectors/vad/%s.wav", name);
    int16_t *pcm = wav_samples(path, &count);
    size_t frames = count / PR_PCM16_SAMPLES;
    assert(member_int(doc, "frames") == (int64_t)frames);

    pr_vad v;
    pr_vad_init(&v);
    size_t turn = 0;
    int64_t started = -1;
    for (size_t f = 0; f < frames; f++) {
        unsigned preroll = 0;
        pr_vad_event e = pr_vad_frame(&v, pcm + f * PR_PCM16_SAMPLES, &preroll);
        if (e == PR_VAD_STARTED) {
            if (!pr_json_index(turns, turn, &t)) {
                fprintf(stderr, "%s: a Turn starts at Frame %zu, and none should\n", name, f);
                exit(1);
            }
            if (member_int(t, "start") != (int64_t)f || member_int(t, "preroll") != preroll) {
                fprintf(stderr, "%s: Turn %zu starts at Frame %zu with %u of Pre-roll, not %lld with %lld\n", name, turn,
                        f, preroll, (long long)member_int(t, "start"), (long long)member_int(t, "preroll"));
                exit(1);
            }
            started = (int64_t)f;
        } else if (e == PR_VAD_ENDED) {
            if (member_int(t, "end") != (int64_t)f) {
                fprintf(stderr, "%s: Turn %zu ends at Frame %zu, not %lld\n", name, turn, f,
                        (long long)member_int(t, "end"));
                exit(1);
            }
            /* The Turn lines up with the speech the vector was made with: it starts inside a
             * stretch of speech, and ends 800 ms after the end of one, give or take a Frame or
             * two of a syllable fading out. */
            bool in = false, after = false;
            pr_json s, from, to;
            int64_t a, b;
            for (size_t i = 0; pr_json_index(speech, i, &s); i++) {
                assert(pr_json_index(s, 0, &from) && pr_json_int(from, &a));
                assert(pr_json_index(s, 1, &to) && pr_json_int(to, &b));
                if (started >= a && started < b) in = true;
                int64_t last = (int64_t)f - PR_VAD_END_FRAMES; /* the last loud Frame */
                if (last >= b - 3 && last < b) after = true;
            }
            assert(in && after);
            turn++, started = -1;
        }
    }
    assert(started == -1);
    assert(!pr_json_index(turns, turn, &t)); /* every Turn heard */
    free(pcm);
    free(text);
    printf("   %s: %zu Frames, %zu Turns\n", name, frames, turn);
}

static void test_the_vectors(void) {
    static const char *const names[] = {"silence", "speech", "speech-with-pauses", "cough", "television", "television-under-speech"};
    for (size_t i = 0; i < sizeof names / sizeof names[0]; i++) test_vector(names[i]);
}

int main(void) {
    test_level_is_the_mean_square();
    test_loud_is_more_than_12_db_over_the_floor();
    test_the_floor_never_goes_below_its_least();
    test_the_floor_is_the_quietest_of_the_last_3_s();
    test_two_loud_frames_are_not_speech();
    test_a_turn_starts_after_200_ms_of_speech();
    test_speech_shorter_than_200_ms_is_not_a_turn();
    test_speech_with_short_gaps_counts_its_loud_frames();
    test_the_preroll_is_what_was_heard_since_the_last_turn();
    test_a_turn_ends_800_ms_after_the_last_speech();
    test_a_new_turn_needs_its_own_onset();
    test_a_steady_noise_ends_once_the_floor_reaches_it();
    test_the_vectors();
    puts("ok");
    return 0;
}
