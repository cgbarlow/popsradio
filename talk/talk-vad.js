// Voice activity for an open Radio (#652; docs/client-behaviour.md "Open mode"; RFC 0012): core/vad.c
// in JS, the same rules and the same whole-number arithmetic, so talk.html finds exactly the Turns
// every other Radio finds in core/vectors/vad/. One 20 ms Frame of 16 kHz PCM in, a decision out.
// No audio and no DOM: talk.html feeds it talk-mic-worklet.js's Frames (#653).
//
// A Frame's level is its mean square: the sum of its 320 samples squared, divided by 320 and
// rounded down. The noise floor is the lowest level of the last 3 s of Frames, this one included,
// but never below FLOOR_MIN. A Frame is loud when level * 1000 > floor * ABOVE_FLOOR_X1000 (12 dB).
// Speech starts after 3 loud Frames in a row; it is a Turn once 10 Frames of it have been loud,
// which says "started"; speech that goes quiet for 40 Frames before then is dropped. A Turn ends
// on the 40th quiet Frame after its last loud one, which says "ended".
//
// The sums stay exact in a JS number: a Frame's sum of squares is at most 320 * 2^30, under 2^53.

export const VAD_FRAME_MS = 20;
export const VAD_SAMPLES = 320;
export const VAD_RING_FRAMES = 15; /* the Pre-roll ring: 300 ms */
export const VAD_ONSET_FRAMES = 3; /* 60 ms loud starts speech */
export const VAD_END_FRAMES = 40; /* 800 ms quiet ends a Turn */
export const VAD_SHORTEST_FRAMES = 10; /* 200 ms of speech is a Turn */
export const VAD_FLOOR_FRAMES = 150; /* the floor follows the last 3 s */
export const VAD_ABOVE_FLOOR_X1000 = 15849; /* 10^(12/10) * 1000, rounded: 12 dB */
export const VAD_FLOOR_MIN = 256; /* about -62 dBFS */

export const VAD_STARTED = "started";
export const VAD_ENDED = "ended";

/** One Frame's samples: an Int16Array of 320, or a codec 0 Frame's 640 little-endian bytes. */
function sample(pcm, i) {
  if (pcm instanceof Int16Array) return pcm[i];
  const lo = pcm[2 * i], hi = pcm[2 * i + 1];
  return ((hi << 24) >> 16) | lo;
}

/** One Frame's level: the mean square of its 320 samples, rounded down. */
export function vadLevel(pcm) {
  let sum = 0;
  for (let i = 0; i < VAD_SAMPLES; i++) {
    const s = sample(pcm, i);
    sum += s * s;
  }
  return Math.floor(sum / VAD_SAMPLES);
}

export class Vad {
  constructor() { this.reset(); }

  /** Starts with no floor heard and no speech (pr_vad_init; the open machine's RESET_VAD). */
  reset() {
    this.levels = new Array(VAD_FLOOR_FRAMES).fill(0); /* the last 3 s of levels, a ring */
    this.next = 0;
    this.count = 0;
    this.state = "quiet"; /* "quiet", "onset" or "turn" */
    this.run = 0; /* loud Frames in a row, while quiet */
    this.speech = 0; /* loud Frames since speech started, before it is a Turn */
    this.quiet = 0; /* Frames since the last loud one, once speech has started */
    this.unsent = 0; /* Frames since the last Turn ended (or since reset), up to the ring's */
    this.level = 0; /* this Frame's, for a person tuning it */
    this.floor = 0;
    this.preroll = 0; /* on "started": how many Frames to send first from the ring, this one last */
  }

  /** Keeps level as the newest of the last 3 s and returns the quietest of them, at least the least. */
  floorWith(level) {
    this.levels[this.next] = level;
    this.next = (this.next + 1) % VAD_FLOOR_FRAMES;
    if (this.count < VAD_FLOOR_FRAMES) this.count++;
    let least = level;
    for (let i = 0; i < this.count; i++) if (this.levels[i] < least) least = this.levels[i];
    return least < VAD_FLOOR_MIN ? VAD_FLOOR_MIN : least;
  }

  /**
   * Hears one Frame. "started": a Turn starts with this Frame, and this.preroll is how many Frames
   * to send first from the Pre-roll ring, this one the last of them: up to VAD_RING_FRAMES, and
   * never a Frame an earlier Turn sent. From then on every Frame goes in the Turn, up to and
   * including the one that says "ended". null: nothing to say.
   */
  frame(pcm) {
    this.level = vadLevel(pcm);
    this.floor = this.floorWith(this.level);
    const loud = this.level * 1000 > this.floor * VAD_ABOVE_FLOOR_X1000;
    if (this.unsent < VAD_RING_FRAMES) this.unsent++;

    switch (this.state) {
      case "quiet":
        this.run = loud ? this.run + 1 : 0;
        if (this.run < VAD_ONSET_FRAMES) return null;
        this.state = "onset";
        this.speech = this.run;
        this.quiet = 0;
        break;

      case "onset":
        if (loud) {
          this.speech++;
          this.quiet = 0;
        } else if (++this.quiet === VAD_END_FRAMES) {
          this.state = "quiet"; /* too short to be a Turn: nothing was sent */
          this.run = 0;
          return null;
        }
        break;

      case "turn":
        if (loud) {
          this.quiet = 0;
        } else if (++this.quiet === VAD_END_FRAMES) {
          this.state = "quiet";
          this.run = 0;
          this.unsent = 0; /* every Frame so far went in this Turn */
          return VAD_ENDED;
        }
        return null;
    }

    if (this.speech < VAD_SHORTEST_FRAMES) return null;
    this.state = "turn";
    this.quiet = 0;
    this.preroll = this.unsent;
    return VAD_STARTED;
  }
}
