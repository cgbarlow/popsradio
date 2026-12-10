// Voice activity for talk.html (talk-vad.js, #652): core/test_vad.c case by case, and every
// vector in core/vectors/vad/, read from there. Run: node --test talk/talk-vad.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Vad, vadLevel, VAD_STARTED, VAD_ENDED, VAD_FLOOR_MIN, VAD_FLOOR_FRAMES, VAD_ONSET_FRAMES,
  VAD_SHORTEST_FRAMES, VAD_RING_FRAMES, VAD_END_FRAMES, VAD_SAMPLES,
} from "./talk-vad.js";

const VECTORS = join(dirname(fileURLToPath(import.meta.url)), "..", "core", "vectors", "vad");

/** A Frame whose level is exactly a * a. */
function steady(a) {
  const f = new Int16Array(VAD_SAMPLES);
  for (let i = 0; i < VAD_SAMPLES; i++) f[i] = i % 2 ? -a : a;
  return f;
}
/** Hears n Frames of steady(a) and asserts that none says anything. */
function hearNone(v, a, n) {
  for (let i = 0; i < n; i++) assert.equal(v.frame(steady(a)), null);
}
/** Hears n Frames of steady(a), whatever they say. */
function hear(v, a, n) {
  for (let i = 0; i < n; i++) v.frame(steady(a));
}

const QUIET = 100; /* level 10000, the floor below */
const LOUD = 400; /* level 160000: 16x, just over 12 dB above it */
const ALMOST = 398; /* level 158404: just under */

// ---- the level and the floor

test("the level is the mean square", () => {
  assert.equal(vadLevel(steady(0)), 0);
  assert.equal(vadLevel(steady(100)), 10000);
  assert.equal(vadLevel(steady(-32768)), 1073741824);
  assert.equal(vadLevel(steady(32767)), 1073676289);
  /* Rounded down: one sample of 17 in a Frame of zeros is 289 / 320. */
  const f = new Int16Array(VAD_SAMPLES);
  f[7] = 17;
  assert.equal(vadLevel(f), 0);
  f[8] = -17;
  assert.equal(vadLevel(f), 1);
});

test("a codec 0 Frame's 640 little-endian bytes read as its samples", () => {
  for (const a of [0, 1, 255, 256, -1, -256, 12345, -32768, 32767]) {
    const s = steady(a);
    const bytes = new Uint8Array(s.buffer.slice(0));
    assert.equal(vadLevel(bytes), vadLevel(s), `a = ${a}`);
  }
  const s = new Int16Array(VAD_SAMPLES).map((_, i) => ((i * 7919) % 65536) - 32768);
  assert.equal(vadLevel(new Uint8Array(s.buffer)), vadLevel(s));
});

test("loud is more than 12 dB over the floor", () => {
  const v = new Vad();
  hearNone(v, QUIET, 20);
  assert.equal(v.floor, 10000);
  /* 12 dB is 15.849 times: 158404 is under 158490, 160000 is over. */
  hearNone(v, ALMOST, 60);
  assert.equal(v.state, "quiet");
  hearNone(v, LOUD, 2);
  assert.equal(v.state, "quiet");
  hearNone(v, LOUD, 1);
  assert.equal(v.state, "onset");
});

test("the floor never goes below its least", () => {
  const v = new Vad();
  hearNone(v, 0, 10);
  assert.equal(v.floor, VAD_FLOOR_MIN);
  /* 64 * 64 = 4096 is 16x the least floor: loud. 63 * 63 is not. */
  hearNone(v, 63, 20);
  assert.equal(v.state, "quiet");
  hearNone(v, 64, 3);
  assert.equal(v.state, "onset");
});

test("the floor is the quietest of the last 3 s", () => {
  const v = new Vad();
  /* The floor counts this Frame: steady noise from the start is never loud. */
  hearNone(v, LOUD, 20);
  assert.equal(v.floor, 160000);
  hear(v, QUIET, 1);
  hear(v, LOUD, VAD_FLOOR_FRAMES - 1);
  assert.equal(v.floor, 10000);
  hear(v, LOUD, 1); /* the quiet Frame is now 3 s back, and gone */
  assert.equal(v.floor, 160000);
});

