# RFC 0011: Notes, typed words on a Channel

Status: accepted; folded into the spec by #615
Issue: #598
Authors: Chris Barlow (drafted by Chris's agent, for #596)

## Summary

A Member can only reach its Channel by holding the talk button. This RFC adds **Notes**: words a Member types and sends to its Channel, shown with the Channel's Transcripts, in time order, marked as typed. A Radio sends `{"t":"note","text":"On my way"}` on the connection it already has open. The Channel service gives the Note its sender's name and a time, `at`, sends it to every Member on the Channel as a `note` message, the sender included, and keeps it beside the Transcripts. A Note needs no Floor, and is sent at once, even in the middle of someone's Turn. It rides every path a Transcript does: the `transcripts` list on joining, `/transcripts` for older ones, the Turn lookup, the `transcript` push and `elsewhere`. On a Private Channel a Note is sent but not kept. It is at most 500 characters, on one line, and a Member may send at most 20 a minute. All of this stays `overline.v1`, under the first and third Versioning exceptions and the rule that a Radio ignores fields it doesn't know.

## Motivation

Pop's Radio now writes down every Turn (Transcripts, #119), and every Radio shows them. But there is no way to put words on a Channel except by speaking. That leaves out:

- **A Member who can't talk just now**: in a meeting, a library, beside a sleeping baby, on a noisy bus. Today they can read the Channel but not answer it.
- **A Member who is deaf or hard of hearing, or who can't speak clearly.** Transcripts let them follow a Channel; Notes let them take part in it.
- **Short, exact things**: an address, a phone number, a shopping list item, a door code. Spoken, these come out of transcription garbled.
- **Quiet replies**: "OK", "On my way", "Call me", without taking the Floor from the Talker or making every Radio play a Turn.

Chris asked for it on #596: "allow people the ability to send typed messages directly (ie. not hold to talk, just sending a message) that would show up in the same way as transcript messages do."

It affects every Radio with a keyboard (talk.html, the Android phone, the iPhone) as a sender, and every Radio with a screen (those, plus the R1 and the puck) as a reader.

## What each Radio does with Transcripts today

Every Radio was checked, so that this RFC builds on what is there:

| Radio | Shows its Channel's Transcripts | Reads a `transcripts` entry with no `spurt` | Has a keyboard |
|---|---|---|---|
| talk.html | Yes, a scrolling list, live and from `transcripts` (`talk/talk-transcript.js`) | Shows it: `keptList` needs only `text` and `at` | Yes |
| Android phone | Yes (`Transcript.kt`, `PhoneRadio.kt`) | Skips it: `Transcript.entry` needs `who`, `spurt`, `text` | Yes |
| R1 | Yes, the newest under the screen state (`MainActivity.kt`) | Skips it, as the phone | A 2.88" touch screen; typing is possible but hard |
| iPhone | Yes (`TranscriptsController.swift`) | Skips it: `Lossy<Transcript>` drops an entry that fails to decode, and `spurt` is required | Yes |
| The puck | No: it shows only the screen state and, from #508, the `elsewhere` line | Ignores the list | No: one button |
{: title="Transcripts on each Radio today"}

None checks `spurt` when it shows or orders a Transcript; it is used only in logs. Every Radio already shows an `elsewhere` line and a pushed `transcript` as "Pat: Dinner's ready" from `name` and `text`, with no `spurt`.

## The change on the wire

### Terminology

A new term joins Terminology and `CONTEXT.md`:

> **Note**: words a Member types and sends to its Channel, instead of holding the talk button. A Note is not a Turn: it needs no Floor, and has no audio, no `spurt` and no Transcript. Radios show it with the Transcripts, in time order.

### Control Messages, From a Radio

One row joins the table:

| Message | When |
|---|---|
| `{"t":"note","text":"On my way"}` | The Member sent a Note ({{notes}}) |

### Control Messages, From the Service: `note`

> ### note
>
> Sent to everyone on the Channel, the sender included, as soon as the service has a Member's Note. See {{notes}}.
>
> ~~~ json
> {"t":"note","who":3,"name":"Bob","text":"On my way","at":1764792060000}
> ~~~
>
> | Field | Type | Meaning |
> |---|---|---|
> | `who` | integer | The sender's sender id |
> | `name` | string | The sender's name at the time |
> | `text` | string | The words, as the service keeps them |
> | `at` | integer | When the service got it, in milliseconds since 1970-01-01T00:00:00Z. Unique within a Channel, among Transcripts and Notes together |
> {: title="note"}

It has the fields of `transcript` but `spurt`, so a Radio can show it with the same code.

### Notes (a new section, after Transcripts Paused)

> # Notes
>
> A Member sends a **Note** by sending `{"t":"note","text":...}` on its connection to the Channel. A Note does not need the Floor and does not touch it: the service handles it at once, whether or not someone holds the Floor, and it MUST NOT delay `granted`, `talking`, a Frame or `end`. A Talker may send one too.
>
> **What the service does with it.** The service first makes `text` one line: it replaces each run of white space, line breaks included, with one space, and trims both ends. It then drops the Note, without telling anyone, if:
>
> - `text` is not a string, or is empty once trimmed;
> - `text` is over **500 characters**, counted as Unicode code points, once trimmed;
> - the sender has sent **20** Notes in the last minute on this connection; anything past that is dropped, not queued;
> - the Channel is archived or deleted.
>
> Otherwise it sets `at` to the time it got the Note, moved on by a millisecond while a Transcript or Note of this Channel already has that `at`, and sends a `note` message ({{note}}) to every Member on the Channel, the sender included. A Radio MUST NOT send a `text` over 500 characters; the 4,096-byte limit on a Radio's text messages ({{control-messages}}) applies as to any message.
>
> **The sender's own `note` is its receipt.** A Radio knows its Note was sent when a `note` comes back with its own sender id and its `text` made one line as the service makes it. A Radio that sees none within 5 seconds treats the Note as not sent. A service that predates Notes ignores `note`, so a Radio sees no receipt and says so.
>
> **Keeping Notes.** Unless the Channel is Private, the service keeps each Note with the Channel's Transcripts, words only, for as long as it keeps them ({{keeping-transcripts}}). A Note is in the Channel's `transcripts` list on joining ({{transcripts-list}}) and in `/transcripts` answers ({{older-transcripts}}), among the Transcripts in order of `at`, shaped like a `note` message without its `t` and with `"note":true`:
>
> ~~~ json
> {"t":"transcripts","list":[
>  {"who":1,"name":"Alice","spurt":12,
>   "text":"Lunch is at noon","at":1764792000000},
>  {"who":3,"name":"Bob","text":"On my way",
>   "at":1764792060000,"note":true}]}
> ~~~
>
> The last 20 counts Notes and Transcripts together. A Note is about 0.5 to 2 KB kept.
>
> **On a Private Channel** ({{private}}) a Note is still sent to every Member on the Channel, as a Turn is still heard, but the service keeps nothing of it beyond what it keeps of a Private Turn ({{looking-up-a-turn}}): no words. Its push and `elsewhere` carry no words.
>
> **Transcripts paused** ({{transcripts-paused}}) does not touch Notes: they use no transcription, and count nothing against the quota.
>
> **Order.** A Transcript's `at` is when its Turn ended; a Note's is when the service got it. So a Note sent while a Turn's Transcript is still being made arrives first but sorts after it. A Radio SHOULD place each Transcript and Note it gets by `at`, so the list it shows live is the list it gets on joining again.

### Looking Up a Turn

The service gives each Note an id, made as a Turn's is: 16 lowercase hex characters at random, never reused. The lookup finds a Note by it, exactly as a Turn with a Transcript:

> ~~~ json
> {"turn":{"name":"Bob","state":"ended","at":1764792060000,
>          "text":"On my way","note":true}}
> ~~~
>
> | Field | Type | Meaning |
> |---|---|---|
> | `note` | boolean | Present, and `true`, only for a Note |

A kept Note is found for as long as it is kept. A Note on a Private Channel joins the service's memory of the last 20 Turns, for 10 minutes, with its sender's name and `at` and no words. That memory becomes "the last 20 Turns and Notes".

The query parameter keeps its name, `turn`. It finds the thing a push or `elsewhere` named, whichever it is.

### When the Service Pushes

A Note pushes like a Turn whose words are ready, with three differences:

> **A Note** sends a `transcript` push at once, carrying the Note's id as `turn`, to every notify token whose `refs` hold the Channel and whose `notify` is `turns` or `words`. It never goes to a `wake` token: there is nothing to hear. There is no `turn` push for a Note. Every other rule applies: never to the sender's Radio, nor a Radio on the Channel now, at most 20 a minute to one Radio, never while the Account is closed, and quiet within 60 seconds of the last alerting push or `elsewhere` for the same Radio and Channel.

The payload gains one field:

> | Field | Type | Meaning |
> |---|---|---|
> | `note` | boolean | Present, and `true`, only when `turn` is a Note's id |

It tells a Radio whose lookup fails to say "Someone wrote" rather than "Someone spoke". It is the one new thing a push service learns: that this push is a Note.

### elsewhere

A Note sends one `elsewhere`, with `event` `transcript`, at once, to every Radio it would go to for a Turn ({{elsewhere}}):

> ~~~ json
> {"t":"elsewhere","ref":"a01b6c2d8e9f40718293a4b5c6d7e8f9",
>  "event":"transcript","turn":"5c0d9e8f7a6b4c3d","name":"Bob",
>  "at":1764792060000,"text":"On my way","note":true}
> ~~~
>
> | Field | Type | Meaning |
> |---|---|---|
> | `note` | boolean | Present, and `true`, only for a Note |

`text` is left out on a Private Channel, as for a Turn.

### What a Radio shows

This is client behaviour, for `docs/client-behaviour.md`, decided on the issue rather than here. It is here so both people see the whole of it. A new **Notes** section:

- **A Note is a row among the Transcripts:** "Bob: On my way", with its time, and a small pencil mark ✎ before the name so a typed Note is never taken for spoken words. The newest Transcript or Note is always shown.
- **In order of `at`** ({{notes}}).
- **A Note that arrives** plays the notice tone (RFC 0009's short soft two-note chime) once, when the Radio is READY, and brightens a dimmed screen. Never while it is hearing a Turn, talking or waiting for `granted`; then it only shows. A sleeping R1 is not woken. Its own Note plays nothing.
- **Sending** is a one-line text field, "Write a note", with a Send button, under the Transcripts, on a Radio with a keyboard: talk.html, the Android phone, the iPhone. Return sends. It counts down from 500 when 50 are left. The Note shows at once, greyed, "Sending…", until its receipt; with none after 5 s it reads "Not sent", and a tap sends it again.
- **Not while** the Radio is off the Channel, or the Account is closed: the field is disabled. Private and Transcripts paused do not disable it.
- **The R1 and the puck show Notes but do not send them**, for now. The puck shows the newest Note on its line, as it shows `elsewhere`.
- **Notifications:** two rows join RFC 0009's table. `ended`, with `text`, is "Bob: On my way" as for a Transcript. `ended`, no `text`, with `note`: "Bob wrote". `null`, or the lookup failed, on a push with `note`: "Someone wrote".
- **Accessibility:** talk.html's list is an `aria-live="polite"` region, so a screen reader reads a new Note or Transcript; the field has a label.

## Compatibility and version

No version bump: this stays `overline.v1`.

- **`note` from a Radio** is a new control message. A service that predates it ignores a `t` it doesn't know (Control Messages), so the Note goes nowhere, and the Radio sees no receipt and says "Not sent".
- **`note` from the service** is a new control message, under the first Versioning exception. A Radio that predates it ignores it, and doesn't show the Note live.
- **List entries with no `spurt`.** This is the one change that needs an argument: a `transcripts` entry and a `/transcripts` entry were "shaped like a `transcript` message", and a Note's has no `spurt`. Every Radio was checked (above): talk.html shows such an entry as a Transcript, which is what a Note is meant to look like; the Android Radios and the iPhone skip an entry they can't read, by design, as they skip any broken entry. The puck ignores the list. So an older Radio shows the Note or leaves it out, and never fails. The spec's description of the list changes to "each a Transcript, shaped like a `transcript` message without its `t`, or a Note ({{notes}})".
- **`note` on the lookup, the payload and `elsewhere`** are new fields, which a Radio ignores when it doesn't know them. An older Radio shows a Note's push and `elsewhere` as it shows a Transcript's: "Bob: On my way". That is the intended look, and needs no update.
- **The lookup** answers for a Note's id under the third exception: a request any Radio could already send gets the same answer as before for every id it could already have been given.

The service sends no `note` and no Note in a list to a Radio that never asked for one in any way, other than as above, so nothing an older Radio relies on changes.

## Tests

The service ticket adds tests, against the Channel object as #585's did:

- A `note` is sent to every Member, the sender included, with `who`, `name`, `text` and a fresh `at`; while another Member holds the Floor, without ending or delaying that Turn.
- White space is folded and trimmed; an empty, non-string or 501-character `text` is dropped; the 21st Note in a minute is dropped; a 4,097-byte `note` closes `too big`.
- Kept: in the `transcripts` list on joining, in order of `at` with Transcripts, with `"note":true`; in `/transcripts?before=`; found by `/transcripts?turn=`. Two at the same millisecond get different `at`s.
- On a Private Channel: sent, not kept, not in the list; the lookup gives name and `at` with no `text`.
- Pushes: `transcript` with `note`, to `turns` and `words` tokens, never to `wake`, never to the sender's Radio; quiet within 60 s. `elsewhere` with `note`, and no `text` when Private.
- A Channel moved to another region keeps its Notes.

Each client ticket tests its own reading of `note` and of list entries with `"note":true`, against the examples above.

## Security and privacy

- **Who sees a Note:** exactly who sees a Transcript. Members on the Channel, and later Members through the list; nobody else. A Steward never sees one.
- **Push services** learn only that a push is a Note (`note` in the payload), beside what they learn today: the Channel's `ref`, the id, the time and `quiet`. Never the words or the name.
- **Kept** as long as Transcripts, words only, in the Channel object's storage, until a way to clear them is specified. A Private Channel keeps no words of a Note.
- **Abuse:** a Member is already a Radio of the same Account, as RFC 0010 notes, so this is a nuisance within a family. 20 Notes a minute, 500 characters each, and the existing 20 pushes a minute to one Radio bound what one Member can do to the others. The service never renders a Note as HTML; every Radio MUST show `text` as plain text.
- **No new identity:** a Note is said by the connection it comes on. A join by reference is the paired Radio's own key; a join by name is the shared test token (Hack Day Shortcuts).

## Alternatives

- **Send Notes as `transcript` messages,** with no `spurt` or a made-up one. Older Radios would show a Note live. But the iPhone requires `spurt` and would drop the message, a made-up `spurt` is a Turn that never was, and a `transcript` means "the words of one Turn" everywhere in the spec. A new message costs each Radio a few lines.
- **A separate store and list of Notes** (a `notes` message, a `/notes` endpoint). Chris asked for Notes to show "the same way as transcript messages do"; one list in time order does that, and lets the list on joining, paging, the lookup, pushes and `elsewhere` work with a field added rather than built again.
- **An HTTP endpoint, `POST /note`,** signed as `/transcribe` is. It would let a Radio reply from a notification without joining the Channel. But every Radio that has a keyboard is on the Channel when it shows the Channel, the connection is already the Member's identity, and the receipt comes back on it. It can be added later by its own RFC, under the third exception (open question 7).
- **Text to speech:** the service, or the sender, speaks the Note into a Turn. It would need the Floor, interrupt nobody less than a Turn does, cost Workers AI time, and play a voice that isn't the Member's. A Radio may still read Notes aloud itself, as client behaviour (open question 8).
- **Notes take the Floor**, so they fit between Turns. The point of a Note is to say something without interrupting; the Floor is for audio.
- **Do nothing,** and leave a Member who can't speak just now reading only.

## Open questions

Each with a recommendation. Chris and Richard settle them in the PR.

1. **The word.** Recommendation: **Note**. "Message" is the wire's word for a control message, and CONTEXT.md keeps it off Turns; "text" is a field; "chat" and "post" suggest another app. Alternatives: "Typed", "Line".
2. **Private Channels.** Recommendation: send a Note live and keep nothing, as a Private Turn is heard but not transcribed. Alternatives: refuse Notes on a Private Channel; or keep them, since the Member chose to write them down.
3. **Length.** Recommendation: 500 characters, one line. Long enough for an address and directions, short enough for the R1's screen and a notification. Alternative: 280, or keep line breaks.
4. **Rate.** Recommendation: 20 a minute per connection, dropped past that, matching the push limit.
5. **Pushes to `turns` tokens.** Recommendation: yes. A Member who asked to hear of each Turn would want to know someone wrote; a Note has no `turn` push of its own, so a `turns` Radio would otherwise never hear of one. Alternative: only `words`.
6. **Sending from the R1.** Recommendation: show only, for now. A follow-up could add a few quick replies ("OK", "On my way", "Call me") on a long press, with no wire change. The puck shows only.
7. **Replying from a notification** (`POST /note`). Recommendation: not in this RFC; a later RFC if people ask for it.
8. **Reading Notes aloud.** Recommendation: not now. Later, if wanted, as a per-Radio setting with the platform's own speech (Android `TextToSpeech`, `AVSpeechSynthesizer`, the browser's `speechSynthesis`), the puck excepted. No wire change.
9. **Editing or deleting a Note.** Recommendation: no. It comes with clearing Transcripts, which the spec leaves for later.
10. **The notice tone for a Note.** Recommendation: yes, once, when READY, as for `elsewhere`. A Note has no audio, so without a sound a Member who isn't looking would miss it. This is client behaviour: either person decides.

## Decision

Accepted on 8 December 2026 by Chris Barlow and Richard Fortune. PR #599 brought it in as a draft.

The open questions, each settled as recommended:

1. The word is **Note**.
2. On a Private Channel a Note is sent live and nothing is kept.
3. At most 500 characters, on one line.
4. At most 20 Notes a minute per connection; more are dropped.
5. Notes push to `turns` tokens as well as `words`.
6. The R1 and the puck show Notes only, for now. Quick replies on the R1 are a later change, with no wire change.
7. Replying from a notification (`POST /note`) is left for a later RFC.
8. Reading Notes aloud is left for later, as a setting on each Radio using its own speech, with no wire change.
9. A Note can't be edited or deleted; that comes with clearing Transcripts.
10. A Note plays the notice tone once, when READY, as `elsewhere` does.
