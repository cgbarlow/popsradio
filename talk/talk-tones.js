// When the Line's two chirps play (RFC 0014, #743): the squelch chirp, a 120 ms gap, the chirp
// again, as the phone, the R1 (Sounds.chirpTwice()) and the iPhone play them. talk.js plays them
// and holds the microphone shut until they've played; the open machine adds its 300 ms after.

export const CHIRP_MS = 60; /* the squelch chirp: core/sounds.h's 1000 Hz for 60 ms */
export const CHIRP_TWICE_GAP_MS = 120; /* the silence between the two chirps, as Sounds.CHIRP_TWICE_GAP_MS */

/** "chirp-twice"'s chirps: each one's start and length in ms, from when it's played. */
export const CHIRP_TWICE = [
  { at: 0, ms: CHIRP_MS },
  { at: CHIRP_MS + CHIRP_TWICE_GAP_MS, ms: CHIRP_MS },
];

/** How long "chirp-twice" plays, to the end of its second chirp: 240 ms. */
export const CHIRP_TWICE_MS = CHIRP_MS + CHIRP_TWICE_GAP_MS + CHIRP_MS;