// ---- starting

test("two loud Frames are not speech", () => {
  const v = new Vad();
  hearNone(v, QUIET, 20);
  for (let i = 0; i < 10; i++) {
    hearNone(v, LOUD, VAD_ONSET_FRAMES - 1);
    hearNone(v, QUIET, 1);
  }
  assert.equal(v.state, "quiet");
});

/** Hears quiet Frames, then loud ones until the Turn starts. Returns how many loud ones it took. */
function start(v, quiet) {
  hearNone(v, QUIET, quiet);
  for (let n = 1; n < 1000; n++) {
    const e = v.frame(steady(LOUD));
    assert.notEqual(e, VAD_ENDED);
    if (e === VAD_STARTED) return n;
  }
  assert.fail("never started");
}

test("a Turn starts after 200 ms of speech", () => {
  const v = new Vad();
  assert.equal(start(v, 20), VAD_SHORTEST_FRAMES);
  assert.equal(v.state, "turn");
  assert.equal(v.preroll, VAD_RING_FRAMES);
  /* It started once. */
  hearNone(v, LOUD, 30);
});

test("speech shorter than 200 ms is not a Turn", () => {
  const v = new Vad();
  hearNone(v, QUIET, 20);
  hearNone(v, LOUD, VAD_SHORTEST_FRAMES - 1);
  assert.equal(v.state, "onset");
  hearNone(v, QUIET, VAD_END_FRAMES - 1);
  assert.equal(v.state, "onset");
  hearNone(v, QUIET, 1); /* 800 ms after it: dropped, and nothing was sent */
  assert.equal(v.state, "quiet");
  hearNone(v, QUIET, 100);
});

test("speech with short gaps counts its loud Frames", () => {
  const v = new Vad();
  hearNone(v, QUIET, 20);
  hearNone(v, LOUD, 4);
  hearNone(v, QUIET, 5);
  hearNone(v, LOUD, 5);
  /* The tenth loud Frame since speech started. */
  assert.equal(v.frame(steady(LOUD)), VAD_STARTED);
  assert.equal(v.preroll, VAD_RING_FRAMES);
});

test("the Pre-roll is what was heard since the last Turn", () => {
  /* Just opened: only 2 Frames before the speech are in the ring. */
  const v = new Vad();
  assert.equal(start(v, 2), VAD_SHORTEST_FRAMES);
  assert.equal(v.preroll, 2 + VAD_SHORTEST_FRAMES);
  /* The Turn ends... */
  hearNone(v, QUIET, VAD_END_FRAMES - 1);
  assert.equal(v.frame(steady(QUIET)), VAD_ENDED);
  /* ...and speech comes again at once: the Frames before are in the last Turn. */
  assert.equal(start(v, 0), VAD_SHORTEST_FRAMES);
  assert.equal(v.preroll, VAD_SHORTEST_FRAMES);
  hearNone(v, QUIET, VAD_END_FRAMES - 1);
  assert.equal(v.frame(steady(QUIET)), VAD_ENDED);
  assert.equal(start(v, 1), VAD_SHORTEST_FRAMES);
});

// ---- ending

test("a Turn ends 800 ms after the last speech", () => {
  const v = new Vad();
  start(v, 20);
  /* Pauses up to 780 ms keep it going. */
  for (let i = 0; i < 3; i++) {
    hearNone(v, QUIET, VAD_END_FRAMES - 1);
    hearNone(v, LOUD, 1);
  }
  hearNone(v, QUIET, VAD_END_FRAMES - 1);
  assert.equal(v.frame(steady(QUIET)), VAD_ENDED);
  assert.equal(v.state, "quiet");
  hearNone(v, QUIET, 100);
});

test("a new Turn needs its own onset", () => {
  const v = new Vad();
  start(v, 20);
  hearNone(v, QUIET, VAD_END_FRAMES - 1);
  assert.equal(v.frame(steady(QUIET)), VAD_ENDED);
  hearNone(v, LOUD, VAD_ONSET_FRAMES - 1);
  hearNone(v, QUIET, 1);
  assert.equal(v.state, "quiet");
});

