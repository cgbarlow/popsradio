#include "vad.h"

#include <stdbool.h>

void pr_vad_init(pr_vad *v) {
    v->next = v->count = 0;
    v->state = PR_VAD_QUIET;
    v->run = v->speech = v->quiet = v->unsent = 0;
    v->level = v->floor = 0;
}

uint32_t pr_vad_level(const int16_t *pcm) {
    uint64_t sum = 0;
    for (int i = 0; i < PR_PCM16_SAMPLES; i++) sum += (uint64_t)((int32_t)pcm[i] * pcm[i]);
    return (uint32_t)(sum / PR_PCM16_SAMPLES);
}

/* Keeps level as the newest of the last 3 s and returns the quietest of them, at least the least. */
static uint32_t floor_with(pr_vad *v, uint32_t level) {
    v->levels[v->next] = level;
    v->next = (v->next + 1) % PR_VAD_FLOOR_FRAMES;
    if (v->count < PR_VAD_FLOOR_FRAMES) v->count++;
    uint32_t least = level;
    for (size_t i = 0; i < v->count; i++)
        if (v->levels[i] < least) least = v->levels[i];
    return least < PR_VAD_FLOOR_MIN ? PR_VAD_FLOOR_MIN : least;
}

pr_vad_event pr_vad_frame(pr_vad *v, const int16_t *pcm, unsigned *preroll) {
    v->level = pr_vad_level(pcm);
    v->floor = floor_with(v, v->level);
    bool loud = (uint64_t)v->level * 1000 > (uint64_t)v->floor * PR_VAD_ABOVE_FLOOR_X1000;
    if (v->unsent < PR_VAD_RING_FRAMES) v->unsent++;

    switch (v->state) {
    case PR_VAD_QUIET:
        v->run = loud ? v->run + 1 : 0;
        if (v->run < PR_VAD_ONSET_FRAMES) return PR_VAD_NONE;
        v->state = PR_VAD_ONSET;
        v->speech = v->run;
        v->quiet = 0;
        break;

    case PR_VAD_ONSET:
        if (loud) {
            v->speech++;
            v->quiet = 0;
        } else if (++v->quiet == PR_VAD_END_FRAMES) {
            v->state = PR_VAD_QUIET; /* too short to be a Turn: nothing was sent */
            v->run = 0;
            return PR_VAD_NONE;
        }
        break;

    case PR_VAD_TURN:
        if (loud) {
            v->quiet = 0;
        } else if (++v->quiet == PR_VAD_END_FRAMES) {
            v->state = PR_VAD_QUIET;
            v->run = 0;
            v->unsent = 0; /* every Frame so far went in this Turn */
            return PR_VAD_ENDED;
        }
        return PR_VAD_NONE;
    }

    if (v->speech < PR_VAD_SHORTEST_FRAMES) return PR_VAD_NONE;
    v->state = PR_VAD_TURN;
    v->quiet = 0;
    if (preroll) *preroll = v->unsent;
    return PR_VAD_STARTED;
}
