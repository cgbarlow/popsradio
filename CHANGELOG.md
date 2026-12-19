# Changelog

What Pop's Radio could do, and when. One entry for each day something changed for a person using or building it, newest first. Dates are New Zealand time.

This is the short version. Every pull request, with pictures, is in the [changes view](https://popsradio.chrisbarlow.nz/tools/changes.html), and where the project stands now is in the [README](README.md#where-its-at).

**Keeping it:** when a pull request changes what a Radio, the service or the site can do, or finishes a stage, add a line under today's date in the same pull request. Say what someone can now do, not what the code does. Fixes, refactors and review changes don't go here.

## 20 December 2026

- **Ruru and Claude on the R1's home screen,** in place of Zello. Hold the side button on the Ruru screen to talk to Ruru, and Claude opens the Claude app.

## 10 December 2026

- **The stages are reworked** on the site and in the README. Stage 1 now covers every stand-in Radio, the phone apps are part of it rather than "later", and a beta, with crowdfunding being looked at, is a stage of its own.

## 9 December 2026

- **Tap to line up.** On a Line up Channel, a tap while someone talks joins the Line, and two chirps say it's your turn. On the R1, the phones and the browser ([RFC 0014](docs/rfcs/0014-tap-to-line-up.md)).
- **Hold for 3 seconds to pause OPEN,** on every Radio that has it. A quick tap no longer pauses.

## 8 December 2026

- **OPEN, hands-free.** A Radio switched to OPEN takes Turns by voice: on the R1 with a touch-and-hold on its screen, and with a PUSH / OPEN switch on the phones and the browser. The R1, the phones, the browser and the Portal show who is open. It pauses itself after 10 quiet minutes ([RFC 0012](docs/rfcs/0012-open-mode.md)).
- **Taking turns.** An Admin sets each Channel to Break in or Line up in the Portal. On Line up, people wait in a Line for the Floor ([RFC 0013](docs/rfcs/0013-taking-turns.md)).
- **The countdown.** Every Turn shows its last 10 seconds: a Turn lasts up to 60 s, or 30 s hands-free.
- **Notes.** Type a few words onto a Channel from the phones or the browser. The R1, the phones and the browser show them among the Transcripts ([RFC 0011](docs/rfcs/0011-typed-messages.md)).
- **The R1 shows a line** when someone talks on another of its Channels.
- **A security review,** [published](docs/security-review-2026-12.md), with its fixes: limits on sizes and rates, less personal data kept, and a Radio reaches only its own Channels.

## 7 December 2026

- **Notifications, built in the service:** one path for phones and browsers ([RFC 0009](docs/rfcs/0009-notifications.md)), and the browser Radio can show them. None go out until the push keys are set (#478).
- **A Channel link from the Portal** sets a browser up as a Radio and joins it.

## 6 December 2026

- **An Android phone app.** It pairs, holds to talk, stays on the Channel with the screen off, and works with a headset button. A signed copy is on GitHub Releases.
- **Sign in** on the Android app and the browser Radio, beside pairing, and a signed-in Radio follows that person's Channels.
- **CLOSED.** Every Radio says so when its family's Account is closed.
- **The puck pairs** like any Radio, and sets up its Wi-Fi from a phone.
- **The module radio's firmware has begun.** The puck and the radio build from one firmware, and the radio's 2.4 inch screen is drawn.
- **The [architecture](docs/architecture.md) is written up:** the service, its stores, the sign-in and every Radio, with diagrams.

## 5 December 2026

- **Accounts.** A family's Account holds its Channels, its people and its Radios, with Owners and Admins.
- **The Portal.** An Admin manages the Channels, sees what changed, invites people by email, and adds a Radio by the Pairing code it shows. The Portal is behind a sign-in.
- **Pairing.** Each Radio has its own key and joins its Channels by reference, not by name ([RFC 0003](docs/rfcs/0003-radio-keys-and-pairing.md), [RFC 0004](docs/rfcs/0004-channel-list-and-join-by-reference.md)). The R1 shows its Pairing code.
- **Channel regions.** Each Channel runs in a region, chosen when it is made.
- **An iPhone app,** in a day: pairing, the Channel list, hold to talk, playback, Opus, Transcripts, Private and the sounds. It is built and tested on every change, but isn't signed or on TestFlight yet.
- **Ready for a beta:** the service can take Applications, and we can review them and invite a family.

## 4 December 2026: hack day

Stage 1c is done: the two R1s talk through our own app.

- **Real audio between R1s.** The R1 app captures the microphone, with Pre-roll so the first word isn't lost, plays the Talker, and makes the Radio sounds. Chris checked it with the R1s in different rooms, and over a phone hotspot: speech is clear both ways and the delay feels about half a second. The measured delay is still to come (#47).
- **The browser Radio talks with the R1s,** with the same audio, sounds and Transcripts.
- **An ESP32 puck is a Radio.** A Waveshare ESP32-S3 board with a round touch screen talks and listens on a Channel with the others ([video](images/hack-day/hack-day-video1.mp4)). Its microphone and speaker code is still in review (#141).
- **Transcripts.** The service writes each Turn's words and sends them to every Radio on the Channel. It keeps the last 20 for a Radio coming on. Very short or near-silent Turns get none.
- **Private.** Any Member can turn a Channel Private, and no Turn is transcribed while it is.
- **One look for every Radio.** The same words, colours and sounds on the R1, the browser and the puck, in [client behaviour](docs/client-behaviour.md).
- **The protocol is Overline.** The spec is now an Internet-Draft, and changes to it go through [RFCs](docs/rfcs/README.md). The first two were accepted and folded in: Radios offer the `overline.v1` subprotocol, and Opus is codec 1.
- **Opus.** The R1 and the browser play Opus, and send it behind a switch that is off by default.
- **On the R1:** the screen dims and sleeps while the Radio stays on the Channel, a panel shows who's on, and Transcripts scroll back by touch.
- **The Portal is planned:** an Account's Channels and pairing a Radio, in place of the shared test token (#200).
- **[The film](images/hack-day/pops-radio-film.mp4):** 93 seconds of the day.

## 3 December 2026

- **A browser is a Radio.** [talk.html](https://popsradio.chrisbarlow.nz/talk.html) joins a Channel, shows who's on, and takes the Floor.
- **Ready for two people and two agents.** The working rules ([AGENTS.md](AGENTS.md)), the glossary ([CONTEXT.md](CONTEXT.md)), and the hack day's work as issues under one spec (#61).

## 29 November 2026

Stage 1b is done.

- **The Channel service is live** at `pops-api.chrisbarlow.nz`: joining a Channel and taking turns.
- **Our app is on both R1s.** They take turns through the service with the side button. No audio yet.
- **On the site:** a ham radio card, and two aerial sockets on the back of the radio.

## 28 November 2026

Stage 1a is done.

- **Both R1s are ready:** reflashed, rooted, and the side button remapped as push-to-talk, following the [runbook](docs/R1%20Flashing%20Runbook.md).
- **The fallback works.** Both R1s talk over Wi-Fi through Zello, with about half a second of delay ([smoke test](docs/R1%20Zello%20Smoke%20Test.md)).

## 25 November 2026

- **The first R1 is reflashed and rooted,** and the steps are written down as the runbook.

## 20 November 2026

- **Protocol spec v0.1,** as a draft for both of us to agree.

## 14 to 16 November 2026

- **The project site** is up at [popsradio.chrisbarlow.nz](https://popsradio.chrisbarlow.nz/), with a simulator and open channel mode.
- **Free for non-commercial use,** with a licence needed to sell.
- **Research reports:** running without a central relay, the New Zealand market, similar products, and the custom board's costs.
- **The hack day plan** for 4 December.
- **The design is locked on 16 November:** the platform radio with three knobs, the custom board with plug-in cards, and the always-on mesh ([Design Decisions](docs/Design%20Decisions.md)).
