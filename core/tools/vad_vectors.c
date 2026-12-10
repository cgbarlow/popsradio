/* Makes the voice-activity vectors in vectors/vad/: make -C core vad-vectors
 *
 * Each is a short 16 kHz mono WAV made here, the same every time, and a JSON file beside it:
 *   "what"    what it is, in words
 *   "frames"  how many whole 20 ms Frames it has
 *   "speech"  where speech was put in it, as [from, to) in Frames, for a person to check against
 *   "turns"   the Turns core/vad.c hears in it: the Frame each starts at, its Pre-roll in Frames,
 *             and the Frame it ends at
 * The "turns" are core/vad.c's answer, so changing its values means making these again. Every
 * Radio's own voice activity has to give the same "turns". */
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "vad.h"

#define RATE 16000
#define MAX_SECONDS 6
#define MAX_SAMPLES (RATE * MAX_SECONDS)
#define MAX_SPANS 8

static double sound[MAX_SAMPLES];
static int16_t pcm[MAX_SAMPLES];
static size_t length;
static int spans[MAX_SPANS][2], nspans;
static uint32_t seed;

static const double PI = 3.14159265358979323846;

static double rnd(void) { /* xorshift32, in [-1, 1) */
    seed ^= seed << 13, seed ^= seed >> 17, seed ^= seed << 5;
    return (double)seed / 2147483648.0 - 1.0;
}

static size_t at(double seconds) { return (size_t)(seconds * RATE + 0.5); }

static void start(uint32_t s, double seconds) {
    memset(sound, 0, sizeof sound);
    seed = s;
    length = at(seconds);
    nspans = 0;
}

/* White noise of this RMS, from a to b seconds. Uniform noise in [-1, 1) has an RMS of 1/sqrt(3). */
static void noise(double a, double b, double rms) {
    for (size_t i = at(a); i < at(b) && i < length; i++) sound[i] += rnd() * rms * sqrt(3.0);
}

/* A room: quiet white noise all through, about -61 dBFS. */
static void room(void) { noise(0, (double)length / RATE, 30); }

/* One voiced syllable: a buzz at a falling pitch with its harmonics and a little breath, swelling
 * and fading over its length, reaching an RMS of about peak at its middle. */
static void syllable(double t, double seconds, double peak, double pitch) {
    size_t a = at(t), n = at(seconds);
    double phase = 0, norm = 0;
    for (int k = 1; k <= 12; k++) norm += 1.0 / (k * k);
    norm = sqrt(norm / 2);
    for (size_t i = 0; i < n && a + i < length; i++) {
        double x = (double)i / n, f = pitch * (1.1 - 0.2 * x), v = 0;
        phase += 2 * PI * f / RATE;
        for (int k = 1; k <= 12; k++) v += sin(k * phase) / k;
        double swell = sin(PI * x);
        sound[a + i] += swell * peak * (v / norm + 0.1 * rnd());
    }
}

/* Words: syllables of these lengths, 60 ms apart, starting at t. Marks them as speech. */
static double words(double t, const double *lengths, int n, double peak) {
    double s = t;
    for (int i = 0; i < n; i++) {
        syllable(s, lengths[i], peak, 120 + 15 * (i % 3));
        s += lengths[i] + 0.06;
    }
    s -= 0.06;
    spans[nspans][0] = (int)(at(t) / PR_PCM16_SAMPLES);
    spans[nspans][1] = (int)((at(s) + PR_PCM16_SAMPLES - 1) / PR_PCM16_SAMPLES);
    nspans++;
    return s;
}

/* A cough: a burst of noise, sharp at the start and dying away over about 100 ms. */
static void cough(double t, double peak) {
    size_t a = at(t);
    for (size_t i = 0; i < at(0.15) && a + i < length; i++) {
        double s = (double)i / RATE, env = s < 0.01 ? s / 0.01 : exp(-(s - 0.01) / 0.035);
        sound[a + i] += env * peak * sqrt(3.0) * rnd();
    }
}

/* A television left on: music (a chord that changes every 400 ms) and hiss, its level wandering a
 * few dB, about rms all through. */
static void television(double rms) {
    static const double chords[4][3] = {{220, 277, 330}, {196, 247, 294}, {175, 220, 262}, {196, 247, 330}};
    double hiss = 0;
    for (size_t i = 0; i < length; i++) {
        double s = (double)i / RATE, v = 0;
        const double *c = chords[(int)(s / 0.4) % 4];
        for (int k = 0; k < 3; k++) v += sin(2 * PI * c[k] * s) / 3;
        hiss = 0.8 * hiss + 0.2 * rnd() * sqrt(3.0);
        double wander = pow(10, 2.0 / 20 * sin(2 * PI * 0.6 * s));
        sound[i] += rms * wander * (1.7 * v + 2.1 * hiss); /* each about 0.7 RMS */
    }
}

