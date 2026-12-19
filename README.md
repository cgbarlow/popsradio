# Pop's Radio

A walkie-talkie with one big button, made for Pop.

Mobile phones can be tricky for older people. Small icons, passcodes, updates and menus get in the way when all they want is an easy way to reach the people they love. This project is a small radio that does one thing first: hold the orange button to talk, let go to listen. It works over Wi-Fi, so the family can be in the next room or the next town. A second radio inside it passes short messages from house to house when the internet is down.

**See it and try it:** https://popsradio.chrisbarlow.nz/

**Watch it talk:** [the hack day film](https://youtu.be/PsA2vVSTCCk), a minute and a half on YouTube.

![A sage green radio on a bedside table, with a big orange button on top, a knob on each side and a shoulder strap](images/platform-bedside_sml.jpg)

*Concept picture of the radio we're building. The design is [locked](docs/Design%20Decisions.md); nothing is built yet.*

The parts, built two ways:

| Wired by hand, from modules | One custom board, as a kit |
| --- | --- |
| ![Eighteen numbered hobby parts laid out on a grey mat, with a speaker and a battery set apart on the right](images/parts-modules_sml.jpg) | ![The base kit: one main board with two card bays, a top board, two small knob boards, three cables, a screen and knobs. Right of a line, sold separately: a speaker, a battery, a mesh card, a 4G card with a screw-on antenna, and a tilt sensor](images/parts-custom-board_sml.jpg) |
| Eighteen parts, about NZ$61, and two to three hours of soldering | The base is about NZ$44 each to make at 100 and NZ$33 at 1,000. No soldering. Mesh, 4G and the tilt sensor plug in as cards |

*Generated pictures, not photos of our parts. Everything right of the line is sold separately. On the site you can [tap each part](https://popsradio.chrisbarlow.nz/build.html#parts) to see what it is.*

The case comes two ways, and other shapes we looked at:

| 3D printed | Plywood | The first bedside radio | Classic handheld | Pocket pebble |
| --- | --- | --- | --- | --- |
| ![The sage green radio on a bedside table](images/platform-bedside_sml.jpg) | ![The same radio in a pale plywood box with finger joints](images/plywood-radio_sml.jpg) | ![Sage green wedge-shaped bedside radio](images/bedside-radio_sml.jpg) | ![Cream handheld radio](images/classic-handheld_sml.jpg) | ![Navy pebble-shaped radio in a hand](images/pocket-pebble-front_sml.jpg) |

## Where it's at

This is a family project. The design is decided, in [Design Decisions](docs/Design%20Decisions.md). The radio itself isn't built yet, but its service, its protocol and several stand-in Radios are, and they talk to each other: two Rabbit R1s, a web browser, an ESP32 puck, an Android phone app and an iPhone app.

**What works today:**

- **Hold to talk between Radios** on a shared Channel, one Talker at a time, with the chirp, busy tone and roger beep. A Radio today is a reflashed Rabbit R1 running our app, a browser on [talk.html](https://popsradio.chrisbarlow.nz/talk.html), an ESP32 puck with a round touch screen, or an Android or iPhone app. On the 4 December [hack day](docs/Hack%20Day%20Action%20Plan.md) the two R1s talked from different rooms and over a phone hotspot ([the film](https://youtu.be/PsA2vVSTCCk)).
- **The phone apps.** The Android app is a signed download from GitHub Releases. The iPhone app is built and tested on every change, but isn't signed or on TestFlight yet ([#295](https://github.com/cgbarlow/popsradio/issues/295), [#309](https://github.com/cgbarlow/popsradio/issues/309)).
- **Accounts and the Portal.** A family's Account holds its Channels, its people and its Radios. In the Portal, an Owner or Admin invites people, chooses each Channel's region, and adds a Radio by the Pairing code it shows. Each Radio then has its own key ([RFC 0003](docs/rfcs/0003-radio-keys-and-pairing.md)). People sign in with a code sent by email, in the Portal, the browser Radio and the Android app.
- **OPEN, hands-free,** on the R1, the phone apps and the browser ([RFC 0012](docs/rfcs/0012-open-mode.md), [Open Mode](docs/protocol.md#open-mode)). The Radio takes Turns by voice, and every other Radio on the Channel shows that it is open. Holding the talk button for 3 seconds pauses it, and it pauses itself after 10 minutes with nobody talking ([RFC 0014](docs/rfcs/0014-tap-to-line-up.md)).
- **Taking turns.** Each Channel is Break in or Line up, set in the Portal. On a Line up Channel, a tap while someone talks joins the Line, and two chirps say it's your turn. Every Turn shows its last 10 seconds counting down ([RFC 0013](docs/rfcs/0013-taking-turns.md)).
- **Transcripts and Notes.** Each Turn's words appear on every Radio on the Channel, and a Radio coming on gets the last 20. Typed Notes sit among them ([RFC 0011](docs/rfcs/0011-typed-messages.md)). Any Member can turn the Channel Private, which stops both being kept.
- **The Channel service** is live at `pops-api.chrisbarlow.nz`.
- **[Overline](docs/protocol.md),** the protocol every Radio speaks, is written up as an Internet-Draft, and changes to it go through [RFCs](docs/rfcs/README.md). Fourteen have been accepted.

**Not as designed yet:**

- **Sign-in.** Radios have their own keys and people sign in, but every Radio still sends one shared test token as well, a hack-day shortcut until proper sign-in is decided ([#153](https://github.com/cgbarlow/popsradio/issues/153)). The iPhone app has no sign-in yet.
- **Notifications.** The R1 shows a line when someone talks on another of its Channels. The service and the browser can send and show notifications, but none go out until the push keys are set ([#478](https://github.com/cgbarlow/popsradio/issues/478)). The phone apps' are still to build ([#483](https://github.com/cgbarlow/popsradio/issues/483), [#484](https://github.com/cgbarlow/popsradio/issues/484)).
- **Encryption.** The design seals messages on the radio so the server can't open them. Today they are protected on the way to the service and no further, and the service reads each Turn to write its Transcript unless the Channel is Private.
- **Audio.** Most Radios send uncompressed audio unless switched to Opus. The iPhone app sends Opus.
- **Delay.** Nobody has measured it yet ([#47](https://github.com/cgbarlow/popsradio/issues/47)). By ear it's about half a second.
- **Pop.** He hasn't had his week with it yet, so OPEN hasn't been tried with him ([#665](https://github.com/cgbarlow/popsradio/issues/665)).

What happened when is in the [changelog](CHANGELOG.md). Each day's changes, with pictures, are in the [changes view](https://popsradio.chrisbarlow.nz/tools/changes.html).

| Stage | What | Status |
| --- | --- | --- |
| 1 | Prove it on stand-ins: two Rabbit R1s, a browser, an ESP32 puck and the phone apps, all on our own Channel service. Then a week with Pop | Nearly done. The R1s were ready on 28 November, the service on 29 November, real audio on the 4 December hack day, Accounts and the phone apps on 5 and 6 December, and OPEN and taking turns on 8 and 9 December. Still to do: the week with Pop, and measuring the delay |
| 2 | Build the radio from modules: three knobs, a 2.4 inch screen, FM and the mesh radio, about NZ$61 in parts | Started. The firmware builds for it and draws its screen. The modules are still to buy and wire ([#453](https://github.com/cgbarlow/popsradio/issues/453)) |
| 3 | A beta: first, its own web address, and the phone apps on the App Store and Google Play (we haven't joined Apple's or Google's developer programmes yet). Then more families try it, on the phone apps and the browser first, and tell us what to fix. We're also looking at crowdfunding to help pay for the first boards | Planned |
| 4 | Put it on one custom board that opens up for plug-in cards: 10 boards, then 100 base kits at about NZ$44 each to make | After 2 |
| 5 | Certify it, then built radios and a batch of 1,000 base kits at about NZ$33 each to make | After the first 100 |
| If needed | A direct path between homes, only if the trials show it's needed | If needed |
| Later | A kids' mini phone: a smaller, cheaper radio that only reaches the people parents approve | Idea |
| Later | Approved apps from other people, on the [platform](docs/Pop's%20Radio%20as%20a%20Platform.md) | Idea |

Stages 2 and 4 are 2a and 2b in [Design Decisions](docs/Design%20Decisions.md#the-order-of-work). Every stage uses the same serverless service, the same code core and the same sounds, so R1s, ESP32 radios, phones and browsers can share a channel. The design is locked in the [service design](docs/Walkie-Talkie%20Service%20Design.md).

### Making the R1 work count

The R1 is a stand-in. Most of what Stage 1 builds is used again in Stage 2:

- **Used again as is:** the serverless service, the protocol, the Portal, the sounds and screen states, and everything learned from the week with Pop.
- **Written once, followed everywhere:** a small C library, `core/`, holds the protocol's Frames, turn-taking, open mode, the playout buffer and the sounds, with their test cases. The ESP32 firmware compiles it, and the R1, phone and browser apps carry ports of it in their own languages. The R1 app's code is now the Android phone app's too.
- **Built first:** a written protocol spec and a laptop test client, so the server can be tested without either device and the two devices can be checked against each other.
- **R1 only, kept small:** reflashing, the button remap and locking the R1 to one app.

Afterwards the R1s can stay on the same channels as the ESP32 radios. The detail is in the [R1 doc](docs/Rabbit%20R1%20Walkie-Talkie%20Research%20and%20Design.md#making-the-r1-work-count-for-stage-2).

## How it works

- **Hold to talk.** One talker at a time, like a real radio. A chirp says it's ready, a roger beep says the message ended.
- **A knob picks who.** The right-hand knob says each name out loud. A channel can be one person or a group, such as the whole family.
- **More than talk.** The left-hand knob picks what the radio is doing: Talk, FM radio, internet radio, or games and a chess clock. The family chooses which appear. Holding the orange button always talks.
- **PUSH / OPEN switch.** Flip to OPEN to talk hands-free, taking turns. It works on group channels too, and the radio says out loud who can hear. The red light stays on whenever the microphone can hear, and every other Radio on the Channel shows that it is open. Only the switch on the radio itself turns it on. An open Turn lasts up to 30 seconds, and if someone presses their talk button, the open Turn gives way to them. Hold the talk button for 3 seconds to pause, and it pauses itself after 10 quiet minutes. It's built on the browser and the phone apps, with a PUSH / OPEN switch by the talk button, and on the R1, by holding READY on the screen for 2 seconds. The puck and the radio's real switch are still to come, and Pop hasn't tried it yet. The rules are in [Overline's Open Mode](docs/protocol.md#open-mode).
- **Opens up.** Take the back off and there are sockets for plug-in cards and sensors, with no soldering. It is the radio Pop's younger self would have opened. For licensed hams, a planned card makes it a 2 m radio, radio to radio. See the [tinkerer's page](https://popsradio.chrisbarlow.nz/tinker.html).
- **A mesh that is always on.** Every built radio carries a small Meshtastic radio that needs no internet. Radios in range pass short text messages along, so a message can cross a suburb in a power cut. It is connectivity, not a mode: there is nothing for Pop to do. Text only, and best efforts.
- **Up and about.** If Pop agrees, his radio tells the family when it has first been used each day, and theirs tell him. It never listens, and it is not an alarm.
- **Who can hear.** The design encrypts each message on the radio, so the Channel service passes it on without being able to open it. That isn't built yet: for now the service can hear the audio, and it keeps a Transcript of each Turn unless the Channel is Private. The microphone hears only while the talk button is held, or while the person with the Radio has switched it to OPEN, with the red light on and every other Radio on the Channel showing it. Nothing can switch it on from anywhere else.
- **Looks after itself.** It keeps the last message for 24 hours, tells the family if it goes offline or the battery runs low, and updates itself overnight.
- **No subscription, ever.** Each set comes with its channels, and their running costs are prepaid for life. More channels can be added later, for life or monthly.

It is not an emergency alarm. In an emergency, call 111.

![Eleven houses on a simple map, each with a Pop's Radio. With the internet down, a message from Chris reaches Pop's radio in three hops through two neighbours' radios](images/mesh-map.svg)

*How the mesh might look. A drawing, not a coverage map.*

## What's in this repo

| Folder | What's in it |
| --- | --- |
| The top level | The site (`index.html`, `tinker.html`, `build.html`, `site.css`), the browser Radio's page (`talk.html`, whose files are in [`talk/`](talk)), this README, the changelog and the licences. The site files stay here so GitHub Pages can serve them |
| [`docs/`](docs) | The design: decisions, the platform brief, the service design, the hardware research and the hack day plan |
| [`reports/`](reports) | Research reports, each answering one question |
| [`research_notes/`](research_notes) | The working notes behind two of the reports |
| [`prompts/`](prompts) | The prompts used to make the pictures |
| [`images/`](images) | The pictures and drawings |
| [`models/`](models) | 3D models of the radio: the Blender file and an STL export |
| [`service/`](service) | The Channel service: a Cloudflare Worker with one Durable Object per Channel, live at `pops-api.chrisbarlow.nz`. It implements Overline and makes the Transcripts |
| [`android/`](android) | The R1 app: the radio screen (state word, side button and on-screen talk button, Transcripts and the Private chip) and a home screen with Pop's Radio, Claude, Ruru and the Mac mini. Kotlin, no Android Studio needed |
| [`core/`](core) | The plain C that an ESP32 Radio shares with any other C build: Frames, turn-taking, the playout buffer and the Radio sounds. It needs no hardware to test |
| [`firmware/`](firmware) | The ESP32 puck: a Radio on a Waveshare ESP32-S3 board with a round touch screen |
| [`tools/`](tools) | Scripts for the build. `tools/r1/` backs up, unlocks, reflashes and roots the R1s, remaps the side button, installs our app, and shows progress live |

| File | What it is |
| --- | --- |
| [`index.html`](index.html) | The project site. Includes a simulator you can try in the browser |
| [`tinker.html`](tinker.html) | The site's page for tinkerers: opening the radio up, the sockets, the cards, and what it can and can't do |
| [`build.html`](build.html) | The site's second page: the board, the parts, the costs, kits, the mesh and the other shapes |
| [Design Decisions](docs/Design%20Decisions.md) | What is locked: the radio, the custom board, the always-on mesh, and kits or built radios. Start here |
| [Rabbit R1 Walkie-Talkie Research and Design](docs/Rabbit%20R1%20Walkie-Talkie%20Research%20and%20Design.md) | Stage 1: the R1 hardware, reflashing, the app, networking, and designing for Pop |
| [Walkie-Talkie Beyond the R1: Minimum Hardware](docs/Walkie-Talkie%20Beyond%20the%20R1%20Minimum%20Hardware.md) | The ESP32 research behind Stage 2: the simpler one-knob build, pairing, power, and open channel mode |
| [Walkie-Talkie Service Design](docs/Walkie-Talkie%20Service%20Design.md) | The locked design: serverless service, updates, shared code, family app, lifetime costs, the guarantee and the roadmap |
| [R1 Flashing Runbook](docs/R1%20Flashing%20Runbook.md) | Step by step from stock R1 to rooted LineageOS on a Linux laptop: backup, unlock, flashing, Magisk, the side button as push-to-talk and a home screen. Done on both R1s, with what went wrong and the fixes |
| [R1 Zello Smoke Test](docs/R1%20Zello%20Smoke%20Test.md) | The hack-day fallback (not our app), and it works: both R1s talk over Wi-Fi through Zello, with the side button as the talk button, about 0.5 s delay |
| [Overline](docs/protocol.md) | The protocol spec, as an Internet-Draft in kramdown-rfc: the WebSocket messages and the audio frame shared by R1s, ESP32 radios and phones |
| [Architecture](docs/architecture.md) | How it fits together today, with diagrams: the Radios, the site, the Channel service on Cloudflare, what is kept where, a Turn, and signing in |
| [Client behaviour](docs/client-behaviour.md) | What every Radio shows and plays: states, sounds, colours, Transcripts and the Private chip. Not part of the wire spec |
| [Hack Day Action Plan](docs/Hack%20Day%20Action%20Plan.md) | The plan for getting the two R1s talking at the 4 December hack day: what to do beforehand, and how to spend the day |
| [Changelog](CHANGELOG.md) | What the project could do, and when: one entry for each day something changed |
| [Walkie talkie without central relay](reports/Walkie%20talkie%20without%20central%20relay.md) | Research on running without a central relay, and the recommendation adopted |
| [NZ addressable market and opportunities](reports/NZ%20addressable%20market%20and%20opportunities.md) | Research on the size of the New Zealand market, for families and for rest homes, hospitals and other organisations, by category and region |
| [Similar products and competitors](reports/Similar%20products%20and%20competitors.md) | Research on products like Pop's Radio around the world, what they cost, and what that means for the plan |
| [Custom PCB and cost-down](reports/Custom%20PCB%20and%20cost-down.md) | Research on putting the whole platform radio, with Meshtastic, on one custom board: parts, costs at 100 and 1,000, the base kit and certification |
| [Modular platform and base unit cost](reports/Modular%20platform%20and%20base%20unit%20cost.md) | Research on a cheap base radio that opens up for plug-in modules: what works, what does not, and a revised cost of about NZ$33 a base. Accepted: decisions 13 to 23 |
| [Looking out for Pop](reports/Looking%20out%20for%20Pop.md) | Research on software and sensors that help the family look out for Pop: a daily "up and about", plug-in room sensors, what to leave out, and the rules that make it acceptable. Accepted: decisions 25 to 27 |
| [Walkie-Talkie Image Prompts](prompts/Walkie-Talkie%20Image%20Prompts.md) | Prompts for the parts pictures (every module, and the same radio on the custom board) and the earlier shapes |
| [Pop's Radio as a Platform](docs/Pop's%20Radio%20as%20a%20Platform.md) | The radio we are building: a stout radio with three free-turning knobs that also plays FM and internet radio and simple games, passes mesh messages, and could take approved apps |
| [Pop's Radio Platform Image Prompts](prompts/Pop's%20Radio%20Platform%20Image%20Prompts.md) | Prompts for concept pictures of the platform unit |
| [`images/`](images) | Concept pictures. These are generated images, not photos of real units |

## Running the site locally

The site is three HTML files and a stylesheet, with no build step. Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

Then go to http://localhost:8000.

To update the progress shown on the site, change the `done` numbers in the `PLAN` object near the bottom of `index.html`.

## Licence

Free for non-commercial use. Build one for your own family, change it, share it. A home-built radio can run on your own copy of the service for free, or join ours with channels from the same [price list](docs/Walkie-Talkie%20Service%20Design.md#prices-kept-simple) as everyone else.

- **Code** (including `index.html`): [PolyForm Noncommercial 1.0.0](LICENSE)
- **Research documents and images:** [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Credit Chris Barlow, don't use them commercially, and share any changed versions under the same licence.

The case comes two ways, 3D printed or plywood, and the plans for both will be free. Homes without Wi-Fi can plug a 4G card and a SIM into any radio, which can then share its connection as a small Wi-Fi hotspot.

Building or selling radios commercially needs a licence. See [COMMERCIAL.md](COMMERCIAL.md).
