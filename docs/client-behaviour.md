# Client behaviour

What every Radio shows and plays, so that each one looks and sounds like the same kind of radio.

**This is not part of the wire spec.** [Overline](protocol.md) covers only what goes over the wire. Either person may change this page on an issue, without an RFC. The rules here came from the [R1 doc's sounds and screen states](Rabbit%20R1%20Walkie-Talkie%20Research%20and%20Design.md) and were settled on #112, #117, #124 and #138.

## States and sounds

| Moment | Sound | Screen |
|---|---|---|
| Not joined to the Channel: starting up, or a drop that lasts more than 2 s | Silence | Grey, CONNECTING |
| The Account is closed (below) | Silence | Grey, CLOSED |
| Button down with no connection | Low double buzz | Amber, NOT CONNECTED |
| Button down, waiting for `granted` | Silence | Pale grey, … |
| `granted` | Squelch chirp | Red, TALKING |
| `granted` with `within`, your turn from the Line (Taking turns, below) | Squelch chirp twice | Red, TALKING, "Your turn" |
| `denied` | Busy tone | Amber, WAIT |
| First Frame of someone's Turn | Short kerchunk, then speech | Green, LISTENING and their name |
| `end` of someone else's Turn | Roger beep and squelch tail | Grey, READY |

The Talker does not play the roger beep for their own Turn. When the button comes up before `granted`, skip the chirp.

## The same on every Radio

Decided on #112:

- **A short drop** keeps the current screen for up to 2 s while the Radio rejoins. Only after that does it show CONNECTING.
- **Colours:** CONNECTING `#555555`, CLOSED `#555555`, READY `#4A4A4A`, … `#6A6A6A`, TALKING `#C62828`, LISTENING `#2E7D32`, with white text. NOT CONNECTED and WAIT are amber `#C77C02` with dark text `#1C1C1C`, because white on that amber is only about 3:1.
- **The talk button** is orange `#E86A1C`, labelled HOLD TO TALK.
- **A Member's name** is the last name this Radio saw for that sender id, even after they go off the Channel. "Someone" only if it never saw one.

## Playback

Playback starts 80 ms after the first Frame of a Turn arrives, to absorb uneven delivery. This is a starting value for Wi-Fi; the hack day measurements will say whether mobile data needs more.

## Waking for a Turn

Only a Radio that can be woken ([Overline](protocol.md#waking-and-notifying-a-radio)), such as the iPhone app, does these. From [RFC 0005](rfcs/0005-waking-a-radio.md), #296.

- **On the push, it shows the Channel name** from its own Channel list ("kitchen") as who is talking, then the Talker's name as soon as `replay` gives it.
- **It plays the kept Frames at normal speed,** from the start of the Turn, then the live ones straight after, a little behind the other Members.
- **With nothing to hear** (`replay` with `frames: 0`), it leaves again at once, quietly.
- **A press while it is still playing a replay** cuts off what is left of the replay, since the person has chosen to talk, and asks for the Floor as usual.

## Notifications

Every Radio does these: a Radio with a notify token ([Overline](protocol.md#waking-and-notifying-a-radio)), such as the Android phone, talk.html and the iPhone, on a push; and a Radio that stays on one Channel, such as the R1 and the puck, on `elsewhere`. From [RFC 0009](rfcs/0009-notifications.md), #474.

**On a push, the Radio looks the Turn up** (`/transcripts` with `turn`), then shows the row the lookup gives. **On `elsewhere`, it needs no lookup:** `name` and `text` are in the message, and its rows are the `ended` ones for `transcript` and `talking` for `turn`.

| The lookup or `elsewhere` gives | Title | Body |
|---|---|---|
| `talking` | The Channel name | "Pat is talking" |
| `ended`, with `text` | The Channel name | "Pat: Dinner's ready" |
| `ended`, no `text` | The Channel name | "Pat spoke" |
| `null`, or the lookup failed, on a `turn` push | The Channel name | "Someone is talking" |
| `null`, or the lookup failed, on a `transcript` push | The Channel name | "Someone spoke" |
| `ended`, no `text`, with `note` | The Channel name | "Pat wrote" |
| `null`, or the lookup failed, on a `transcript` push with `note` | The Channel name | "Someone wrote" |

A Note ([below](#notes)) comes as a `transcript` push or `elsewhere` with `note`, and its `ended`, with `text`, row is "Pat: Dinner's ready" as for a Transcript. Where a Note's row and a Turn's both fit, the Note's wins. From [RFC 0011](rfcs/0011-typed-messages.md), #596.

- **The title is the Channel name** from the Radio's own Channel list. A `ref` not on its list shows nothing; the Radio fetches its list.
- **"Pat" is `name`** from the lookup.
- **A Private Turn never shows words,** whatever the lookup gives. A Radio that knows the Channel is Private shows "Pat spoke".
- **Words are cut** at 200 characters, with "…", or where the platform cuts them first.
- **One notification per Channel.** Its tag, notification id or collapse id is the `ref`, so a new one replaces the last.
- **A quiet update** replaces it without a sound, vibration or lit screen: Android with `setOnlyAlertOnce`, the browser with `renotify` false, the iPhone with `passive`. A push that isn't quiet alerts, as the platform's default does: no sounds of our own.
- **A tap opens the Radio on that Channel,** joining it, with `replay=1` where it can.
- **The lock screen** follows the platform's own setting for showing a notification's content.
- **The setting** is one control: "Notify me of: each Turn / what was said / nothing", sent as `turns`, `words`, `off`.

**On a Radio that stays on one Channel** (the R1, the puck), the notification is a line on its own screen, not a platform notification:

- **The line** is the title and body together: "family · Pat is talking", then "family · Pat: Dinner's ready". The `transcript` line replaces the `turn` line for the same Turn. Its own Channel's screen states and Transcripts stay as they are; the line sits below them where the newest Transcript would otherwise be the last thing.
- **One line, the newest,** whatever the Channel. It goes when the person changes Channel, or after 10 minutes.
- **A sound only when it alerts:** the notice tone, a short soft two-note chime, once, when `elsewhere` isn't quiet and the Radio's own Channel is READY. Never while it is hearing a Turn, talking, or waiting for `granted`; a quiet one, or one in the middle of a Turn, only updates the line.
- **The screen:** a dimmed screen brightens for an alerting one, and not for a quiet one. A sleeping R1 is not woken.
- **Going to that Channel** is the Radio's usual Channel control. On the R1, a tap on the line goes there, joining with `replay=1`.
- **No setting** on the R1 or the puck for now: every Channel on its list, both events.

## Transcripts

- **The newest Transcript is always shown** with the Talker's name, at least until the next one. Older ones may sit below it where there is room.
- **There is no per-Radio show/hide.** The only control is the Channel's Private control (below).
- **Each shows its time:** "7:51" today, "Yesterday 7:51", then "Tue 3 Dec 7:51", in the Radio's own time zone.
- **Coming on the Channel,** the `transcripts` list replaces whatever the Radio was showing.

## Notes

A Note is words a Member types and sends to its Channel ([Overline](protocol.md#notes)). From [RFC 0011](rfcs/0011-typed-messages.md), #596.

- **A Note is a row among the Transcripts:** "✎ Bob: On my way", with its time. The pencil mark ✎ before the name means a typed Note is never taken for spoken words. The newest Transcript or Note is always shown.
- **In order of `at`,** Transcripts and Notes together, so the list shown live is the list the Radio gets on joining again.
- **A Note that arrives** plays the notice tone (the short soft two-note chime of Notifications, above) once, when the Radio is READY, and brightens a dimmed screen. Never while it is hearing a Turn, talking or waiting for `granted`; then it only shows. A sleeping R1 is not woken. Its own Note plays nothing.
- **Sending** is a one-line text field, "Write a note", with a Send button, under the Transcripts, on a Radio with a keyboard: talk.html, the Android phone, the iPhone. Return sends. It counts down from 500 when 50 are left. The Note shows at once, greyed, "Sending…", until its receipt; with none after 5 s it reads "Not sent", and a tap sends it again.
- **Not while** the Radio is off the Channel, or the Account is closed: the field is disabled. Private and Transcripts paused do not disable it.
- **The R1 and the puck show Notes but do not send them,** for now. The puck shows the newest Note on its line, as it shows `elsewhere`.
- **Plain text only:** `text` is never shown as HTML or markup.
- **Accessibility:** talk.html's list is an `aria-live="polite"` region, so a screen reader reads a new Note or Transcript; the field has a label.
- **Not yet:** reading Notes aloud, quick replies on the R1, and editing or deleting a Note.

## Transcripts paused

When the Account's Transcripts are paused ([Overline](protocol.md#transcripts-paused)):

- **A steady line where the newest Transcript sits:** "Transcripts paused until 1:00 pm". The time is `resumes` in the Radio's own time zone, in the format it shows Transcript times in, with "tomorrow" when it falls on the next day there. 00:00 UTC is 1:00 pm in New Zealand in summer and 4:00 pm the day before in California, so the Radio never says "until midnight" or "until tomorrow" on its own. Older Transcripts stay listed below it.
- **No sound, no colour, nothing on the talk button.** Nobody on the Channel did anything, so there is no chime as there is for Private. The screen states and sounds of every Turn are as before.
- **The Talker whose Turn was refused** sees the same line, not an error.
- **When it clears,** at `resumes` or on `paused` with `on: false`, the line goes quietly, and the next Turn's Transcript appears as usual.
- **A dimmed screen is not brightened** for it, and a sleeping R1 is not woken.
- **The Private chip is separate.** A Private Channel shows its chip as before, and the paused line shows as well, since it is about the Account and matters as soon as Private is turned off.

From [RFC 0007](rfcs/0007-transcripts-paused.md), #341.

## Private

- **The Private control** is a small chip that reads "Private: off" (an open padlock, quiet) or "Private: on" (a closed padlock, filled), the same width both ways. One tap flips it, with no confirm.
- **The filled chip is the steady marker** while the Channel is Private; there is no separate label.
- **When the mode changes,** every Radio shows a line like "Bob turned Private on" or "Bob turned transcripts back on" for 5 s, and plays a short two-note chime: falling for Private, rising for Transcribe.
- **A dimmed screen brightens** for the change; a sleeping R1 is not woken for it.

## Open mode

A Radio switched to OPEN by the person with it takes Turns by voice ([Overline](protocol.md#open-mode)). From [RFC 0012](rfcs/0012-open-mode.md), #640.

- **Open, on this Radio:** the red light steady, or a red band reading OPEN, with the Channel's name, for as long as it is open. On the radio and the puck, the light is the microphone's; on a screen, the band. Never shown while paused.
- **Going open,** the Radio says or shows "Channel open to family. Everyone on this channel can hear you", naming the Channel, before it listens. **Closing,** "Channel closed". A Radio that can speak (talk.html, the phone and the iPhone, with the platform's speech) says it; the R1, the puck and the radio show it and play a two-note chime, rising for open and falling for closed, until spoken Channel names come (#452). With no receipt after 5 s it stays closed and says so ([Overline](protocol.md#open-mode)); the words are for the first ticket that sends `open`.
- **Another Member open:** every Radio shows it beside that Member's name, "Pop · OPEN", wherever it lists who is on, and READY's line reads "Pop is open" while one is. A short line "Pop opened the Channel" or "Pop closed the Channel" shows for 5 s.
- **Voice activity,** starting values to tune with Pop: a 300 ms ring; speech starts after 60 ms (3 Frames) above the noise floor plus 12 dB; the noise floor follows the quietest level over the last few seconds; the Turn ends 800 ms after the last speech; anything shorter than 200 ms of speech is not a Turn. The R1 and the iPhone may use the same values in their own code; `core/` has the reference, with test vectors every Radio's version must pass.
- **Half duplex:** while it plays a Turn and for 300 ms after the roger tail, the Radio's voice detection hears nothing.
- **Sounds in an open Turn:** no squelch chirp on `granted` and no busy tone on `denied` for an open Turn, since nobody pressed anything, except the two chirps of a Turn from the Line (Taking turns, below), which tell its person to talk; the screen still shows TALKING in red. `yield` plays nothing on the open Radio; it shows LISTENING for the Member who pressed.
- **Hold the talk button for 3 seconds to pause, and again to carry on,** on every Radio, on Break in and Line up Channels alike. A tap no longer pauses. The screen shows the hold filling over the 3 s, as a ring or a bar, with no sound; letting go before 3 s cancels it. At 3 s, paused: the red light goes out, the Radio sends `open` `on:false`, plays the falling chime, shows PAUSED, and says or shows "Paused. Hold for 3 seconds to carry on". Resumed: the rising chime and OPEN. The radio's orange button and the puck's lower button do this; on a screen, the on-screen talk button, and on talk.html the space bar too. On the R1, the side button only: its 2 s touch-hold on the state word still opens and closes, and a 3 s touch there does nothing more. From [RFC 0014](rfcs/0014-tap-to-line-up.md), #718.
- **A tap of an open Radio's talk button that does nothing else** shows "Just talk. Hold for 3 seconds to pause" for 3 s, with no sound, so the button never seems broken. That is a tap on a Break in Channel, or on a Line up Channel when nobody is talking. On a Line up Channel while someone talks, a tap lines up (Taking turns, below).
- **A tap on a paused Radio** shows "Paused. Hold for 3 seconds to carry on", and starts no Turn.
- **The quiet pause:** after 10 minutes with no Turn, the Radio's own or anyone's, it pauses as above, at once, with no hold.
- **Where the switch is:** the radio's slide switch; OPEN in the puck's settings; an on-screen PUSH / OPEN switch by the talk button on talk.html, the phone and the iPhone; on the R1, a 2 s touch-hold on the screen's state word. The radio's knobs are locked while open, so the microphone can't be turned onto another Channel.
- **Group Channels too:** open mode is allowed on any Channel, and the Channel is named as it opens, so everyone knows who can hear.
- **Leaving the screen:** talk.html, the phone and the iPhone close OPEN (`on:false`, "Channel closed") when the page or app leaves the screen, and do not reopen by themselves, for now. A Radio off its Channel is not open, and on rejoining reopens only if its switch is still at OPEN and it was not paused.

## The countdown

Every Turn ends at its limit, 60 s, or 30 s for an open Turn, and `granted`, `talking` and `joined` say how long it has left ([Overline](protocol.md#the-countdown)). From [RFC 0013](rfcs/0013-taking-turns.md), #681.

- **On every Radio and every Channel,** whatever its Taking turns, and for open Turns too, on the open Radio's screen.
- **From 10 seconds left:** the Talker's TALKING band shows the seconds left, "10", "9" … in large figures beside TALKING; every listener's LISTENING shows "Pop · 8 s left". The puck and the radio show the figures on their screens.
- **By the Radio's own clock,** from the last `limit` it got. The service's deadline is what ends the Turn, so a Radio never ends a Turn by its count.
- **No sound:** a tone would be heard by the Talker's own microphone and sent.

## Taking turns

Each Channel's Taking turns is **Break in** or **Line up** ([Overline](protocol.md#taking-turns)), chosen by an Owner or Admin in the Portal. From [RFC 0013](rfcs/0013-taking-turns.md), #681.

- **Break in,** the default, is the Floor as Open mode (above) has it: a pressed button ends an open Turn, and a press during any other Turn gets the busy tone and WAIT.
- **Line up: a tap (or a press) while someone talks** joins the Line, on every Radio, PUSH or open, and the Radio sends `floor` with `line:true`. No busy tone: one soft tick, the in-line tone. LISTENING stays green with the Talker's name, plus a line: "You're next" or "You're 2nd in line". The talk button reads IN LINE, with "Tap to leave". The Radio plays the Talker's Turn as usual and captures nothing while it waits. From [RFC 0014](rfcs/0014-tap-to-line-up.md), #718.
- **A PUSH Radio acts on the press,** since its Pre-roll starts on the press when the Floor is free. **An open Radio acts on the release** of a press shorter than 3 s, so that a 3 s hold to pause never lines it up first.
- **Letting go stays in the Line.** Nothing is sent.
- **Another tap leaves the Line,** quietly: the Radio sends `end`, and the line goes.
- **Pausing an open Radio that waits** leaves the Line: it sends `end`, then `open` `on:false`.
- **An open Radio's voice never lines it up,** and never cuts in on a Line up Channel: while someone talks, its person taps to wait. When nobody is waiting and the Floor is free, it takes the Floor by voice, first come first served, as in Open mode.
- **Your turn** (`granted` with `within`): **two chirps**, the squelch chirp twice with 120 ms of silence between them, on PUSH and open Radios alike (one chirp stays a plain grant), and TALKING. The roger beep of the Turn that just ended is skipped on this Radio, so the chirps are heard clearly.
  - **A PUSH Radio** shows "Your turn: hold to talk", with the seconds left from `within`. If the button is already held, it talks at once. Otherwise a hold within the window talks as normal: its Frames go from the press, and the hint goes.
  - **An open Radio** shows "Your turn: go ahead", with the seconds left, and listens: voice detection starts the open Turn as usual, which ends as any open Turn does. Half duplex holds as ever: it hears nothing while its chirps play and for 300 ms after, all within the 5 s.
  - **No start in the window:** the service ends the Turn with `silence`. The Radio shows "Missed your turn" for 5 s, with no sound, and is out of the Line. A tap joins again at the back. The Radio sends nothing when its own count runs out: the service's deadline is the rule.
- **Everyone else,** for a Turn from the Line before its first Frame, shows it as any `talking` before its first Frame. If it ends with no Frame, nothing plays: no kerchunk, no roger beep.
- **Everyone sees the Line:** LISTENING's line reads "Next: Bob, Cat"; the Talker's TALKING reads "Bob is waiting", so they can wrap up. Members who are open are in it too, and an open Radio shows the same.
- **A full Line** (5) gives the busy tone and WAIT, as `denied` always has.
- **A Radio that doesn't show the Line yet** sends `floor` without `line:true`, and gets the busy tone and WAIT on a Line up Channel, as on a Break in Channel during a pressed Turn. One built to hold to wait, from RFC 0013, keeps working: it sends `end` when its person lets go, and its button is held when its turn comes.
- **On a service that doesn't send `within` yet,** a Radio granted from the Line with its button up sends `end` at once, so the next is granted, and shows "Missed your turn". An open Radio's tap there is `denied`, and shows WAIT as `denied` always does. Until a Radio taps to line up while open, it pauses by a tap and stays out of the Line, as RFC 0013 had it: the 3 s hold and the open tap come in one change, so that no tap both pauses and lines up.
- **A change of setting** shows "Taking turns is now Line up" (or "Break in") for 5 s, with no sound.
- **In the Portal,** each Channel's card has **Taking turns** with two choices: "Break in: pressing the button cuts into hands-free talk" and "Line up: pressing the button waits its turn". The record of changes says "set kitchen's Taking turns to Line up".

## Account closed

When the Radio's Account is closed ([Overline](protocol.md#closed-accounts)): it is closed with the reason `closed`, or a request gets 423 `Account closed`. From [RFC 0008](rfcs/0008-account-closed.md), #390.

- **One steady line where the newest Transcript sits:** "This Account isn't open just now. Ask its Owner." These are the Portal's words to a Person with no role, so a family hears the same thing on the Radio and in the Portal.
- **The screen is grey** `#555555`, as CONNECTING, but reads CLOSED, so nobody waits for a connection that won't come. The Channel name stays.
- **No sound when it closes,** no alarm, no red or amber. A dimmed screen is not brightened, and a sleeping R1 is not woken.
- **It checks again every `Retry-After`** while in use (60 s after a close, which carries none), and once when it comes back into use, with the request that comes first in its flow: a paired Radio fetches its Channel list, a Radio joined by name joins. It never checks sooner.
- **The talk button** gives the low double buzz it gives with no connection, since the press didn't go anywhere. A press also checks again, at most once a minute, so someone who has just been told it's open again can try at once.
- **It stays off its pairing screen.** It keeps its key, its Channel list and its Channel. Never the pairing screen, never "archived", and never a reason or a date.
- **When it opens again,** the Radio goes back to its Channel quietly, as after any reconnect, and the line goes.
- **After erasure,** the 403 `Not paired` takes the Radio to its pairing screen as for any unknown key. That is right: the Radio is free to be added to another Account.
- **Signing in to a closed Account** (talk.html, the phone apps) shows the same line in place of the sign-in's answer, and binds nothing.

## The Channel list

A paired Radio fetches a new Channel list at the times [Overline lists](protocol.md#the-channel-list), such as after a `channels` message or a refused join. It then compares the list with the Channel it is on, by the Channel's reference:

- **Its Channel is still listed:** it stays on it and leaves the connection alone. A renamed Channel is still listed, because its reference is the same and only its Channel name changed. The Radio shows the new name.
- **Its Channel is gone from the list:** it leaves that Channel and joins the first Channel on the list.
- **The list is empty:** a Radio paired by code shows its pairing screen. A signed-in Radio shows "Signed in as pat@example.com. Ask an Admin to give you Channels" instead, and never a Pairing code.

Decided on #291.

## Signing in

Only a Radio that a person can sign in on (talk.html, the phone apps) does these. The R1 and the puck never sign in, and show only the Pairing code. From [RFC 0006](rfcs/0006-signed-in-radio.md), #317.

- **The pairing screen gains a second way in.** The Pairing code stays first; beneath it, "Or sign in, if an Admin has added you".
- **Choosing an Account** shows the `choose` answer's names as a plain list.
- **While signed in,** the Radio's settings show "Signed in as pat@example.com, in The Barlows" and a **Sign out** button. Sign out asks once ("This Radio will leave all your Channels"), then signs out.
- **A browser Radio that isn't signed in** shows **Log out of this Radio** in its settings instead (#595). It asks once, saying it can't be undone, turns notifications off, then asks to sign out. A Radio paired by code can't sign itself out (`409 Not signed in`), so the browser forgets its key, makes a new one and shows its pairing screen; that Radio stays in the Account until an Admin removes it in the Portal.
- **The refusals** show their words in the site's voice: `Not in an Account` as "Ask an Admin to add you", with the email; `Already paired` as "This Radio is already set up. Ask an Admin to link it to you"; `Name taken` and `Bad name` by asking for another name.
- **A Radio never suggests a name from the Person's email,** since every Member hears it.
- **After a 410, it never signs in again by itself.** It forgets its key, makes a new one and shows its pairing screen with the sign-in beneath. A person has to choose to sign in again, so a lost phone an Admin removed doesn't come straight back.

## Settings

What a Radio's settings show, from spec #510. How each platform opens them is its own; #510 still has the R1's way in to decide. So far this section has talk.html's settings (#614) in it.

- **Every Radio's settings show** the Channel and the Radio's name, as READY's line has them, and which build this is, the version stamp.
- **Every Radio with a settings panel shows the Channel's Taking turns,** read only: "Taking turns: Break in" or "Taking turns: Line up", with "An Owner or Admin can change this in the Portal". talk.html links that to the Portal's Channels tab. From [RFC 0013](rfcs/0013-taking-turns.md).
- **Touching settings never starts a Turn.** A Turn coming in closes them and shows LISTENING: the Channel always wins.
- **talk.html:** a gear on the radio screen, beside **change**, opens them over the Channel. The Radio stays on the Channel the whole time, and closing them (**Done** or Escape) needs no rejoin. They show the Channel line, **Change Channel** (the same picker as **change**), **Notify me of** for a paired Radio (#482), **Signed in as … in …** with **Sign out**, or **Log out of this Radio** for one paired by code (#595), and "Version" with the page's `?v=`. The space bar there works the control it's on and never talks. They stay open until closed. No volume (the browser and the OS own it) and no codec (`?codec=` stays a test switch).