test("a steady noise ends once the floor reaches it", () => {
  const v = new Vad();
  hearNone(v, QUIET, 20);
  /* A television comes on: it is a Turn at first, as any sudden sound is... */
  assert.equal(start(v, 0), VAD_SHORTEST_FRAMES);
  /* ...until the floor is the television, when the last quiet Frame, 19, is 3 s back: Frame
   * 19 + 150 = 169. The Turn started at Frame 29, its last loud Frame is 168, and it ends 800 ms
   * after that. */
  hearNone(v, LOUD, 168 - 29);
  hearNone(v, LOUD, VAD_END_FRAMES - 1);
  assert.equal(v.frame(steady(LOUD)), VAD_ENDED);
  hearNone(v, LOUD, 300);
});

test("reset starts it fresh, as a new Vad", () => {
  const v = new Vad();
  start(v, 20);
  v.reset();
  const fresh = new Vad();
  assert.deepEqual({ ...v }, { ...fresh });
});

// ---- the vectors every Radio's voice activity passes

/** A 16 kHz, 16-bit mono WAV's data chunk, as codec 0 bytes. */
function wavData(path) {
  const w = readFileSync(path);
  assert.ok(w.length >= 12 && w.toString("latin1", 0, 4) === "RIFF" && w.toString("latin1", 8, 12) === "WAVE");
  let fmt = false;
  for (let at = 12; at + 8 <= w.length;) {
    const id = w.toString("latin1", at, at + 4);
    const size = w.readUInt32LE(at + 4);
    const body = at + 8;
    assert.ok(body + size <= w.length);
    if (id === "fmt ") {
      assert.equal(w.readUInt16LE(body), 1); /* PCM */
      assert.equal(w.readUInt16LE(body + 2), 1); /* mono */
      assert.equal(w.readUInt32LE(body + 4), 16000); /* 16 kHz */
      assert.equal(w.readUInt16LE(body + 14), 16); /* 16-bit */
      fmt = true;
    } else if (id === "data") {
      assert.ok(fmt);
      return new Uint8Array(w.buffer, w.byteOffset + body, size - (size % 2));
    }
    at += 8 + size + (size & 1);
  }
  assert.fail("no data");
}

const vectors = readdirSync(VECTORS).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();

test("core/vectors/vad has the vectors", () => {
  for (const name of ["silence", "speech", "speech-with-pauses", "cough", "television", "television-under-speech"])
    assert.ok(vectors.includes(name), name);
});

for (const name of vectors) {
  test(`vector ${name}: the same Turns as core/vad.c`, () => {
    const doc = JSON.parse(readFileSync(join(VECTORS, `${name}.json`), "utf8"));
    const data = wavData(join(VECTORS, `${name}.wav`));
    const frames = Math.floor(data.length / 2 / VAD_SAMPLES);
    assert.equal(doc.frames, frames);

    const v = new Vad();
    const turns = [];
    let started = -1;
    for (let f = 0; f < frames; f++) {
      const e = v.frame(data.subarray(f * VAD_SAMPLES * 2, (f + 1) * VAD_SAMPLES * 2));
      if (e === VAD_STARTED) {
        started = f;
        turns.push({ start: f, preroll: v.preroll });
      } else if (e === VAD_ENDED) {
        turns[turns.length - 1].end = f;
        /* The Turn lines up with the speech the vector was made with: it starts inside a
         * stretch of speech, and ends 800 ms after the end of one, give or take a Frame or two. */
        const last = f - VAD_END_FRAMES; /* the last loud Frame */
        assert.ok(doc.speech.some(([a, b]) => started >= a && started < b), `${name}: Turn starts in speech`);
        assert.ok(doc.speech.some(([, b]) => last >= b - 3 && last < b), `${name}: Turn ends after speech`);
        started = -1;
      }
    }
    assert.equal(started, -1, `${name}: a Turn is still on at the end`);
    assert.deepEqual(turns, doc.turns);
  });
}
