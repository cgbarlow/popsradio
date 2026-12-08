# core

The plain C that the ESP32 Radio shares with any other C build: no allocation, no OS calls. Each module is a `.c` and `.h` pair with its own `test_*.c`.

```sh
make -C core test        # every test_*.c, under ASan and UBSan
make -C core wavs        # the Radio sounds as WAVs in core/out/, to listen to
make -C core vad-vectors # writes vectors/vad/ again, after a change to vad.c's values
```

## Voice activity vectors

`vad.c` is the reference voice activity for open mode ([client-behaviour.md, Open mode](../docs/client-behaviour.md#open-mode)). Every Radio that has its own (talk.html, the Android Radios, the iPhone) is checked against the recordings in [`vectors/vad/`](vectors/vad/), and has to hear the same Turns in them as `test_vad.c` does.

Each `name.wav` there, 16 kHz 16-bit mono, has a `name.json` beside it:

```json
{
  "what": "Three phrases, 500 ms then 1.2 s apart. Two Turns: a pause under 800 ms doesn't end one",
  "frames": 280,
  "speech": [[25, 64], [88, 127], [187, 226]],
  "turns": [
    {"start": 34, "preroll": 15, "end": 166},
    {"start": 196, "preroll": 15, "end": 265}
  ]
}
```

A port's test does this for every `.json` in the folder:

1. Read the WAV's samples, and cut them into Frames of 320, numbered from 0. Leave out a part Frame at the end; there are `frames` whole ones.
2. Start a fresh detector and give it each Frame in turn.
3. Check that its Turns are exactly `turns`: each starts at Frame `start`, asking for `preroll` Frames from the ring (that Frame included), and ends at Frame `end`. An empty `turns` means it never starts one.

`speech` is where speech was put in the recording, for a person to check `turns` against. A port doesn't test it.

To get the same Frames as `vad.c`, a port does its sums the way `vad.h` says, in whole numbers and with no floating point: a Frame's level is its samples squared, summed, divided by 320 and rounded down; it is loud when `level * 1000 > floor * 15849`. The sums fit in a 64-bit integer, and in a JavaScript number. talk.html converts the microphone's floats to 16-bit samples first, as it does to send them.

What they cover:

| Vector | What it checks |
|---|---|
| `silence` | Digital silence, then a quiet room: the floor's least value, so room noise is never speech |
| `speech` | One phrase: a Turn starts 200 ms into the speech, with the whole 300 ms ring as Pre-roll, and ends 800 ms after it |
| `speech-with-pauses` | A 500 ms pause stays in the Turn; a 1.2 s pause ends it, and the next phrase is a new Turn |
| `cough` | A loud cough starts speech (60 ms loud) but is under 200 ms, so it is never a Turn |
| `television` | A television on from the start: the floor follows it, so it never starts a Turn |
| `television-under-speech` | Speech well over a television that was already on is still a Turn |

The rules each have their own test in `test_vad.c` too, on made-up Frames.

The recordings are made by [`tools/vad_vectors.c`](tools/vad_vectors.c), the same every time: a buzz with harmonics for voiced syllables, noise for the room and the cough, a chord and hiss for the television. A recording of a real room can join them: add its WAV and a `.json` with its `turns` as `vad.c` hears them, checked by ear, and its name to `test_vad.c`'s list. Changing a value in `vad.h` changes the expected Frames: run `make -C core vad-vectors`, listen, and every port follows.
