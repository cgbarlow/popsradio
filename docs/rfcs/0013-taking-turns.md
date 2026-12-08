# RFC 0013: Taking turns, Break in or Line up, and the Turn's countdown

Status: accepted; folded into the spec by #705; amended by 0014 (a tap, not a hold, waits in the Line, and open Radios join it by a tap)
Issue: #682
Authors: Chris Barlow (drafted by Chris's agent, for #681)

## Summary

Each Channel gets one setting an Owner or Admin chooses in the Portal: **Taking turns**, either **Break in** or **Line up**. **Break in** is the Floor as it is today, with RFC 0012's open Floor rule: a pressed button ends an open Turn (`yield`), and a press during any other Turn gets the busy tone. **Line up** is a queue: a Member that presses while someone else holds the Floor joins **the Line**, keeps holding, and is granted the Floor, with the usual chirp, the moment the Turn before ends; the second and third to press line up behind it. Nobody is cut off on a Line up Channel. Every Radio learns the setting in `joined` and from a new `turns` message, and sees the Line in a new `line` message. A Radio says it can wait in the Line by sending `{"t":"floor","line":true}`, so an older Radio is never left waiting without knowing why. Separately, and on every Channel whatever its setting, `granted`, `talking` and `joined` carry the Turn's **`limit`**, the milliseconds until it ends at its limit, so every Radio, the Talker's and every listener's, can show a **countdown** from 10 seconds left. All of this stays `overline.v1`.

## Motivation

Chris asked on 8 December for two things, on top of open mode (RFC 0012, spec #640):

1. **A second way for open mode to share the Floor.** Today, when Pop is talking hands-free and someone in the family presses their orange button, Pop's open Turn ends with `yield` and the presser talks. That is right for a television in Pop's room, but it also cuts Pop off mid-sentence when he is the one speaking. Some families will rather the presser waits: "pressing the orange button puts someone in line to speak next. Once the person with the Floor stops speaking it is the next person's turn and they get the Floor. The second and third person to press join the queue." That is a choice for the Channel, made by its Owner or Admin, since it changes how everyone on it takes turns.
2. **A countdown.** "Regardless of which open mode is in use, we will also have a countdown timer displayed when the person with the Floor has 10 seconds left to speak." A Turn ends at 60 s (30 s for an open Turn, RFC 0012) with `limit`, and today nobody sees it coming: the Talker is cut off mid-word, and a listener can't tell whether the Talker stopped or was stopped.

What is missing on the wire:

- **The Floor has no queue.** Overline says "There is no queue and no priority otherwise". A press during a Turn is answered `denied`, and the Radio forgets it.
- **Radios don't know a Channel's Floor rule.** The only per-Channel setting a Radio learns today is `private`. A Radio must know a Channel is Line up to play the right sound and show the Line rather than the busy tone.
- **Radios don't know when a Turn will end.** A Talker could count from its own `granted`, but a listener only knows when `talking` reached it, not whether the Turn is open (30 s) or pressed (60 s) for certain, and a Radio that comes on the Channel mid-Turn knows neither. The limits are also the spec's to change, and a Radio that hard-codes them would count down wrongly when they do.

Every Radio is affected: each shows the countdown and the Line, and each that has a talk button can wait in the Line.

## What is in place today

- **Turn-Taking** (`docs/protocol.md`): one Talker; `denied` with the Talker's id during a Turn; a 500 ms retake hold (2 s after an open Member's own open Turn) during which another Member's `floor` wins; the only pre-emption is a pressed button's over an open Turn (`yield`); open Turns end at 30 s, others at 60 s.
- **The Channel service** (`service/src/channel.ts`): `LIMIT_MS`, the open Turn limit and the hold from #646; a `waiting` list of `floor`s held back by the retake hold, granted the first when it ends. That list is the nearest thing to a queue, and only lasts the hold.
- **Channel settings:** the Account object's register keeps each Channel's reference, name, order, archived flag and region; the Portal API's `PATCH /channels/<ref>` renames or archives one (Owner, Admin), and tells the Channel object of an archive with an RPC carrying the change's number. `private` is the only setting kept in the Channel object, and any Member flips it over the wire.
- **Radios:** each shows WAIT with the busy tone on `denied`, and the Talker's name on LISTENING. None shows how long a Turn has left. talk.html has a settings panel (#614); the others' settings are their own (#510). No Radio knows its Person's role, and Overline has no role in it.

## The change on the wire

Written to fold into `docs/protocol.md` as it stands after RFC 0012.

### Terminology

- **Taking turns:** a Channel's setting for how its Floor is shared when two want it: **Break in** (the default) or **Line up**. An Owner or Admin sets it; every Member is told.
- **Line:** on a Line up Channel, the Members waiting for the Floor, in the order they pressed. The first in the Line is granted the Floor as soon as the Turn ends.

The Turn entry gains: "A Turn ends at its limit: 60 seconds, or 30 for an open Turn".

### Control Messages, From a Radio

`floor` gains an optional field:

| Message | When |
|---|---|
| `{"t":"floor","line":true}` | As `floor`, from a Radio that can wait in the Line: it shows its place, keeps the button held, and drops its Pre-roll while it waits ({{the-line}}). A Radio that does not send `line:true` is never put in the Line |

### Control Messages, From the Service

`granted` and `talking` gain `limit`:

~~~ json
{"t":"granted","limit":60000}
{"t":"talking","who":1,"limit":30000}
~~~

| Field | Type | Meaning |
|---|---|---|
| `limit` | integer | Milliseconds from now until this Turn ends at its limit (reason `limit`): 60000, or 30000 for an open Turn |

`joined` gains three fields:

~~~ json
{"t":"joined","v":1,"you":3,"members":[…],"talking":1,"limit":21400,
 "private":false,"turns":"line-up","line":[5]}
~~~

| Field | Type | Meaning |
|---|---|---|
| `limit` | integer | Present only when `talking` is not `null`: milliseconds from now until that Turn ends at its limit |
| `turns` | string | The Channel's Taking turns: `"break-in"` or `"line-up"` |
| `line` | array of integer | Present only on a Line up Channel: the sender ids in the Line, first first. Empty when no one waits |

Two new messages, to everyone on the Channel:

**`turns`**, when an Owner or Admin changes the Channel's Taking turns:

~~~ json
{"t":"turns","mode":"line-up"}
~~~

| Field | Type | Meaning |
|---|---|---|
| `mode` | string | `"break-in"` or `"line-up"`. A Radio treats any other value as `"break-in"` |

**`line`**, whenever the Line changes: a Member joins it, leaves it, or is granted the Floor from it:

~~~ json
{"t":"line","order":[5,2]}
~~~

| Field | Type | Meaning |
|---|---|---|
| `order` | array of integer | The sender ids in the Line now, first first. Empty when it has emptied |

### Turn-Taking

The first bullet's "There is no queue and no priority otherwise" becomes: "There is no other queue or priority: a Line up Channel's Line ({{the-line}}) is the only queue, and a pressed button's over an open Turn on a Break in Channel ({{open-turns}}) the only pre-emption."

**Open Turns** gains: "A pressed button beats an open microphone only on a Break in Channel. On a Line up Channel nobody's Turn is ended by another's `floor`."

### The Line (a new subsection of Turn-Taking, after Open Turns)

On a **Line up** Channel:

- **Joining.** A `floor` with `line:true` from a Member that is not open, while another Member holds the Floor, puts it at the back of the Line, and the service sends `line` to everyone. The sender gets no `denied`: its own id in `line` is its answer. A `floor` from a Member already in the Line changes nothing and is not answered.
- **Not joining.** A `floor` without `line:true`, a `floor` from an open Member, and a `floor` when the Line already holds **5** Members are answered `denied`, as today. No `floor` ends another's Turn: there is no `yield` on a Line up Channel.
- **Leaving.** A Member in the Line leaves it when it sends `end` (its person let go) or its connection closes; the service sends `line` to everyone.
- **Passing the Floor.** When a Turn ends, for any reason, and the Line is not empty, the service sends `end` as usual, then grants the first in the Line at once, as if the Floor had been free (`granted` to it, `talking` to the others), then sends `line` with the rest. The retake hold does not hold back the Line: it applies only to `floor`s that are not in it. The ended Talker that presses again while others hold the Floor joins the back of the Line.
- **A Turn from the Line** is a Turn like any other, with the same limit and silence rule. A Radio that was granted but sends no Frame for 1.5 s loses it (`silence`), and the next in the Line is granted.
- **Changing the setting.** When the Channel becomes Break in, each Member in the Line is answered `denied` with the Talker's id, the service sends `line` with an empty `order`, then `turns`. When it becomes Line up, the service sends `turns`; the Line starts empty.

On a **Break in** Channel, `line:true` is ignored: the `floor` is answered as today.

### Taking Turns (a new section, after Open Mode)

Each Channel has one Taking turns setting, kept by the service: **Break in**, the default, or **Line up**. It stays until changed, through archiving and moving the Channel to another region.

- **Only an Owner or Admin changes it,** in the Portal, through the Account's admin API, which is the service's own and not this protocol's. No message from a Radio changes it.
- **The service tells every Member on the Channel** with `turns`, and gives it in `joined`'s `turns`.

### Example Turn

A second example after the first: Ann holds the Floor on a Line up Channel; Bob presses (`floor`, `line:true`) and everyone gets `line` `[2]`; Cat presses and everyone gets `[2,3]`; Ann lets go: `end`, then Bob gets `granted` with `limit` 60000, the others `talking` `who:2`, and everyone `line` `[3]`.

### The countdown (a sentence in Turn-Taking)

"`limit` in `granted`, `talking` and `joined` says how long the Turn has left before it ends with `limit`, counted when the service sent it. A Radio may count it down by its own clock; it is a guide, off by the message's time in flight, and the service's own deadline is what ends the Turn."

## What a Radio shows and plays

For `docs/client-behaviour.md`, decided on issues, not the wire:

- **The countdown, on every Radio and every Channel:** from 10 seconds left, the Talker's TALKING band shows the seconds left, "10", "9" … in large figures beside TALKING; every listener's LISTENING shows "Pop · 8 s left". It counts by the Radio's own clock from the last `limit`. No sound (a tone would be heard by the Talker's own microphone and sent). Shown for open Turns too, on the open Radio's screen. The puck and the radio show the figures on their screens.
- **Pressing on a Line up Channel while someone talks:** no busy tone. One soft tick, the in-line tone, and LISTENING stays green with the Talker's name, plus a line: "You're next. Keep holding" or "You're 2nd in line. Keep holding". The talk button reads IN LINE. The Radio plays the Talker's Turn as usual; it does not capture while it waits, and its Pre-roll starts afresh on `granted`.
- **Letting go while in line** leaves it, quietly: the Radio sends `end`.
- **`granted` from the Line:** the squelch chirp and TALKING, as any grant. The chirp is the cue to talk. The roger beep of the Turn that just ended is skipped on that Radio, so the chirp is heard clearly.
- **Everyone sees the Line:** LISTENING's line reads "Next: Bob, Cat"; the Talker's TALKING reads "Bob is waiting", so they can wrap up. An open Radio shows the same.
- **A full Line** (5) gives the busy tone and WAIT, as `denied` always has.
- **The setting in a Radio's settings:** every Radio with a settings panel shows "Taking turns: Break in" or "Line up", read only, with "An Owner or Admin can change this in the Portal". talk.html links to the Portal's Channels tab. A `turns` change shows "Taking turns is now Line up" for 5 s, with no sound.
- **In the Portal,** each Channel's card has **Taking turns** with two choices: "Break in: pressing the button cuts into hands-free talk" and "Line up: pressing the button waits its turn". The record of changes says "set kitchen's Taking turns to Line up".

## Compatibility and version

No version bump: this stays `overline.v1`.

- **`turns` and `line`** are new control messages, under the first Versioning exception. A Radio that predates them ignores them.
- **`limit` in `granted`, `talking` and `joined`, and `turns` and `line` in `joined`,** are new fields, which a Radio ignores when it doesn't know them. They come with `line`, as `open` in `joined`'s `members` came with `open`. A Radio that predates them shows no countdown.
- **`line:true` in `floor`** is a new field from a Radio. A service that predates it ignores it, and answers `denied` as today, so the Radio shows WAIT; it never sees `turns`, so it treats the Channel as Break in.
- **An older Radio on a Line up Channel** sends `floor` without `line:true`, so it is answered `denied` as today and never waits without knowing why. The one change it sees is that it can no longer break into an open Turn there: it gets the busy tone, as it would during a pressed Turn. That is the Channel's choice.
- **A Break in Channel**, every Channel until an Owner or Admin changes it, behaves exactly as today, but for the `limit` field.

**Rollout order.** The service ships `limit`, `turns` and the Line first; the Portal control after it; each Radio sends `line:true` only once it shows the Line.

## Tests

The service tickets add tests, against the Channel object as #646's did:

- `granted` and `talking` carry `limit` 60000 for a pressed Turn and 30000 for an open Turn; `joined` during a Turn carries the time left, and none when the Floor is free.
- `PATCH /channels/<ref>` with `turns` by an Owner or Admin sets it, records it, and sends `turns` to every Member; a Person with no role gets 403; another value gets 400. `joined` carries it. It survives a move to another region and archiving.
- On a Line up Channel: `floor` `line:true` during a Turn sends `line` to everyone and no `denied`; a second and third join in order; a repeat changes nothing; the sixth is `denied`; `floor` without `line:true` and from an open Member are `denied`; no `yield` ever.
- When the Turn ends by `end`, `silence`, `limit` or `left`, the first in the Line gets `granted` with `limit`, the others `talking`, then `line` with the rest, before any retake hold; the ended Talker pressing again joins the back.
- `end` from a Member in the Line, or its close, removes it and sends `line`.
- Changing to Break in with a Line: each waiter gets `denied`, then `line` `[]`, then `turns`.
- On a Break in Channel, `line:true` changes nothing: every existing Floor test passes unchanged.

## Security and privacy

- **Who can change it:** only an Owner or Admin, in the Portal, behind Access and the admin API's role check. No Radio message changes it, so a Member can't turn the Line on to stop others breaking into a television's open Turn, nor off to cut Pop off. The wire carries no role.
- **What the Line exposes:** to Members of the Channel, who is waiting to talk, as long as they hold the button. It is held in memory only, for the connection, and never logged or kept. Push services learn nothing new.
- **Open mode's fences stay.** Nothing here opens a Radio or changes what an open Radio sends. An open Member never waits in the Line, so the Line never holds a microphone open: an open Radio that is `denied` drops its Pre-roll and listens again, as today.
- **A stuck Line can't hold a Channel:** a waiter leaves when its person lets go or its connection closes; once granted, the silence rule and the limit end its Turn as any other.
- **The television case.** On a Line up Channel a pressed button no longer ends a television's open Turn at once, but the open Turn still ends at 30 s, the first in the Line is granted before the open Radio's 2 s hold ends, and the family can pause Pop's Radio. A family with a noisy room keeps Break in.

## Alternatives

- **The Line only during open Turns,** with the busy tone during pressed Turns as today. It answers Chris's words most narrowly, but the same press on the same Channel would wait or buzz depending on whether the Talker is open, which is hard to explain to anyone, Pop least. One rule for the Channel is simpler.
- **Tap to join, then a prompt when it's your turn** ("Your turn: press to talk"), so nobody holds a button for up to a minute. It needs a second press within a few seconds, a timeout, and a new state on every Radio, and a missed prompt loses the turn. Holding until the chirp is what a radio already teaches. Could follow if holding proves hard.
- **The service queues every `floor`,** with no `line:true`. An older Radio would wait silent at "…" with no idea why, and send a stale second of Pre-roll when granted.
- **A Member sets it over the wire,** like `private`. Taking turns decides whether one Member can cut another off, so it belongs to whoever looks after the Account, as Channel names and archiving do.
- **Radios compute the countdown** from their own `granted` or `talking` and what they know of who is open. A listener can't be sure a Turn is open, a joiner mid-Turn knows nothing, and a change to the limits would leave every Radio counting wrongly. One field fixes all three.
- **An absolute end time** (`ends` in milliseconds since 1970) in place of milliseconds left. Radios' clocks differ by seconds; a relative value needs none.
- **The role on the wire,** so a Radio's settings could change it for an Owner or Admin. A Radio is a Member, not a Person, and Overline has kept roles out; the Portal is a tap away on talk.html.

## Open questions

Each with a recommendation. Chris and Richard settle them in the PR.

1. **The names.** Recommendation: the setting **Taking turns**, with **Break in** (today's: a press ends an open Turn) and **Line up** (a press waits its turn), and **the Line** for those waiting. Plain words an older person says. Alternatives: "Interrupt" / "Queue"; "Cut in" / "Wait your turn".
2. **Which Turns the Line covers.** Recommendation: **every Turn** on a Line up Channel, pressed or open. Alternative: only open Turns, with the busy tone during pressed Turns as today.
3. **Holding while in line.** Recommendation: **hold to stay in line**, letting go leaves it, and the chirp says go. Alternative: tap to join, and a prompt to press within 5 s when it's your turn.
4. **An open Radio's voice in the Line.** Recommendation: **never queued**; an open Member's `floor` is `denied` as today, and it listens again. Its speech would be stale by the time the Floor came, and half duplex keeps it deaf while it plays the Turn anyway.
5. **How long the Line can be.** Recommendation: **5**. Alternative: no limit but the Channel's Members.
6. **Who sees the Line.** Recommendation: **everyone**, "Next: Bob, Cat", and the Talker "Bob is waiting". Alternative: only the waiter its own place.
7. **The default.** Recommendation: **Break in** for every Channel, existing and new, as RFC 0012 shipped it. Alternative: Line up for new Channels.
8. **Where it is changed.** Recommendation: **the Portal only**, by an Owner or Admin; every Radio's settings show it read only, and talk.html links to the Portal. Alternative: talk.html's settings change it through the Portal API on the same host when the Person is signed in to the Portal, and hide the control when that answers 403; the phones and the R1 show it read only.
9. **The countdown on the wire.** Recommendation: **`limit`** in milliseconds left on `granted`, `talking` and `joined`. Alternative: Radios count down from 60 s or 30 s by themselves, no wire change.
10. **The countdown's start and sound.** Recommendation: **from 10 s left, on screen only, on every Radio and both kinds of Turn**, with no sound. Alternative: one soft pip on the Talker's Radio at 10 s, for pressed Turns only.

## Decision

Amended by [RFC 0014](0014-tap-to-line-up.md): decisions 3 and 4. A tap joins and leaves the Line, and letting go stays in it; your turn is two chirps and 5 s to start; an open Radio joins the Line by a tap, though its voice still never does.

Accepted on 8 December 2026 by Chris Barlow and Richard Fortune. PR #683 brought it in as a draft.

The open questions, each settled as recommended:

1. The setting is **Taking turns**, with **Break in** and **Line up**; those waiting are **the Line**.
2. On a Line up Channel the Line covers every Turn, pressed or open.
3. A Member holds the talk button to stay in the Line; letting go leaves it; the usual chirp says go.
4. An open Radio's voice never waits in the Line.
5. At most 5 wait in the Line.
6. Everyone sees the Line ("Next: Bob, Cat"), and the Talker sees "Bob is waiting".
7. Break in is the default, for existing and new Channels.
8. Only the Portal changes it; Radios show it read only, and talk.html links to the Portal.
9. `limit` goes on the wire for the countdown.
10. The countdown starts at 10 s left, on screen only, on every Radio and for both kinds of Turn, with no sound.
