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

## Open mode

`open.c` is the state machine of an open Radio ([Overline, Open Mode](../docs/protocol.md#open-mode); [client-behaviour.md, Open mode](../docs/client-behaviour.md#open-mode)): events in, actions out, like `ptt.c`, with the time in milliseconds on every event. talk.html, the Android Radios and the iPhone follow it exactly, and their tests can be `test_open.c`'s.

While the switch is at OPEN, the talk button goes to it and not to `ptt.c`, as `BUTTON_DOWN` and `BUTTON_UP`. The microphone goes into `vad.c` only while `pr_open_hearing()` is true, and what `vad.c` hears comes back as `SPEECH_STARTED` and `SPEECH_ENDED`. `members.c`'s `PR_MEMBERS_ACT_MINE` on an `open` with `on` true is the `RECEIPT`.

**The talk button** ([client-behaviour.md, Open mode and Taking turns](../docs/client-behaviour.md#open-mode); RFC 0014). Held for 3 s it pauses, or carries on when paused, at 3 s and not on the release; `pr_open_hold_ms` is how far the hold has gone, for a ring or bar to fill over the 3 s, with no sound. Let go before 3 s, it is a tap, and an open Radio acts on the release, so a 3 s hold never lines it up first. A tap:

- on a Line up Channel while another Member talks, joins the Line: `SEND_FLOOR` with `FLOOR_LINE`, `{"t":"floor","line":true}`, and no capture;
- in the Line, leaves it: `SEND_END`, quietly; granted from it and not yet talking, gives the turn up the same way;
- paused, shows `PAUSED_HINT`, "Paused. Hold for 3 seconds to carry on", for 3 s, and starts nothing;
- after no receipt came, tries again, as a 3 s hold does;
- anything else (a Break in Channel, Line up with nobody talking, its own Turn, waiting for the receipt) shows `TAP_HINT`, "Just talk. Hold for 3 seconds to pause", for 3 s, with no sound.

Turn `pr_open_line_up` on while `pr_turns.line_up` is true, and only on a Radio that shows the 3 s hold, as RFC 0014's rollout asks: the hold and the tap come in one change. After every `line` and `joined`, send `pr_turns_ptt_event`'s event as `NEXT_IN_LINE`, `IN_LINE` or `NOT_IN_LINE`; after every `granted`, `YOUR_TURN` when `pr_turns_grant_event` gives `PR_EV_YOUR_TURN`, and `GRANTED` otherwise; while `your_turn`, `WINDOW_PASSED` once `pr_turns_window` gives 0. While `next` is true, skip the roger of the Turn that ends, so the chirps are heard clearly. Your turn shows "Your turn: go ahead" (`PR_OPEN_YOUR_TURN_WORDS`) with `pr_turns_window`'s seconds; `MISSED_TURN` calls `pr_turns_missed`.

| State | Meaning | Hears | Shows OPEN |
|---|---|---|---|
| `CLOSED` | Switch at PUSH, off the Channel, or no receipt came | no | no |
| `WAITING` | Sent `open` on; up to 5 s for the receipt | no | yes, before sending |
| `LISTENING` | Open: speech asks for the Floor | yes | yes |
| `ASKING` | Sent `floor`; capturing into the Pre-roll | yes | yes |
| `TALKING` | An open Turn: sending Frames | yes | yes |
| `MUTED` | Open, but hearing nothing: something is playing, or it's within 300 ms of the speaker going quiet, or 2 s of its own Turn ending | no | yes |
| `PAUSED` | A 3 s hold, or 10 quiet minutes: `open` off; "Paused. Hold for 3 seconds to carry on" | no | PAUSED |
| `YOUR_TURN` | Granted from the Line, its chirps played: speech starts the open Turn | yes | yes |

| From | Event | Actions | To |
|---|---|---|---|
| `CLOSED` (switch at OPEN, on the Channel) | `SWITCH_ON`, `LINK_UP`, or a tap or 3 s hold after no receipt | `SHOW_OPEN`, `SEND_OPEN_ON` | `WAITING` |
| `WAITING` | `RECEIPT` | `CHIME_OPEN` (or the spoken words) | `MUTED`, until `PLAYED` and 300 ms |
| `WAITING` | 5 s pass | `SEND_OPEN_OFF`, `SHOW_CLOSED`, `NO_RECEIPT` | `CLOSED` |
| `LISTENING` | `SPEECH_STARTED` | `SEND_FLOOR`, `START_CAPTURE` | `ASKING` |
| `ASKING` | `GRANTED` | `FLUSH_PREROLL` (no chirp) | `TALKING` |
| `ASKING` | `DENIED` | `STOP_CAPTURE`, `DISCARD_PREROLL` (no busy tone) | `LISTENING`, or `MUTED` if another's Turn is on |
| `ASKING` | `SPEECH_ENDED` | `STOP_CAPTURE`, keeping the Pre-roll; a later `GRANTED` gives `FLUSH_PREROLL`, `SEND_END` | `ASKING` |
| `TALKING` | `SPEECH_ENDED`, or 29 s from `GRANTED` | `STOP_CAPTURE`, `SEND_END` | `MUTED` for 2 s |
| `TALKING` | `END_MINE` (`limit`, `silence`, `yield`: any reason) | `STOP_CAPTURE`, and nothing plays | `MUTED` for 2 s |
| `LISTENING` | `OTHER_TALKING` | none | `MUTED` until `OTHER_END`, then `PLAYED` (or 8 s), then 300 ms |
| `MUTED` | all of the above has passed | `RESET_VAD` | `LISTENING`, or `YOUR_TURN` |
| any open state | 3 s from `BUTTON_DOWN`, still held | `end` and the Pre-roll as needed (`SEND_END` too in the Line or its turn), `SEND_OPEN_OFF`, `SHOW_PAUSED` | `PAUSED` |
| `LISTENING`, `MUTED` | 10 minutes since the last Turn, anyone's, or since the receipt | `SEND_OPEN_OFF`, `SHOW_PAUSED` | `PAUSED` |
| `PAUSED` | 3 s from `BUTTON_DOWN`, still held | `SHOW_OPEN`, `SEND_OPEN_ON` | `WAITING` |
| `PAUSED` | `BUTTON_UP` before 3 s | `PAUSED_HINT` | `PAUSED` |
| `LISTENING`, `MUTED`, Line up, another talking | `BUTTON_UP` before 3 s | `SEND_FLOOR` with `FLOOR_LINE`. No capture | the same, in the Line |
| any open state, not in the Line, nothing above | `BUTTON_UP` before 3 s | `TAP_HINT` | the same |
| in the Line | `IN_LINE`, `NEXT_IN_LINE` | `IN_LINE_TONE` the first time only | in the Line |
| in the Line, or its turn | `BUTTON_UP` before 3 s | `SEND_END`, quietly | out of it; `YOUR_TURN` to `LISTENING` |
| in the Line, after its own id came | `NOT_IN_LINE` | none | out of it |
| in the Line | `DENIED` (the Line is full, or a service with no open Members in it) | `BUSY`: the busy tone and WAIT | out of it |
| in the Line, `LISTENING` | `SPEECH_STARTED` | none: in the Line its voice sends no `floor` | `LISTENING` |
| in the Line | `YOUR_TURN` | `CHIRP_TWICE` | `MUTED` until `PLAYED` (or 8 s) and 300 ms, then `YOUR_TURN` |
| in the Line | `GRANTED` (a service with no `within`) | `SEND_END`, `MISSED_TURN` | out of it |
| `YOUR_TURN` | `SPEECH_STARTED` | `START_CAPTURE`, `FLUSH_PREROLL`: the ring as Pre-roll, then live; no `floor` | `TALKING`, to 29 s from `granted` |
| `YOUR_TURN`, or `MUTED` for its chirps | `END_MINE` (`silence`), or `WINDOW_PASSED` | `MISSED_TURN`; nothing sent | `LISTENING`, or `MUTED` |
| any open state | `SWITCH_OFF` | `end` and the Pre-roll as needed, `SEND_OPEN_OFF`, `SHOW_CLOSED`, `CHIME_CLOSED` (only `SHOW_CLOSED` from `PAUSED`) | `CLOSED` |
| any open state | `LINK_DOWN` | `STOP_CAPTURE` and `DISCARD_PREROLL` as needed, `SHOW_CLOSED`; nothing sent | `CLOSED`, reopened by `LINK_UP` (a `PAUSED` Radio stays `PAUSED`) |

Carry out a call's actions in ascending bit order, as `open.h` numbers them: OPEN shows before `open` on goes, capture stops before `end`, and `end` goes before `open` off. `PLAYED` is the caller's: the speaker has gone quiet, with the playout drained and the roger tail or the announcement done. A `PLAYED` during another's Turn is a gap in the playout and doesn't count. Send `TICK` at least every 100 ms; the timers are checked after every event, so a port may check them on any event instead.

Nothing but `SWITCH_ON`, the talk button with the switch at OPEN (a 3 s hold, or a tap after no receipt), and a `LINK_UP` with the switch at OPEN and not paused ever gives `SEND_OPEN_ON`; `test_open.c` checks that nothing received does.

## Taking turns, the Line and the countdown

`turns.c` reads RFC 0013's and RFC 0014's fields ([Overline, The Countdown, The Line and Taking Turns](../docs/protocol.md#the-countdown); [client-behaviour.md, The countdown and Taking turns](../docs/client-behaviour.md#the-countdown)), and `ptt.c` taps to wait in the Line and takes its turn. Pure and allocation-free, with the caller's own millisecond clock. talk.html, the Android Radios and the iPhone follow the same rules, and their tests can be `test_turns.c`'s.

Give `pr_turns_read` every control message from the service; it picks out `joined`, `granted`, `talking`, `end`, `turns` and `line`, and says what changed. What a port must copy:

- **`limit`** in `granted`, `talking` and `joined` (only with a `talking` that is a sender id) is a whole number of milliseconds from 0 to 86400000; anything else, or none, is no countdown for that Turn. The Turn ends at the time the message came plus `limit`, by the Radio's own clock. `end` clears it.
- **The countdown** is the seconds left rounded up, shown only from 10 down to 1: 10,000 ms left shows 10, 10,001 shows nothing, 9,001 shows 10, 9,000 shows 9, 1 shows 1, and 0 shows nothing. The same for the Talker's own Turn (the big figures) and another's ("Pop · 8 s left", with " · OPEN" after the name while it is open).
- **`within`** in `granted` is your turn from the Line, read as `limit` is: a whole number of milliseconds from 0 to 86400000; anything else, or none, is a plain grant. Its window ends at the time `granted` came plus `within`, by the Radio's own clock; `end` closes it. `pr_turns_window` is the seconds left, rounded up, as the countdown but with no upper bound: 5,000 ms left shows 5, 4,000 shows 4, 1 shows 1, and 0 shows nothing.
- **`turns`** in `joined` and `mode` in the `turns` message: `"line-up"` is Line up; any other value, or none, is Break in. A `turns` that changes it shows "Taking turns is now Line up" (or "Break in") for 5 s, with no sound; a change to Break in empties the Line. `joined` shows no such line.
- **`line`** in `joined` (read only when its `turns` is Line up) and `order` in the `line` message are the Line, first first; an entry that isn't a sender id is skipped. This Radio's place is where its own `you` is, 1 being next.
- **The lines:** "You're next", "You're 2nd in line" (3rd, 4th, 5th), cut from the end; LISTENING's "Next: Bob, Cat" and the Talker's "Bob is waiting" ("Bob and Cat are waiting", "Bob and 2 more are waiting") name the others in the Line in order, leaving out this Radio and any Member not on the table. "Your turn: hold to talk" while the window is open, with `pr_turns_window`'s seconds as the big figures; "Missed your turn" for 5 s from `pr_turns_missed`, with no sound.

The talk button: turn `pr_ptt_line_up` on while `pr_turns.line_up` is true, and only once the Radio shows the Line, as RFC 0013's rollout asks; off, the machine is exactly as it was. After every `line` and `joined`, send the event `pr_turns_ptt_event` gives: `NEXT_IN_LINE`, `IN_LINE` or `NOT_IN_LINE`. After every `granted`, send the one `pr_turns_grant_event` gives: `YOUR_TURN` with `within`, `GRANTED` without. While in `YOUR_TURN`, send `WINDOW_PASSED` once `pr_turns_window` gives 0. On `MISSED_TURN`, call `pr_turns_missed`.

A PUSH Radio acts on the press: a tap joins the Line, letting go stays in it, and the next press leaves it.

| From | Event | Actions | To |
|---|---|---|---|
| `LISTENING` (Line up) | `DOWN` | `SEND_FLOOR` with `FLOOR_LINE`: `{"t":"floor","line":true}`. No capture | `IN_LINE` |
| `READY` (Line up) | `DOWN` | `SEND_FLOOR` with `FLOOR_LINE`, `START_CAPTURE`, as any press | `REQUESTING` |
| `REQUESTING`, held | `IN_LINE`, `NEXT_IN_LINE` | `STOP_CAPTURE`, `DISCARD_PREROLL`, `IN_LINE_TONE` | `IN_LINE` |
| `REQUESTING`, let go | `IN_LINE`, `NEXT_IN_LINE` | `DISCARD_PREROLL`, `IN_LINE_TONE`: it stays in the Line, as a tap | `IN_LINE` |
| `IN_LINE` | `IN_LINE`, `NEXT_IN_LINE` | `IN_LINE_TONE` the first time only: one soft tick, never the busy tone | `IN_LINE` |
| `IN_LINE` | `UP` | none: letting go stays in the Line | `IN_LINE` |
| `IN_LINE`, let go | `DOWN` | `SEND_END`, quietly: another tap leaves | `READY` or `LISTENING` |
| `IN_LINE` | `END_OTHER` | none when next in the Line, since `granted` follows; `ROGER` otherwise | `IN_LINE` |
| `IN_LINE`, held | `YOUR_TURN` | `START_CAPTURE`, `FLUSH_PREROLL` (empty: it starts afresh), `CHIRP_TWICE` | `TALKING` |
| `IN_LINE`, let go | `YOUR_TURN` | `CHIRP_TWICE`. No capture | `YOUR_TURN` |
| `IN_LINE`, held | `GRANTED` (a service with no `within`) | `START_CAPTURE`, `FLUSH_PREROLL`, `CHIRP` | `TALKING` |
| `IN_LINE`, let go | `GRANTED` (a service with no `within`) | `SEND_END`, `MISSED_TURN`: the next is granted at once | `READY` |
| `IN_LINE` | `DENIED` (the Line is full, or the Channel became Break in) | `BUSY` | `WAIT` while held; `READY` or `LISTENING` let go |
| `IN_LINE`, after its own id came | `NOT_IN_LINE` | none | `WAIT` while held; `READY` or `LISTENING` let go |
| `IN_LINE`, before its own id came | `NOT_IN_LINE` | none: that `line` was sent before its `floor` arrived | `IN_LINE` |
| `IN_LINE` | `LINK_DOWN` | none | `NO_LINK` |
| `YOUR_TURN` | `DOWN` | `START_CAPTURE`, `FLUSH_PREROLL`: its Frames go from the press | `TALKING` |
| `YOUR_TURN` | `END_MINE` (`silence`: the service had no Frame in the window), or `WINDOW_PASSED` | `MISSED_TURN`; nothing sent | `READY` |
| `YOUR_TURN` | `LINK_DOWN` | none | `NO_LINK` |

`IN_LINE` shows as LISTENING, green with the Talker's name, plus the place line; the talk button reads IN LINE, with "Tap to leave", where it has words. `YOUR_TURN` shows as TALKING, red, with "Your turn: hold to talk" and the window's seconds; it captures nothing until a press. `CHIRP_TWICE` is the squelch chirp twice, 120 ms apart, in place of `CHIRP`; `MISSED_TURN` makes no sound. `PR_IN_LINE` and `PR_YOUR_TURN` come last in `pr_state`, after `PR_LISTENING`, so a port's table of screens by state (the puck's `SCREEN_CONNECTING` is `PR_LISTENING + 1`) has to make room for them when it turns `pr_ptt_line_up` on. An open Radio taps to wait in the Line too, with `open.c`'s own table above (Open mode).