static void le(FILE *f, uint32_t v, int bytes) {
    for (int i = 0; i < bytes; i++) fputc((int)(v >> (8 * i) & 0xff), f);
}

static int write(const char *dir, const char *name, const char *what) {
    char path[512];
    for (size_t i = 0; i < length; i++) {
        double s = round(sound[i]);
        pcm[i] = (int16_t)(s > 32767 ? 32767 : s < -32768 ? -32768 : s);
    }
    size_t frames = length / PR_PCM16_SAMPLES;
    uint32_t bytes = (uint32_t)length * 2;

    snprintf(path, sizeof path, "%s/%s.wav", dir, name);
    FILE *f = fopen(path, "wb");
    if (!f) return perror(path), 1;
    fputs("RIFF", f), le(f, 36 + bytes, 4), fputs("WAVEfmt ", f);
    le(f, 16, 4), le(f, 1, 2), le(f, 1, 2); /* 16-byte format block, PCM, mono */
    le(f, RATE, 4), le(f, RATE * 2, 4), le(f, 2, 2), le(f, 16, 2);
    fputs("data", f), le(f, bytes, 4);
    for (size_t i = 0; i < length; i++) le(f, (uint16_t)pcm[i], 2);
    if (fclose(f) != 0) return perror(path), 1;

    snprintf(path, sizeof path, "%s/%s.json", dir, name);
    f = fopen(path, "w");
    if (!f) return perror(path), 1;
    fprintf(f, "{\n  \"what\": \"%s\",\n  \"frames\": %zu,\n  \"speech\": [", what, frames);
    for (int i = 0; i < nspans; i++) fprintf(f, "%s[%d, %d]", i ? ", " : "", spans[i][0], spans[i][1]);
    fputs("],\n  \"turns\": [", f);
    pr_vad v;
    pr_vad_init(&v);
    int turns = 0;
    for (size_t i = 0; i < frames; i++) {
        unsigned preroll = 0;
        pr_vad_event e = pr_vad_frame(&v, pcm + i * PR_PCM16_SAMPLES, &preroll);
        if (e == PR_VAD_STARTED) fprintf(f, "%s\n    {\"start\": %zu, \"preroll\": %u", turns++ ? "," : "", i, preroll);
        if (e == PR_VAD_ENDED) fprintf(f, ", \"end\": %zu}", i);
    }
    if (v.state == PR_VAD_TURN) {
        fprintf(stderr, "%s: a Turn is still going at the end\n", name);
        return 1;
    }
    fputs(turns ? "\n  ]\n}\n" : "]\n}\n", f);
    if (fclose(f) != 0) return perror(path), 1;
    printf("%s/%s.wav  %u bytes, %zu Frames, %d Turns\n", dir, name, 44 + bytes, frames, turns);
    return 0;
}

int main(int argc, char **argv) {
    const char *dir = argc > 1 ? argv[1] : ".";
    static const double hello[] = {0.18, 0.22, 0.15, 0.25, 0.3};
    static const double short_words[] = {0.2, 0.25, 0.2};
    int bad = 0;

    start(1, 2.0);
    noise(0.5, 2.0, 30);
    bad |= write(dir, "silence", "A quiet room after 0.5 s of digital silence. No Turn");

    start(2, 3.0);
    room();
    words(0.6, hello, 5, 3000);
    bad |= write(dir, "speech", "Five syllables in a quiet room. One Turn, with all of the ring as Pre-roll");

    start(3, 5.6);
    room();
    double t = words(0.5, short_words, 3, 3000);
    t = words(t + 0.5, short_words, 3, 3000);
    words(t + 1.2, short_words, 3, 3000);
    bad |= write(dir, "speech-with-pauses",
                 "Three phrases, 500 ms then 1.2 s apart. Two Turns: a pause under 800 ms doesn't end one");

    start(4, 2.2);
    room();
    cough(0.6, 8000);
    bad |= write(dir, "cough", "One loud cough in a quiet room, under 200 ms of it loud. No Turn");

    start(5, 3.0);
    room();
    television(500);
    bad |= write(dir, "television", "A television that was on before the Radio went open. No Turn");

    start(6, 3.8);
    room();
    television(500);
    words(1.2, hello, 5, 6000);
    bad |= write(dir, "television-under-speech",
                 "Speech, 20 dB over a television that was already on. One Turn");
    return bad;
}
