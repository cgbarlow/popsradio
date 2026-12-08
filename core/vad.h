/* Voice activity for an open Radio (docs/client-behaviour.md, "Open mode"; RFC 0012): one 20 ms
 * Frame of 16 kHz PCM in, a decision out. Pure: no allocation, no OS calls, no floating point,
 * so every Radio's port can give the same Frames as this one. The vectors in vectors/vad/ check it.
 *
 * A Frame's level is its mean square, in whole numbers: the sum of its 320 samples squared,
 * divided by 320 and rounded down. The noise floor is the lowest level of the last 3 s of Frames,
 * this one included, but never below PR_VAD_FLOOR_MIN. A Frame is loud when its level is more than
 * the floor plus 12 dB: level * 1000 > floor * PR_VAD_ABOVE_FLOOR_X1000.
 *
 * Speech starts after 3 loud Frames in a row (60 ms). It is a Turn once 10 Frames of it (200 ms)
 * have been loud, so a cough is never sent: that Frame says PR_VAD_STARTED. Speech that goes quiet
 * for 800 ms (40 Frames) before then is dropped. A Turn ends on the 40th quiet Frame after its
 * last loud one, which says PR_VAD_ENDED.
 *
 * The values are the starting ones in client-behaviour.md, to tune with Pop. A change to them
 * changes the vectors' expected Frames: make vad-vectors writes them again. */
#ifndef PR_VAD_H
#define PR_VAD_H

#include <stddef.h>
#include <stdint.h>

#include "frame.h"

#define PR_VAD_FRAME_MS 20
#define PR_VAD_RING_MS 300       /* the Pre-roll ring: what a Turn may send from before it started */
#define PR_VAD_ONSET_MS 60       /* speech starts after this long loud */
#define PR_VAD_END_MS 800        /* a Turn ends this long after the last speech */
#define PR_VAD_SHORTEST_MS 200   /* less speech than this is not a Turn */
#define PR_VAD_FLOOR_MS 3000     /* "the last few seconds" the noise floor follows */
#define PR_VAD_ABOVE_FLOOR_DB 12 /* loud is more than the floor plus this */
/* 10^(12/10) * 1000, rounded: 12 dB as a ratio of mean squares, in thousandths. Recompute it with
 * PR_VAD_ABOVE_FLOOR_DB. */
#define PR_VAD_ABOVE_FLOOR_X1000 15849u
/* The lowest the floor goes: a level of 256 is about -62 dBFS (16 in amplitude), so a Radio in
 * digital silence, or a very quiet room, needs more than a breath to hear speech. */
#define PR_VAD_FLOOR_MIN 256u

#define PR_VAD_RING_FRAMES (PR_VAD_RING_MS / PR_VAD_FRAME_MS)         /* 15 */
#define PR_VAD_ONSET_FRAMES (PR_VAD_ONSET_MS / PR_VAD_FRAME_MS)       /* 3 */
#define PR_VAD_END_FRAMES (PR_VAD_END_MS / PR_VAD_FRAME_MS)           /* 40 */
#define PR_VAD_SHORTEST_FRAMES (PR_VAD_SHORTEST_MS / PR_VAD_FRAME_MS) /* 10 */
#define PR_VAD_FLOOR_FRAMES (PR_VAD_FLOOR_MS / PR_VAD_FRAME_MS)       /* 150 */

typedef enum { PR_VAD_NONE, PR_VAD_STARTED, PR_VAD_ENDED } pr_vad_event;

typedef enum { PR_VAD_QUIET, PR_VAD_ONSET, PR_VAD_TURN } pr_vad_state;

typedef struct {
    uint32_t levels[PR_VAD_FLOOR_FRAMES]; /* the last 3 s of levels, a ring */
    size_t next, count;
    pr_vad_state state;
    unsigned run;    /* loud Frames in a row, while quiet */
    unsigned speech; /* loud Frames since speech started, before it is a Turn */
    unsigned quiet;  /* Frames since the last loud one, once speech has started */
    unsigned unsent; /* Frames since the last Turn ended (or since init), up to the ring's */
    uint32_t level, floor; /* this Frame's, for a person tuning it */
} pr_vad;

/* Starts with no floor heard and no speech. */
void pr_vad_init(pr_vad *v);

/* One Frame's level: the mean square of its PR_PCM16_SAMPLES samples, rounded down. */
uint32_t pr_vad_level(const int16_t *pcm);

/* Hears one Frame of PR_PCM16_SAMPLES samples. PR_VAD_STARTED: a Turn starts with this Frame, and
 * *preroll (if not NULL) is how many Frames to send first from the Pre-roll ring, this one the
 * last of them: up to PR_VAD_RING_FRAMES, and never a Frame an earlier Turn sent. From then on
 * every Frame goes in the Turn, up to and including the one that says PR_VAD_ENDED. */
pr_vad_event pr_vad_frame(pr_vad *v, const int16_t *pcm, unsigned *preroll);

#endif
