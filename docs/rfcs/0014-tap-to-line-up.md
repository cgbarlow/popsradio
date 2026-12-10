# RFC 0014: Tap to line up, your turn in 5 seconds, and hold 3 seconds to pause

Status: accepted; folded into the spec by #731
Issue: #718
Authors: Chris Barlow (drafted by Chris's agent, for #681)

Amends: RFC 0013's Line (hold to wait, and no open Radio in the Line) and RFC 0012's pause (a press of the talk button).

## Summary

On a Line up Channel a person no longer holds the talk button to wait in **the Line**: they **tap** it to join, and tap again to leave. That works the same on an **open** Radio, which RFC 0013 kept out of the Line: its tap joins the Line, though its voice still never does. When a waiter's turn comes, its Radio plays **two chirps**, and its person has **5 seconds** to start: hold the button on a PUSH Radio ("Your turn: hold to talk"), or just talk on an open one. With no start in 5 s the Floor passes to the next in the Line and the one who missed it is out ("Missed your turn"). Holding the button the whole time still works: that Radio talks the moment the Floor arrives. On the wire, `granted` gains **`within`**, the milliseconds the service will wait for the Turn's first Frame, present only on a Turn handed over from the Line; the service waits 5 s for that first Frame in place of 1.5 s; a `floor` with `line:true` from an open Member now joins the Line; and a waiter whose `open` changes leaves it. Separately, an open Radio **pauses and resumes by a 3-second hold** of its talk button, on every Radio and both Taking turns settings, in place of a press. All of this stays `overline.v1`.

## Motivation

Chris decided on 8 December, after RFC 0013 was accepted and its Line built (#688, #709, #716, #717), to change how the Line feels and how open mode pauses:

1. **Holding a button for up to a minute is hard,** for the very people open mode is for: stiff fingers, a tremor, both hands busy. RFC 0013 chose hold-to-wait because "holding until the chirp is what a radio already teaches", and listed tap-to-join as the alternative "if holding proves hard". It does: on a Line up Channel a Turn can run 60 s, and the third in line may hold for two of them.
2. **Line up is an open-mode thing.** The Channels that choose Line up are the ones with an open Radio on them, so that Pop isn't cut off mid-sentence. RFC 0013 kept open Radios out of the Line entirely, so Pop, on his open Radio, could never say "me next" while his grandson talked: he had to wait for silence and hope his voice got in first. An open Radio needs a way to line up too, and it can't be its voice (stale by the time the Floor comes, and half duplex keeps it deaf while the Turn plays). Its talk button is the obvious way.
3. **A tap can't both line up and pause.** RFC 0012 gave the talk button of an open Radio one job: pause and resume. Once a tap lines up on a Line up Channel, pausing needs a different gesture, and Chris wants one gesture on every Radio and both settings, so that Pop learns one thing: **hold for 3 seconds to pause, and again to carry on.**

What is missing on the wire:

- **A Turn from the Line assumes its person is ready.** The service grants the first in the Line and ends the Turn with `silence` if no Frame comes in 1.5 s. A person who tapped and put the Radio down needs longer than that to pick it up, hear two chirps and press, or for an open Radio's voice detection to hear them start.
- **The Radio can't tell a Turn from the Line from any other grant** with certainty, nor how long the service will wait for it, and an open Radio may be granted while its person hasn't said a word.
- **An open Member's `floor` with `line:true` is `denied`** today, so an open Radio has no way into the Line.

## What is in place today

| Part | Today |
|---|---|
| Overline | RFC 0012 and 0013 folded (#667, #705). The Line: `floor` `line:true` from a Member not open joins; `end` or a close leaves; the first is granted at once when a Turn ends; 1.5 s silence rule from the grant; at most 5; an open Member's `floor` is `denied` |
| Channel service | The Line in `service/src/channel.ts` (#688, PR #713): `joinLine`, `leaveLine`, `passFromLine`, `lineOrDeny`, and `onFloor` refusing an open Member's `line:true`. `armSilence` counts `SILENCE_MS` from every grant. The `turn` push goes at `granted` |
| `core/` | `ptt.c` has `PR_IN_LINE` and sends `floor` with `PR_ACT_FLOOR_LINE` on a press, and `end` on release (#690, #709); `turns.c` gives "You're next. Keep holding". `open.c`: `PR_OPEN_EV_BUTTON` pauses and resumes at once (#648, #675) |
| talk.html | Hold to wait in the Line (#692, PR #717); at OPEN the talk button reads Pause and Carry on (#653, PR #703) |
| Android | Hold to wait, shared, on the phone (#694, PR #716); the phone's PUSH / OPEN switch with a tap to pause (#656, PR #701); the R1 goes open by a touch-hold and its side button pauses (#658, PR #702) |
| iPhone | PUSH / OPEN and tap to pause in PR #704 (#661), not yet merged; the Line (#698) not built |
| The puck | Open (#663) and the Line (#700) not built |
{: title="The Line and the pause today"}

Every Radio that sends `line:true` today was checked, for Compatibility below: talk.html sends it only when not open (`talk/talk-radio.js`, `t.line && !t.open`); Android sends it only from a press (`TurnSender.waitInLine`), and a press on an open Radio goes to `OpenMode` as a pause; `core/open.c` sends a plain `floor`. No Radio sends `line:true` while open.

## Decided

Chris settled these on 8 December 2026; they are not open questions:

1. **Line up is an open-mode thing.** On a Line up Channel an open Radio joins the Line by tapping its talk button, and leaves it by tapping again. When its turn comes it hears two chirps and its open microphone has the Floor: its person just talks, and voice detection starts the open Turn. With no speech in 5 s, the Floor passes to the next in the Line and it is out of the Line ("Missed your turn"). Its open Turn ends as any open Turn does. While someone talks, an open Radio's voice never cuts in on a Line up Channel (no `yield`); its person taps to wait.
2. **A PUSH Radio on a Line up Channel taps to line up too:** a tap while someone talks joins (one soft tick, "You're 2nd in line"), and another tap leaves. When its turn comes: two chirps and "Your turn: hold to talk" for 5 s; holding within the 5 s talks as normal; otherwise the Floor passes on and it is out ("Missed your turn"). Holding the button the whole time still works: it talks the moment the Floor arrives.
3. **When nobody is waiting,** an open Radio takes the Floor by voice, first come first served, as now.
4. **An open Radio pauses by a 3-second hold of its talk button, and resumes by the same,** on every Radio, on Break in and Line up Channels alike. A tap no longer pauses. On the R1 the side button is its talk button; its 2 s touch-hold on READY still opens and closes.
5. **The service waits up to 5 s for the first Frame of a Turn handed over from the Line,** in place of 1.5 s.

## The change on the wire

Written to fold into `docs/protocol.md` as it stands after RFC 0013.

### Terminology

The **Line** entry becomes: "On a Line up Channel, the Members waiting for the Floor, in the order they asked, at most 5. A Member joins it with a tap of the talk button, open or not, and stays in it until it taps again or its turn comes; the first in it is granted the Floor the moment the Turn ends, and has 5 seconds to start."

### Control Messages, From a Radio

The `floor` `line:true` row becomes:

| Message | When |
|---|---|
| `{"t":"floor","line":true}` | As `floor`, from a Radio that can wait in the Line: its person pressed or tapped the talk button, open or not, never its voice. It shows its place, and captures nothing while it waits ({{the-line}}). A Radio that does not send `line:true` is never put in the Line |

The `end` row gains: "or, from a Member in the Line, its person tapped to leave the Line".

### granted

`granted` gains one field:

~~~ json
{"t":"granted","limit":60000,"within":5000}
~~~

| Field | Type | Meaning |
|---|---|---|
| `within` | integer | Present only on a Turn from the Line ({{the-line}}): milliseconds from now in which the service must get this Turn's first Frame, or it ends with `silence`. 5000 |
{: title="granted"}

`talking` is unchanged: the other Members learn the Turn has started as for any Turn, and hear it from its first Frame.

### Turn-Taking

The silence bullet gains: "or, for a Turn from the Line, **5 seconds** from the grant until its first Frame ({{the-line}})".

**Open Turns**: the sentence "a `floor` from an open Member, during any Turn, is answered `denied` as today" gains "except that on a Line up Channel one with `line:true` joins the Line ({{the-line}})".

### The Line (replacing RFC 0013's subsection)

On a **Line up** Channel ({{taking-turns}}):

- **Joining.** A `floor` with `line:true`, open or not, while another Member holds the Floor, MUST put the sender at the back of the Line, and the service sends `line` to everyone. The sender gets no `denied`: its own id in `line` is its answer. A `floor` from a Member already in the Line changes nothing and is not answered. A Radio sends `line:true` only for its person's press or tap, never because its microphone heard speech.
- **Not joining.** A `floor` without `line:true`, an open Radio's voice among them, and a `floor` when the Line already holds **5** Members, are answered `denied`, as on a Break in Channel. No `floor` ends another's Turn: there is no `yield` on a Line up Channel.
- **Staying.** A Member stays in the Line until it sends `end`, its `open` changes, its connection closes, or its turn comes. Nothing else from the Radio is needed to stay: its person may let go of the button, or never have held it.
- **Leaving.** A Member in the Line leaves it when it sends `end` (its person tapped to leave), when the service records an `open` from it, either way, or when its connection closes. The service sends `line` to everyone; for an `open`, it sends the `open` first, then `line`.
- **Passing the Floor.** When a Turn ends, for any reason, and the Line is not empty, the service sends `end` as usual, then grants the first in the Line at once, as if the Floor had been free (`granted` with `within`, to it; `talking` to the others), then sends `line` with the rest. The retake hold does not hold back the Line: it applies only to `floor`s that are not in it. The ended Talker that asks again while others hold the Floor joins the back of the Line.
- **A Turn from the Line** is a Turn like any other, with the same limit, counted from the grant, except that the service waits up to **5 seconds** from the grant for its first Frame, in place of 1.5, and says so in `granted`'s `within`. After its first Frame the 1.5-second silence rule applies as to any Turn. With no Frame in the 5 seconds, the Turn ends with `end` reason `silence`, the next in the Line is granted, and the Member that missed its turn is out of the Line. Its openness is fixed at its `floor`, as for any Turn: a waiter whose `open` changed has left the Line.
- **A tap that crosses the Turn's end.** A `floor` with `line:true` from an **open** Member, when the Floor is free (at once, or when a retake hold lets it through), is granted as a Turn from the Line, with `within`: it came from a tap, so its person may not yet be talking. One from a Member that is not open is granted as any `floor`, without `within`: its person is holding the button.
- **Changing the setting.** As RFC 0013: when the Channel becomes Break in, each Member in the Line is answered `denied` with the Talker's id, the service sends `line` with an empty `order`, then `turns`. When it becomes Line up, the service sends `turns`; the Line starts empty.

A Radio that sends `line:true` shows its place in the Line and does not capture while it waits. On `granted` with `within` it starts afresh: a PUSH Radio captures from the moment its button is down, which may be already; an open Radio listens for speech and sends its kept audio and Frames once it hears it, as for any open Turn ({{open-mode}}). How it cues its person is in {{CLIENT-BEHAVIOUR}}.

On a **Break in** Channel, `line:true` is ignored: the `floor` is answered as if it had no `line`.

### Open Mode

**What an open Radio sends** gains: "Granted a Turn from the Line ({{the-line}}), it sends nothing until it hears speech, then its kept audio and Frames as for any open Turn, within `granted`'s `within`. While it waits in the Line it sends no `floor` for speech."

**The talk button while open** gains: "On a Line up Channel, a tap of it joins and leaves the Line ({{the-line}}). Whatever else it does, it MUST NOT send `floor` or Frames for what the microphone hears outside the rules above."

### When the Service Pushes

The `turn` push sentence becomes: "**A `turn` push** goes when the service sends `granted`, or, for a Turn from the Line, when it gets that Turn's first Frame, to:". A Turn from the Line that is missed pushes nothing.

### Example Turn

A third example, after RFC 0013's: on a Line up Channel, Ann (1) is talking. Bob (2, PUSH) taps: `floor` `line:true`, everyone gets `line` `[2]`, and Bob lets go. Pop (3, open) taps: everyone gets `line` `[2,3]`. Ann lets go: `end` `who:1`; Bob gets `granted` with `limit` 60000 and `within` 5000, the others `talking` `who:2`, everyone `line` `[3]`. Bob's Radio chirps twice and shows "Your turn: hold to talk"; Bob has left the room. 5 seconds later: `end` `who:2` reason `silence`; Pop gets `granted` with `limit` 30000 and `within` 5000, the others `talking` `who:3`, everyone `line` `[]`. Pop's Radio chirps twice; he says "Is that Bob gone?" 1.4 s later, and his first Frames go out, with his kept audio first. The `turn` push for Pop's Turn goes now.

## What a Radio shows and plays

For `docs/client-behaviour.md`, decided on issues, not the wire. It replaces RFC 0013's "Pressing on a Line up Channel", "Letting go while in line" and "`granted` from the Line" rules, and RFC 0012's "The talk button while open". The words and sounds marked † are open question 4.

**On a Line up Channel, while someone else talks:**

- **A tap (or a press) of the talk button joins the Line.** The Radio sends `floor` with `line:true`. No busy tone: one soft tick, the in-line tone. LISTENING stays green with the Talker's name, plus a line: "You're next" or "You're 2nd in line" †. The talk button reads IN LINE, with "Tap to leave" †. The Radio plays the Talker's Turn as usual and captures nothing.
- **A PUSH Radio acts on the press,** as today, since its Pre-roll starts on the press when the Floor is free. **An open Radio acts on the release,** of a press shorter than 3 s, so that a 3 s hold to pause never lines it up first.
- **Letting go stays in the Line.** Nothing is sent.
- **Another tap leaves the Line,** quietly: the Radio sends `end`, and the line goes.
- **Pausing an open Radio that waits** leaves the Line: it sends `end`, then `open` `on:false`.

**When the Turn ends and it's this Radio's turn** (`granted` with `within`):

- **Two chirps,** the squelch chirp twice, close together †, and TALKING. The roger beep of the Turn that just ended is skipped on this Radio.
- **A PUSH Radio** shows "Your turn: hold to talk" †, with the seconds left from `within`. If the button is already held, it talks at once, as RFC 0013 had it. Otherwise a hold within the window talks as normal: its Frames go from the press, and the hint goes.
- **An open Radio** shows "Your turn: go ahead" † and listens: voice detection starts the open Turn as usual, which ends as any open Turn does. Half duplex holds as ever: it hears nothing while its chirps play and 300 ms after, all within the 5 s.
- **With no start in the window,** the service ends it with `silence`. The Radio shows "Missed your turn" † for 5 s, with no sound, and is out of the Line. A tap joins again at the back.

**Everyone else:**

- **A Turn from the Line, before its first Frame,** shows as any `talking` before its first Frame does. If it ends with no Frame, nothing plays: no kerchunk, no roger beep.
- **"Next: Bob, Cat"** and the Talker's "Bob is waiting" as RFC 0013, including Members who are open.

**An open Radio, on any Channel:**

- **Hold the talk button for 3 seconds to pause, and again to carry on.** The screen shows the hold filling over the 3 s †; at 3 s, the pause or resume happens as RFC 0012 has it (PAUSED and the falling chime, or the rising chime and OPEN), with "Paused. Hold for 3 seconds to carry on". Letting go before 3 s cancels it. On the R1 the side button does this; on the puck, the lower button; on a screen, the on-screen talk button, and on talk.html the space bar.
- **A tap of an open Radio's talk button that does nothing else** shows a hint for 3 s, with no sound: "Just talk. Hold for 3 seconds to pause" (open question 1). That is a tap on a Break in Channel, or on a Line up Channel when nobody is talking.
- **A tap on a paused Radio** shows "Paused. Hold for 3 seconds to carry on" (open question 2).
- **The quiet pause** after 10 minutes is unchanged.

## Compatibility and version

No version bump: this stays `overline.v1`.

- **`within` on `granted`** is a new field, which a Radio ignores when it doesn't know it.
- **`floor` `line:true` from an open Member** was `denied` and now joins the Line. Only a Radio that sends it while open sees the change, and none does today (What is in place today): talk.html, Android and `core/` all send a plain `floor` while open. So no older open Radio is ever put in the Line by this.
- **A Radio built to RFC 0013,** holding to wait, keeps working unchanged on a service built to this: it sends `end` when its person lets go, which still leaves the Line; when its turn comes the button is held, so its Frames go at once, well inside the 5 s; it ignores `within`. A family can mix Radios that hold and Radios that tap on one Channel.
- **An older Radio that never sends `line:true`** sees nothing new: it is `denied` on a Line up Channel as today, and only ever sees `within` on someone else's `granted`, which it never gets.
- **An `open` change from a waiter now leaves the Line.** Only open Radios change `open`, and before this none could be in the Line. A Radio built to RFC 0013 that switches to OPEN while it holds to wait was already outside what RFC 0012 lets the talk button do; it now leaves the Line and sees `line` say so.
- **The service's 5 s wait** is longer, never shorter, than 1.5 s, so no Radio's Turn ends sooner than before.
- **The `turn` push for a Turn from the Line** goes a little later, at its first Frame. Push payloads are unchanged.
- **A Radio built to this on a service built only to RFC 0013** would tap and let go, stay in the Line (that service only takes it out on `end` or a close), and be granted without `within`, then lose the Turn after 1.5 s. The rollout below prevents it; as a fallback, a Radio granted from the Line with no `within` while its button is up sends `end` at once, so the next is granted, and shows "Missed your turn". An open Radio's tap on that service is `denied`, which shows WAIT as `denied` always does.

**Rollout order.** The service ships first (`within`, the 5 s wait, open Members in the Line, a waiter's `open` change, the push timing). Then, on each Radio, first a PUSH Radio taps to line up and gets its your-turn window; then, in one change, an open Radio pauses by the 3 s hold and taps to line up, so that no open Radio's tap ever both pauses and lines up. Until its second change, an open Radio pauses by a tap and stays out of the Line, as RFC 0013 has it.

## Tests

The service ticket adds tests, against the Channel object as #688's did:

- On a Line up Channel, a `floor` `line:true` from an open Member during another's Turn joins the Line and sends `line`; an open Member's plain `floor` is `denied` as before; the sixth is `denied` whether open or not.
- A waiter that sends nothing after joining stays in the Line, and is granted when the Turn ends.
- A Turn from the Line gets `granted` with `within` 5000; a pressed grant when the Floor was free, and every Break in grant, has none.
- A Turn from the Line with no Frame in 5 s ends `silence` at 5 s, not 1.5 s; the next in the Line is granted with `within`; the one that missed is not in the `line` that follows. A Frame at 4.9 s keeps the Turn, and from then 1.5 s of no Frame ends it.
- `end` from a waiter takes it out and sends `line`; `open` `on:true` or `on:false` from a waiter sends `open`, then `line` without it.
- A `floor` `line:true` from an open Member when the Floor is free is granted with `within`; from a Member that is not open, without.
- The `turn` push for a Turn from the Line goes at its first Frame, and a missed one sends none.
- A Turn from the Line's `limit` counts from the grant: 60000 or 30000 in `granted`.
- On a Break in Channel, every existing Floor and open Floor test passes unchanged, and no `granted` carries `within`.

`core/` adds tests for the tap in `ptt.c` and `open.c`, the 3 s hold, and the your-turn window, by table as #690's did.

## Security and privacy

- **No microphone opens that wasn't open.** An open Radio in the Line is an open Radio as RFC 0012 has it: shown red, announced, sending nothing until it hears speech in its own Turn. A PUSH Radio captures only while its button is held, as ever; a tap to line up captures nothing.
- **The 5 s window sends nothing by itself.** An open Radio granted from the Line sends no Frame until its voice detection hears speech; a PUSH Radio none until its button is down. Silence still never leaves the Radio.
- **A Line can't hold a Channel for long.** Each waiter whose person has gone costs the Channel at most 5 s before the next is granted, and is then out: at most 25 s for a full Line of five, once. A waiter leaves the Line when it taps, pauses, changes `open` or drops off.
- **A tap is easier than a hold, so a Line is easier to join by accident:** a knock in a pocket. The cost is a missed turn of at most 5 s, the two chirps say what happened, and the Radio is then out of the Line. Phones close OPEN when they leave the screen (RFC 0012) and their talk button is on the screen.
- **What the Line exposes** is unchanged: to Members of the Channel, who waits, now including open Members. In memory only, never logged or kept.
- **The pause needs 3 s of intent.** A pause stops an open microphone, so making it slower is the safe direction only for resuming. Pausing is slower too, but the switch to PUSH, leaving the screen, and the quiet pause after 10 minutes all still close or pause at once. Nothing on the wire can pause or resume a Radio, as before.

## Alternatives

- **Keep hold to wait** (RFC 0013). Chris decided against it: holding for a minute is hard, and an open Radio had no way into the Line.
- **A boolean on `granted`** (`"line":true`) in place of `within`. It says the same, but the Radio would hard-code 5 s for its countdown and the service's wait, as RFC 0013 argued against for `limit`. `within` carries the number, and is what tells a Radio built to this that the service is too.
- **A new `end` reason, `missed`,** for a Turn from the Line with no first Frame. Every Radio would show something for it, and older Radios a generic line, under RFC 0012's argument for `yield`. But the Radio that missed already knows (it got `within` and sent no Frame), and the others only need to know the Turn ended. `silence` is what happened.
- **The Radio sends `end` when its own 5 s run out.** The service must still end it if the Radio is gone, so the service's deadline is the rule; a Radio sends nothing when its window lapses.
- **A new `leave` message for a tap out.** `end` from a waiter already leaves the Line (RFC 0013). Reusing it costs nothing and older services already understand it.
- **A `release` message,** so the service knows whether the button is held. The service doesn't need to know: holding or not, the Radio talks when its turn comes or misses it.
- **The Turn's limit counted from the first Frame.** Fairer by up to 5 s, but `limit` goes out in `granted` before the first Frame, and the countdown would jump. 5 s of a 30 s or 60 s Turn is small.
- **An open Radio's voice joins the Line,** as an automatic "me next". Its speech would be stale when the Floor came, half duplex keeps it deaf while the Turn plays, and a television would line it up. Chris decided its voice never cuts in, and a tap lines it up.
- **The waiting window only for open Radios,** with PUSH Radios held to the 1.5 s rule. A PUSH Radio that tapped needs the window just as much.
- **Pause by a double tap, or by a 2 s hold** as the R1's touch-hold to open. A double tap is easy to make by accident on a Line up Channel, where single taps line up and leave. 3 s is clearly different from a press to talk or a tap, and Chris chose it.
- **Pause stays a tap on Break in Channels,** and only Line up needs the hold. Pop would have to know the Channel's setting to know what his button does. One gesture everywhere.

## Open questions

Each with a recommendation. Chris and Richard settle them in the PR.

1. **A tap on an open Radio that doesn't line up** (on a Break in Channel, or on Line up when nobody talks). Recommendation: **it does nothing but show, for 3 s and with no sound, "Just talk. Hold for 3 seconds to pause"**, so the button never seems broken and teaches the hold. Alternatives: it talks as a pressed open Turn while held (RFC 0012 allowed that, but then a 3 s hold would talk for 3 s before pausing); on Break in a tap still pauses (one gesture would mean two things by Channel).
2. **A tap on a paused Radio.** Recommendation: **it does nothing but show "Paused. Hold for 3 seconds to carry on"**. A paused Radio is not open, but making its button push-to-talk would make every hold to resume start a Turn first. Alternative: a paused Radio talks by its button like a PUSH Radio, and resumes only by its switch.
3. **The 5 s and 3 s values.** Recommendation: **5 s for the your-turn window, on the wire as `within`, and 3 s for the pause hold, in `docs/client-behaviour.md`**, both tuned after the week with Pop. The Radio counts its window from `granted` by `within`, so a press at 4.9 s may still miss by the message's flight: accepted. Alternatives: 8 s for the window, for a Radio across the room; 2 s for the hold, as the R1's touch-hold.
4. **The sounds and words.** Recommendation: your turn is **the squelch chirp twice, 120 ms apart**, on both PUSH and open Radios (one chirp stays a plain grant); the lines are **"You're next" / "You're 2nd in line"** with the button reading **IN LINE · Tap to leave**; **"Your turn: hold to talk"** (PUSH) and **"Your turn: go ahead"** (open), with the seconds left; **"Missed your turn"** for 5 s with no sound; the 3 s hold shows a filling ring or bar on screens and the puck, with no sound until the pause or resume chime. Alternatives: a distinct rising two-note "your turn" tone in place of the double chirp; a low tone on a missed turn.
5. **Where the 3 s hold applies on the R1.** Recommendation: **the side button only**; a 3 s touch on the screen's state word stays nothing, since the 2 s touch-hold there opens and closes, and two holds on one word would be confused. Alternative: both.

## Decision

Accepted on 9 December 2026 by Chris Barlow and Richard Fortune. PR #719 brought it in as a draft.

The open questions, each settled as recommended:

1. A tap on an open Radio that doesn't line up only shows "Just talk. Hold for 3 seconds to pause" for 3 s, with no sound.
2. A tap on a paused Radio only shows "Paused. Hold for 3 seconds to carry on"; it doesn't start a Turn.
3. The your-turn window is 5 s, on the wire as `within`; the pause hold is 3 s, in `docs/client-behaviour.md`. Both are tuned after the week with Pop.
4. Your turn is the squelch chirp twice, 120 ms apart; "You're next" / "You're 2nd in line" with IN LINE · Tap to leave; "Your turn: hold to talk" (PUSH) and "Your turn: go ahead" (open), with the seconds left; "Missed your turn" for 5 s, silent; a filling ring or bar during the 3 s hold.
5. On the R1 the 3 s hold works on the side button only.
