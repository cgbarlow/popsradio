# RFC 0012: Open mode, hands-free Turns

Status: accepted; folded into the spec by #667; amended by 0014 (a 3-second hold pauses, not a press)
Issue: #641
Authors: Chris Barlow (drafted by Chris's agent, for #640)

## Summary

Overline today has one way to talk: hold the talk button. This RFC adds **open mode**, the OPEN side of the radio's PUSH / OPEN switch. A Radio switched to OPEN by the person holding it sends `{"t":"open","on":true}`, and the Channel service tells every Member, `{"t":"open","who":3,"on":true}`, so every Radio can show that this one's microphone can hear. While open, the Radio starts a Turn itself when it hears speech and ends it soon after the speech stops: an **open Turn**. It is still one Talker at a time, by the Floor Overline already has, with one new Floor rule for open Turns: a pressed button beats an open microphone (the open Turn ends with a new reason, `yield`), an open Turn lasts at most 30 seconds, and an open Member waits 2 seconds after its own open Turn before it can take the Floor again. Nothing on the wire can open a Radio: there is no message that asks one to, and this RFC says no later version may add one. Silence never leaves the Radio. All of this stays `overline.v1`.

## Motivation

The radio Pop will hold has a PUSH / OPEN slide switch beside the orange button (Design Decisions; `index.html`'s "Hands-free, taking turns"; [Walkie-Talkie Beyond the R1](../Walkie-Talkie%20Beyond%20the%20R1%20Minimum%20Hardware.md#open-channel-mode)). It is for:

- **A Member who finds holding a button hard:** stiff fingers, a tremor, both hands busy, or simply forgetting to hold it while talking.
- **A Radio on a stand** in the room where someone spends the day, so family can say "Morning, Pop" and hear "Morning!" back without him reaching for anything.
- **A room-to-room link** within a home, for a while, such as a kitchen and a workshop.

Overline rules it out of this version in its Introduction: "Open (hands-free) mode, in which a Radio talks without a button held, needs its own Floor rule and is not part of this version." Three things are missing on the wire:

1. **Other Members can't know a Radio is open.** The design's fence is that the other end always sees it. Today there is nothing to carry it.
2. **The Floor rule assumes a person chose to talk.** A Turn holds the Floor until `end`, 1.5 s with no Frame or 60 s. An open Radio in a room with a television would take the Floor on its own and hold it, and a Member pressing their button would hear only the busy tone.
3. **The promise "nobody can switch the microphone on from somewhere else"** is true today because nothing on the wire touches the microphone. Open mode is the first thing that makes a microphone hear without a held button, so the spec must say, as a rule, that only the Radio itself can turn it on.

It affects every Radio: each shows when another Member is open, and each that can offer a switch (the radio's slide switch, an on-screen one on talk.html, the phone and the iPhone, a setting on the puck, and a touch-hold on the R1) sends open Turns.

## What is in place today

Every part was checked, so this RFC builds on what is there:

| Part | Today |
|---|---|
| Overline | No open mode. Floor first come first served; Turn ends on `end`, `silence` (1.5 s with no Frame), `limit` (60 s), `left`; 500 ms retake hold; no pre-emption; Pre-roll up to 1 s |
| Channel service | `SILENCE_MS`, `LIMIT_MS`, `RETAKE_HOLD_MS` in `service/src/channel.ts`, as the spec says |
| `core/` | `controls.c` reads the switch (`pr_controls_switch`) and changes nothing about talking. `ptt.c` and `preroll.c` are what an open state machine builds on. No voice-activity detection |
| The radio (Stage 2) | The board names the switch; its input drivers are stubs (#457). Spec #452 shows OPEN but talks only on the button |
| The puck | Two buttons, no switch |
| talk.html, phone, R1, iPhone | No open mode. The phone's `TalkToggle.kt` is press-to-start, press-to-end, still a pressed Turn |
{: title="Open mode today"}

Every Radio was also checked for an `end` reason it doesn't know, which `yield` will be (Compatibility, below).

## The change on the wire

### Terminology

Two terms join Terminology and `CONTEXT.md`:

> **Open**: a Member whose Radio is switched to OPEN by the person with it, so that its microphone can hear without the talk button held. Its Turns start and end by voice ({{open-mode}}).
>
> **Open Turn**: a Turn taken by an open Member, started when its Radio heard speech rather than by the talk button.

The Turn entry changes from "One hold of the talk button by the Talker" to "One hold of the talk button by the Talker, or one open Turn, from `granted` to `end`."

### Control Messages, From a Radio

One row joins the table:

| Message | When |
|---|---|
| `{"t":"open","on":true}` | The Radio's person switched it to OPEN, or resumed it from a pause. `on` is a boolean: `false` when they switch back to PUSH, it pauses, or it can no longer hear ({{open-mode}}) |

### Control Messages, From the Service: `open`

> ### open
>
> Sent to everyone on the Channel, the sender included, when a Member goes open or stops being open. See {{open-mode}}.
>
> ~~~ json
> {"t":"open","who":3,"on":true}
> ~~~
>
> | Field | Type | Meaning |
> |---|---|---|
> | `who` | integer | The Member's sender id |
> | `on` | boolean | `true` when it is open now, `false` when it is not |
> {: title="open"}

### joined

`members` gains one optional field:

> | Field | Type | Meaning |
> |---|---|---|
> | `members` | array of `{"id":integer,"name":string,"open":boolean}` | The Members on the Channel now, this Radio included. `open` is present, and `true`, only for a Member that is open |

`member` is unchanged: a Member that comes on the Channel is never open yet, and one that goes off stops being open.

### end (from the service)

`reason` gains one value:

> | `reason` | string | One of `end`, `silence`, `limit`, `left`, `yield` ({{turn-taking}}) |

### Turn-Taking

The bullets stay as they are for every Turn. A new subsection follows Pre-roll:

> ## Open Turns
>
> A Turn is an **open Turn** when the Member that sent its `floor` was open ({{open-mode}}) when the service got it. For an open Turn:
>
> - **A pressed button beats an open microphone.** While an open Turn holds the Floor, a `floor` from a Member that is not open MUST end the open Turn, with `end` reason `yield` to everyone, and then be answered `granted`, with `talking` to the others, as if the Floor had been free. The open Turn's Frames still in flight after its `end` are dropped. The Member whose open Turn yielded cannot take the Floor until the Turn that pre-empted it has ended and its retake hold (below) has passed. This is the only pre-emption in this version: a `floor` from an open Member, during any Turn, is answered `denied` as today, and so is a `floor` from a Member that is not open during a Turn that is not open.
> - **An open Turn lasts at most 30 seconds** from the grant (reason `limit`), in place of 60.
> - **After its own open Turn ends, for any reason, an open Member's `floor` waits 2 seconds**, in place of 500 ms, and is answered as the 500 ms rule says once the 2 seconds are up. Another Member's `floor` in that time is granted.
> - The 1.5-second silence rule and the rule for `left` are unchanged.
>
> A Turn's openness is fixed at its `floor`. A Member that goes open or stops being open during its own Turn does not change that Turn, except as {{open-mode}} says for `open` with `on:false`.

### Open Mode (a new section, after Notes)

> # Open Mode
>
> A Radio is **open** while the person with it has switched it to OPEN and it has not paused. An open Radio's microphone can hear without the talk button held, so this section is about who can turn that on, who knows, and what the Radio sends.
>
> **Only the Radio turns itself open.** A Radio MUST go open only by a control on the Radio itself, worked by the person with it: a physical switch, or a control on its own screen. It MUST NOT go open, or resume, because of anything it receives: a control message, a push, a Note, an HTTP answer or anything else. The service has no message that asks a Radio to open, and a later version of this protocol MUST NOT add one. The service MUST NOT send `open` for a Member other than in answer to that Member's own `open`, and never with `on:true` for a Member that did not send it.
>
> **Saying so.** A Radio sends `{"t":"open","on":true}` when it goes open, and `{"t":"open","on":false}` when it stops: the person switches back, it pauses ({{CLIENT-BEHAVIOUR}}), or it can no longer hear. A Radio MUST show that it is open, on itself, for as long as it is: a steady red light or a red OPEN band, as {{CLIENT-BEHAVIOUR}} sets out. A Radio MUST NOT send `open` with `on:true` while it does not show it.
>
> **The service's part.** On an `open` from a Member, the service records whether that Member is open and sends `{"t":"open","who":<its sender id>,"on":<on>}` to every Member on the Channel, the sender included. It drops the message, telling no one, if `on` is not a boolean, if the Member is already as `on` says, if the Member has sent 10 `open` messages in the last minute on this connection, or if the Channel is archived or deleted. A Member stops being open when its connection closes; the service sends no `open` then, since `member` with `present:false` says it. A Member is never open when it comes on the Channel, so on a reconnect a Radio that is still open sends `open` again.
>
> When a Member that holds an open Turn sends `open` with `on:false`, the service ends that Turn with reason `end`, as if it had sent `end`, then sends the `open`.
>
> **The receipt.** The sender's own `open` back is its receipt. A Radio MUST NOT treat itself as open, and MUST NOT start an open Turn, until it has its receipt. A Radio that sees none within 5 seconds stays closed and says so: a service that predates this RFC ignores `open`, and no other Member could see it.
>
> **What an open Radio sends.** An open Radio listens for speech itself, on the Radio. While it hears none, it sends no Frames and no `floor`. It MAY keep up to 300 ms of the most recent audio in memory, overwritten as it goes and never sent unless speech follows. When it hears speech and the Floor is free, it sends `floor`, and its Pre-roll ({{pre-roll}}) is that kept audio and what it captures until `granted`. Once granted, it sends Frames every 20 ms for as long as the Turn lasts, quiet or not ({{the-silence-rule-counts-frames}}), and sends `end` when it has heard no speech for a while ({{CLIENT-BEHAVIOUR}}), or before the open Turn's 30-second limit. If denied, it discards its Pre-roll quietly and listens again. While it plays another Member's Turn, and briefly after, it MUST NOT treat what its microphone hears as speech, so that it never sends what its own speaker played.
>
> **The talk button while open** is the Radio's own business ({{CLIENT-BEHAVIOUR}}). A Radio that lets its person talk by the button while open sends that Turn as an open Turn, since the Member is open.
>
> **Pushes and Transcripts.** An open Turn is a Turn: it is pushed ({{when-the-service-pushes}}), kept for replay ({{hearing-a-turn-from-its-start}}) and transcribed unless the Channel is Private or Transcripts are paused, exactly as any other Turn.

### Introduction

The line "Open (hands-free) mode, in which a Radio talks without a button held, needs its own Floor rule and is not part of this version" is replaced by a bullet in the outline:

> - **Open mode** lets a Radio take Turns by voice, hands-free, when the person with it switches it on at the Radio. Every Member sees that it is open, and a pressed button still beats it ({{open-mode}}).

## What a Radio shows and plays

This is client behaviour, for `docs/client-behaviour.md`, decided on the issue rather than here. It is here so both people see the whole of it. A new **Open mode** section:

- **Open, on this Radio:** the red light steady, or a red band reading OPEN, with the Channel's name, for as long as it is open. On the radio and the puck, the light is the microphone's; on a screen, the band. Never shown while paused.
- **Going open,** the Radio says or shows "Channel open to family. Everyone on this channel can hear you", naming the Channel, before it listens. **Closing,** "Channel closed". A Radio that can speak (talk.html, the phone and iPhone, with the platform's speech) says it; the R1, the puck and the radio show it and play a two-note chime, rising for open and falling for closed, until spoken Channel names come (#452).
- **Another Member open:** every Radio shows it beside that Member's name, "Pop · OPEN", wherever it lists who is on, and READY's line reads "Pop is open" while one is. A short line "Pop opened the Channel" or "Pop closed the Channel" shows for 5 s.
- **Voice activity** (starting values, to tune with Pop): a 300 ms ring; speech starts after 60 ms (3 Frames) above the noise floor plus 12 dB; the noise floor follows the quietest level over the last few seconds; the Turn ends 800 ms after the last speech; anything shorter than 200 ms of speech is not a Turn. The R1 and the iPhone may use the same values in their own code; `core/` has the reference, with test vectors every Radio's version must pass.
- **Half duplex:** while it plays a Turn and for 300 ms after the roger tail, the Radio's voice detection hears nothing.
- **Sounds in an open Turn:** no squelch chirp on `granted` and no busy tone on `denied` for an open Turn, since nobody pressed anything; the screen still shows TALKING in red. `yield` plays nothing on the open Radio; it shows LISTENING for the Member who pressed.
- **The talk button while open** pauses and resumes. Paused: the red light goes out, the Radio sends `open` `on:false`, shows PAUSED, and says or shows "Paused. Press to carry on". The radio's orange button and the puck's lower button do this; on a screen, the talk button reads "Pause" and "Carry on".
- **The quiet pause:** after 10 minutes with no Turn, the Radio's or anyone's, it pauses as above.
- **Where the switch is:** the radio's slide switch; OPEN in the puck's settings; an on-screen PUSH / OPEN switch by the talk button on talk.html, the phone and the iPhone; on the R1, a 2 s touch-hold on the screen's state word (open question 4). The radio's knobs are locked while open, so the microphone can't be turned onto another Channel.
- **Leaving the screen:** talk.html, the phone and the iPhone close OPEN (`on:false`, "Channel closed") when the page or app leaves the screen, and do not reopen by themselves (open question 5). A Radio off its Channel is not open, and on rejoining reopens only if its switch is still at OPEN and it was not paused.

## Compatibility and version

No version bump: this stays `overline.v1`.

- **`open` from a Radio** is a new control message. A service that predates it ignores a `t` it doesn't know, so the Radio gets no receipt, stays closed and says so. Nothing is sent hands-free to a service that can't tell the others.
- **`open` from the service** is a new control message, under the first Versioning exception. A Radio that predates it ignores it and does not show that a Member is open. The rollout below makes sure every Radio in the family shows it before any Radio offers the switch.
- **`open` in `joined`'s `members`** is a new field, which a Radio ignores when it doesn't know it.
- **`yield`** is a new value of an existing field. This needs an argument, as RFC 0011's list entries did. Every Radio was checked: talk.html's `endNote` shows "Pop's Turn ended" for a reason it doesn't know; the Android Radios pass `reason` through `onEnd` and branch on none; the iPhone's `EndReason` has `.other(String)`, which "still ends the Turn"; the firmware's `on_end` logs it. Every Radio ends the Turn on any `end`. A presser's own Turn is never yielded, so the Radio that sees `yield` for its own Turn is an open one, which knows it.
- **The open Floor rule** changes only Turns from open Members, and only open Radios send them. A Channel with no open Member behaves exactly as today.

**Rollout order.** Since an older Radio can't show that another is open, the clients that show `open` ship before any that sends it, and the switch tickets are blocked by the showing tickets. A family keeps its Radios current (they update themselves, or are the page).

## Tests

The service tickets add tests, against the Channel object as #585's did:

- `open` `on:true` from a Member goes to every Member, the sender included; a joiner gets `"open":true` for it in `joined`; `on:false` goes out the same way; a repeat of the same state, a non-boolean `on`, and the 11th in a minute are dropped; a close forgets it, and a rejoin is not open.
- No path in the service sends `open` with `on:true` for a Member that didn't ask.
- An open Member's `floor` makes an open Turn; one that is not open does not. An open Turn ends at 30 s with `limit`; a Turn that is not open still ends at 60 s.
- A `floor` from a Member that is not open, during an open Turn: `end` `yield` to everyone, then `granted` to the presser and `talking` to the others; the open Turn's late Frames are dropped; the yielded Member's `floor` is denied until the pressed Turn ends plus its hold.
- A `floor` from an open Member during an open Turn, or during a pressed Turn: `denied`, as today.
- After its own open Turn, an open Member's `floor` waits 2 s, and another Member's `floor` in that time is granted.
- `open` `on:false` during the Member's own open Turn ends it with `end`, then sends the `open`.
- Wake and notify pushes, replay and Transcripts for an open Turn are as for any Turn.

`core/` adds test vectors for voice activity: short recordings (speech, silence, a television, a cough, speech with pauses) with the expected start and end Frame for each, which every Radio's voice detection is checked against.

## Security and privacy

- **No remote listen, ever.** The rule that only the Radio turns itself open, and that no message can ask it to, is what keeps "nobody can switch the microphone on from somewhere else" true. It covers the service, the Portal, a push, a Note and another Member. The Portal may later show that a Radio is open; it can never set it.
- **The other end always knows.** A Radio won't go open without its receipt, so it is open only where every Member that knows `open` sees it. The rollout order covers Radios that don't know it yet.
- **The Radio always shows it:** the red light or band, and the spoken or shown "Channel open to family. Everyone on this channel can hear you". Pop chooses whether to use it, and the printed card says what the red light means.
- **Silence never leaves the Radio.** Voice detection runs on the Radio. The 300 ms ring is memory only and overwritten; nothing is sent between open Turns. What the service learns is what it learns of any Turn, and that the Member is open.
- **Bystanders.** An open microphone hears whoever is in the room, not only the person who switched it on. That is why the light is red and steady, the Radio announces itself, and it pauses after 10 quiet minutes. An open Turn is transcribed like any Turn unless the Channel is Private (open question 6); a family that wants no written record of a room uses Private.
- **What `open` exposes:** to Members of the Channel, which of them is open, and when it changed. To the service, the same. It is not kept: the service holds it in memory for the connection only and never logs it. Push services learn nothing new.
- **A stuck or noisy open Radio** can't hold a Channel: a pressed button ends its Turn at once, it can't hold the Floor past 30 s, and it waits 2 s between its Turns. Abuse within an Account is bounded as for any Member (RFC 0010).
- **Power and data.** An open Radio can't sleep; it is for a stand or a charger. Data is that of the speech it sends, about 21 MB an hour of talk at raw 16 kHz, much less with Opus, and nothing for silence.

## Alternatives

- **No wire change: open mode as client behaviour only.** A Radio could run voice detection and press its own button. It would break the fence that the other end sees it, and a television would lock out pressed Turns. The Introduction already says it needs its own Floor rule.
- **Voice detection on the service:** an open Radio streams every Frame and the service decides. Simpler Radios, but the microphone streams to a server all day, battery and data are spent on silence, and the promise is gone. Rejected.
- **`open` as a field on `floor`** (`{"t":"floor","open":true}`), with no Member state. The Floor rule would work, but nobody would know a Radio was open between its Turns, which is when it matters most.
- **`open` on `member`,** re-sent on each change. It would make `member` mean two things; a message of its own is clearer, and costs each Radio a few lines.
- **Deny a presser during an open Turn,** as today. A noisy room would keep the family on busy tones. Pre-emption is limited to this one case.
- **Queue the presser,** granting them when the open Turn ends. Overline has no queues, and the open Turn might run 30 s.
- **Full duplex,** both ends open and heard at once, like a call. It needs echo cancelling (Espressif's AFE: 820 KB and a third of a core, and a codec board with an echo reference) and a mixer, and it isn't a radio. Later, its own RFC.
- **Open on several Channels at once.** One open microphone, one Channel; the radio's knobs lock while open.

## Open questions

Each with a recommendation. Chris and Richard settle them in the PR.

1. **Pre-emption.** Recommendation: **yes**, a `floor` from a Member that isn't open ends an open Turn with `yield`. Alternative: deny, as today.
2. **Open Turn limit and retake hold.** Recommendation: **30 s and 2 s**, tuned after the week with Pop. Alternatives: 60 s and 500 ms as any Turn; 15 s.
3. **Group Channels.** Recommendation: **allowed**, as the site says ("Groups too, with care"), with the Channel named aloud on going open. Alternative: refuse `open` on a Channel with more than two Members, as the November council's first version had it.
4. **The R1's way in.** Recommendation: **a 2 s touch-hold on the screen's state word**, with the side button pausing and resuming, since the R1 is the Radio Pop tries first and the site says "The R1 stage will try OPEN as a hidden setting first". Alternative: no OPEN on the R1 in this version; or a double press of the side button (rejected: easy to do by accident, and the side button is talk).
5. **Leaving the screen.** Recommendation: talk.html, the phone and the iPhone **close OPEN when they leave the screen**, for now. A phone in a pocket shouldn't be an open microphone, and the platforms restrict background capture anyway. Alternative: stay open in the background behind the phone's ongoing notification.
6. **Transcripts of open Turns.** Recommendation: **as any Turn**: transcribed unless Private. Alternative: never transcribe an open Turn, to keep no written record of a room.
7. **Wake pushes for open Turns.** Recommendation: **yes, as any Turn**, within the 20-a-minute limit, so Pop calling hands-free reaches a sleeping iPhone. Revisit if a television wakes phones. Alternative: open Turns send `transcript` pushes but no `turn` or `wake` push.
8. **The quiet pause.** Recommendation: **10 minutes with no Turn**, the Radio's own or anyone's. Alternative: count only the Radio's own speech.
9. **Voice settings.** Recommendation: the starting values above live in `docs/client-behaviour.md`, not the wire, and are tuned with Pop.
10. **The word.** Recommendation: **open**, as the switch is printed, with **open Turn**. Alternatives: "hands-free", "VOX" (the ham word for voice-operated sending).

## Decision

Amended by [RFC 0014](0014-tap-to-line-up.md): decision 4's side button, and the talk button while open, now pause and resume by a 3-second hold, not a press.

Accepted on 8 December 2026 by Chris Barlow and Richard Fortune. PR #642 brought it in as a draft.

The open questions, each settled as recommended:

1. A `floor` from a Member that isn't open ends an open Turn, with `yield`.
2. An open Turn lasts at most 30 s, and an open Member waits 2 s after its own open Turn before it can take the Floor again. Both are tuned after the week with Pop.
3. Open mode is allowed on group Channels, and the Channel is named aloud on going open.
4. On the R1, a 2 s touch-hold on the screen's state word turns OPEN on, and the side button pauses and resumes it.
5. talk.html, the phone and the iPhone close OPEN when they leave the screen, for now.
6. An open Turn is transcribed as any Turn is, unless the Channel is Private.
7. An open Turn sends wake pushes as any Turn does, within the 20-a-minute limit.
8. The quiet pause comes after 10 minutes with no Turn, the Radio's own or anyone's.
9. The voice settings' starting values live in `docs/client-behaviour.md`, not the wire, and are tuned with Pop.
10. The word is **open**, with **open Turn**.
