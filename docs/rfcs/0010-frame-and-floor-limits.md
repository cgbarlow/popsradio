# RFC 0010: Limits on Frames, text messages, seq and the Floor re-take

Status: accepted
Issue: #580
Authors: Chris Barlow (drafted by Chris's agent, for #564)

## Summary

The December 2026 security review (#532) found that a Member can send Frames with no rate limit, send text messages of any size, jump `seq` far ahead within a Turn, and take the Floor again straight after its own `end`, ahead of anyone else (W9, and D6's service side). Each is something `docs/protocol.md` tells the Channel service to allow, so #545 left them for an RFC. This RFC gives the service four limits. It drops a Talker's Frames beyond a burst of 100 plus 100 a second. It closes a connection that sends a text message over 4 KB. It drops a Frame whose `seq` is more than 50 ahead of the Frames it has forwarded in the Turn. And for 500 ms after a Turn ends, the last Talker's `floor` waits, so another Member's request wins. Every Radio in the repository already stays well inside each limit, so none is cut off. All of this stays `overline.v1`.

## Motivation

The review tried each against a local `wrangler dev` (`docs/security-review-2026-12.md`, PR #574):

- **W9, Frames.** "2,000 Frames in 1.5 s all forwarded." A Member holding the Floor can send 1,500-byte Frames at about 2 MB/s to each of up to nine others. That burns listeners' data allowances and the service's bandwidth, and can stall a puck or an R1 on a weak link.
- **W9, text messages.** "A 900 KB text message was accepted." Every message a Radio sends is a few dozen bytes, but the spec says to act on a known `t` and ignore unknown fields, whatever the size. The Channel object parses each one in full.
- **W9, re-take.** "A re-take after `end` was granted before another Member's request." The spec says the Floor is free as soon as a Turn ends, with no queue and no priority. A Talker can hold the Floor for 60 s, let it go, and take it back first, and keep doing so.
- **D6, seq jump.** "A Talker that sends seq 0 and then seq 32767 makes `pr_playout_ask` play one silence per missing seq: 32,771 asks, which is 10.9 minutes. The roger beep waits all that time." A listener's playout (`core/playout.c` on the puck; Receiving Frames tells every Radio to fill gaps) trusts `seq`. #565 hardens the puck against this. This RFC stops such a Frame at the service, for every Radio.

These hit every Member of a Channel that has one hostile or broken Member on it. That Member is a Radio of the same Account, so this is a nuisance within a family, not an attack from outside. The review rated W9 and D6 low.

## What each Radio sends today

Every Radio was checked, so that no limit cuts one off:

| Radio | Codec sent | Frame size | Pre-roll | `seq` | Text messages |
|---|---|---|---|---|---|
| talk.html | 1 (Opus) | 68 bytes at 24 kbit/s | 50 Frames (`talk/talk-turn.js` `PREROLL_FRAMES`) | from 0, one per Frame sent (`talk-turn.js`) | `floor`, `end`, `private`, `ping` |
| Android, R1 and phone | 0 by default (`SendCodec.DEFAULT`) | 648 bytes | 50 (`MicSource.PRE_ROLL_FRAMES`) | from 0, one per Frame sent (`TurnSender.kt`); a Frame that fails to encode is never numbered | `floor`, `end`, `private`, `ping` |
| iOS | 1 by default (`TalkController.sendCodec`) | 68 bytes | 50 (`PreRoll.frames`) | from 0, one per Frame sent | `floor`, `end`, `private`, `ping` |
| The puck | 0 (`session.c`) | 648 bytes | 50 (`PR_PREROLL_FRAMES`) | from 0, one per Frame sent (`session.c`) | `floor`, `end`, `ping` |
{: title="What each Radio sends"}

So each Radio sends 50 Frames a second while talking, plus up to 50 at once when `granted` arrives (Pre-roll). It never skips a `seq`. Its largest text message is `{"t":"private","on":false}`, 26 bytes. None sends `floor` on its own: after `end` or `denied`, a Radio asks again only when its person presses the button again (`core/ptt.c`, iOS `Floor.swift`, Android `TurnSender.kt`). And none gives up waiting for `granted`: each stays in its "…" state, keeping Pre-roll, until the answer comes.

## The change on the wire

### What the Service Does with a Frame

Two reasons join the list of Frames the service drops without telling anyone. The section would read:

> The service MUST drop a Frame, without telling anyone, if the header is short or a `version` other than the connection's N ({{versioning}}), if the Frame is over 1,500 bytes, if `sender` is not the connection's own sender id, if the sender does not hold the Floor, if it is over the Talker's Frame rate ({{frame-rate}}), or if its `seq` runs ahead ({{seq-runs-ahead}}). Otherwise it MUST forward the exact bytes ...

A dropped Frame is not forwarded, not kept for a late Radio ({{hearing-a-turn-from-its-start}}), and does not count as audio for the silence rule.

#### Frame rate

> Each Turn has a budget of Frames: **100** at `granted`, and **100 more a second** after it, never more than 100 at once. Each Frame the Talker sends in the Turn, forwarded or dropped, takes one from the budget. A Frame that finds the budget empty is dropped.

This is a token bucket of 100 filling at 100 a second. A Radio uses 50 at the grant for its Pre-roll, then 50 a second, so its budget refills to 100 within a second and stays there. 100 is also more than any backlog a Turn can survive: a Radio whose connection stalls sends nothing, so 1.5 s of stall ends the Turn by the silence rule, and the most it can then flush is 75 Frames. A hostile Talker gets 100 Frames a second, 150 KB/s at the 1,500-byte cap, where the review saw 1,333 a second.

What a Radio sees: the Talker, nothing. Listeners hear a gap, filled as for any lost Frame (Receiving Frames), and the Transcript lacks those Frames.

#### seq runs ahead

> A Frame's `seq` runs ahead when it is more than **50** greater than the number of Frames the service has forwarded in the Turn before it. So the first Frame of a Turn may carry `seq` 0 to 50, and after n Frames are forwarded the next may carry up to n + 50. Every Radio numbers its Frames from 0, one per Frame sent, and the service forwards all of them, so a Radio's own Frames never run ahead.

This bounds the silence any listener fills in for a Turn: however a Talker numbers its Frames, the Frames the service forwards skip at most 50 `seq` values in all, one second. The count is of Frames forwarded, not sent, so a Talker cannot raise it by flooding Frames that the Frame rate drops. A Talker that keeps numbering on from a jump has every later Frame dropped too, and the silence rule ends its Turn 1.5 s later. `seq` never wraps within a Turn: a 60 s Turn plus its Pre-roll is at most 3,050 Frames.

The service does not treat a jump as a new Turn. A Turn starts only at `granted`, and receivers mark a new Turn by a change of `sender` or `spurt`, not of `seq`. The service drops nothing for a `seq` that goes back or repeats.

What a Radio sees: as for the Frame rate.

### Text messages

A new paragraph in Control Messages, after the rule to ignore unknown fields and messages:

> A Radio MUST NOT send a text message over **4,096 bytes** (as UTF-8). The service MUST close a connection that does, with status code 1009 (Message Too Big, Section 7.4.1 of {{RFC6455}}) and the reason `too big`, without acting on the message. If the Radio held the Floor, its Turn ends with reason `left`.

4 KB is the service's `JSON_BODY_MOST`, the most it reads of a Radio's JSON on `/radio/pair` and `/radio/sign-in` (#545), and 150 times the largest message a Radio sends. It applies only to messages from a Radio; the service's own messages, such as `transcripts` and `elsewhere`, can be longer. A Radio that gets `too big` treats it as a drop and reconnects, as it does for any close reason it doesn't know.

### Turn-Taking: the re-take hold-off

The third rule changes:

> - **The Floor is free as soon as a Turn ends,** except to the Member whose Turn it was. For **500 ms** after a Turn ends, for any reason, that Member's `floor` waits, and so does the `floor` of any other connection of the same Radio key (a join by reference). If another Member sends `floor` while it waits, that Member is granted the Floor and the waiting one is answered `denied`. If no one else does, the waiting one is answered `granted` when the 500 ms are up. There is no queue and no priority otherwise.

What a Radio sees: a person who lets go and presses again at once waits up to 500 ms longer for `granted`, in its "…" state, and its Pre-roll keeps the words. Its Pre-roll holds 1 s, so 500 ms leaves 500 ms for the round trip to the service. Everyone else sees nothing new.

An example: Pat's Turn ends; 120 ms later Pat's `floor` arrives and waits; at 400 ms Sam's `floor` arrives. Sam gets `granted` and the Channel gets `talking`, then Pat gets `{"t":"denied","who":<Sam's id>}`. Had Sam not pressed, Pat would have got `granted` at 500 ms.

## Compatibility and version

**Nothing changes for a Radio in the repository.** Each sends at half the Frame rate, numbers `seq` with no gaps, sends text messages under 30 bytes, and waits for `granted` however long it takes (the table above). The re-take hold-off is the only limit a person could meet, as a short wait before a quick second Turn, with nothing lost.

**Does this need `overline.v2`?** No:

- **The two Frame rules** change no byte on the wire. They add reasons for the service to drop a Frame, which no conforming Radio sends, and receivers already fill gaps.
- **`too big`** is a new close reason, which the first Versioning exception covers ("a new control message or close reason"). Status code 1009 is new to Overline, but a Radio acts on the reason, and treats one it doesn't know as a drop.
- **The hold-off** changes when `granted` and `denied` come, not what they say. A Radio already waits for either answer for as long as it takes, and handles `denied` after `floor` as it does today.

`joined`'s `v` and the Frame `version` byte stay 1. The fold-in adds `too big` to the close reasons the first exception lists.

**The move.** The service changes alone, in one ticket after the fold-in. No Radio needs to change.

## Tests

All in the service lane, beside the existing Floor and Frame tests:

- **Frame rate:** 50 Pre-roll Frames at once then 50 a second for 60 s are all forwarded; 2,000 Frames in 1.5 s forward about 250 (100, plus 100 a second); the budget is full again at each `granted`.
- **seq:** Frames numbered 0, 1, 2 … are forwarded; a first Frame with `seq` 51, or a jump from 0 to 32,767, is dropped, and so are later Frames numbered on from it, until `silence` ends the Turn; Pre-roll at `seq` 0 to 49 is forwarded; a flood the Frame rate drops does not let later Frames jump further.
- **Text messages:** 4,096 bytes is read; 4,097 closes with 1009 `too big` and ends the sender's Turn with `left`; a 4 KB message from one Member closes no one else.
- **Hold-off:** a re-take with no one else waiting is granted at 500 ms; another Member's `floor` inside the 500 ms is granted and the re-taker denied; a re-take after 500 ms is granted at once.

## Security and privacy

- **Less to spend.** The Frame rate caps what one Member can make the service send each listener at 150 KB/s, about a thirteenth of what the review saw. It caps nothing an honest Radio uses.
- **Dodging the hold-off.** A Member could close its connection and join again, to come back as a new Member. A Radio MUST wait 1 s before reconnecting, but a hostile one need not, so the hold-off follows the Radio key on a join by reference: a new connection of the same Radio waits too. A join by name, the hack-day shortcut, has no key, and the hold-off follows only its connection.
- **Nothing new is kept or exposed.** The service keeps in memory a count of the Turn's Frames, until the Turn ends, and whose Turn it was, for 500 ms after. Nothing reaches a Radio that it didn't get before, and no audio, Transcript or name is logged.

## Alternatives

- **Limit bytes as well as Frames.** At 100 a second, a Talker of 1,500-byte Frames sends 150 KB/s, where codec 0 needs 32 KB/s. A byte budget, such as 2 s of codec 0 plus 64 KB a second, would cut a flood to 64 KB/s. Codec 0's size is fixed and codec 1's is smaller, so this would cost no Radio anything, but it is a second budget to explain. Open question 2.
- **Rate-limit by time since `granted`,** rather than a bucket. It forgives a Talker that sent too little early on, so it allows bigger bursts later.
- **Ignore an oversized text message** rather than close. Simpler, and a Radio sees nothing. But a flood costs the service the whole message each time, and nothing stops the next one. Closing makes a hostile Member join again each time. Open question 4.
- **Treat a `seq` jump as a new Turn.** A Turn begins at `granted`, so the service has no way to start one mid-hold, and receivers would still see the same `sender` and `spurt`. Dropping is the only honest choice. Open question 5.
- **Compare `seq` with the last one forwarded,** not with the count of Frames forwarded. A Talker could then jump 50 on every Frame, and a listener would fill in 50 silences a Frame: the D6 problem again, 50 times slower.
- **Deny the re-taker during the hold-off,** rather than make it wait. `denied` must carry the Floor holder's id, and during the hold-off there is none. A Radio would play its busy tone for a free Floor.
- **A queue, so that a waiting Member is granted on `end`.** No Radio keeps asking after `denied`, so the service would need to know who wants the Floor. That is a new message and a bigger change to the Floor than the review asked for.
- **No hold-off.** A Member who waited would get the Floor only if they press before the Talker presses again. Open question 6.

## Open questions

1. **Frame budget of 100, plus 100 a second?** *Recommendation:* yes. A Radio needs 50 at the grant and 50 a second, and a Turn survives no backlog over 75 Frames.
2. **A byte budget as well?** *Recommendation:* not now. The Frame budget cuts a flood about thirteenfold, and a byte budget can follow in its own RFC if the logs show floods.
3. **4 KB for a text message?** *Recommendation:* yes, the service's `JSON_BODY_MOST`. A Radio's largest message is 26 bytes.
4. **Close on an oversized text message, or ignore it?** *Recommendation:* close, with 1009 `too big`. Ignoring leaves the connection open for the next one.
5. **Drop a Frame whose `seq` runs ahead, and is 50 right?** *Recommendation:* drop, with 50 measured against the count of Frames forwarded. No Radio skips a `seq`, and 50 bounds a listener's filled silence at one second a Turn. Should the service also drop a `seq` that goes back or repeats? *Recommendation:* not in this RFC. It doesn't cause D6, and #565 hardens receivers.
6. **The re-take hold-off: 500 ms, 300 ms, or none?** This is a judgement call. A Radio asks again only when its person presses. So another Member's `floor` reaches the service no sooner than it takes for the Talker's `end` to reach them, the roger beep to play, the person to press, and the `floor` to come back. That is often more than 300 ms. 500 ms gives that person a fairer chance, and still leaves the re-taker's 1 s Pre-roll room for its round trip. Anything near 1 s would clip the re-taker's first words. *Recommendation:* 500 ms, for any end reason.
7. **`overline.v1`, with `too big` under the first Versioning exception?** *Recommendation:* yes. No byte that a conforming Radio sends or receives changes.

## Decision

Accepted on 8 December 2026 by Chris Barlow and Richard Fortune. PR #582 brought it in as a draft.

The open questions, each settled as recommended:

1. A Frame budget of 100 at `granted`, plus 100 a second.
2. No byte budget for now; a later RFC can add one if the logs show floods.
3. 4 KB (`JSON_BODY_MOST`) for a text message.
4. An oversized text message closes the connection with 1009 `too big`.
5. Drop a Frame whose `seq` runs more than 50 ahead of the Frames forwarded; a `seq` going back or repeating is left out of this RFC.
6. A 500 ms re-take hold-off, for any end reason.
7. It stays `overline.v1`, with `too big` under the first Versioning exception.
