---
title: "Overline: A Lightweight Push-to-Talk Radio Protocol"
abbrev: Overline
docname: draft-barlow-overline-00
category: exp
submissiontype: independent
ipr: trust200902
# Independent Stream: no IETF area or working group.
keyword:
  - push-to-talk
  - WebSocket
  - voice
stand_alone: yes
pi: [toc, sortrefs, symrefs]

author:
  - name: Chris Barlow
  - name: Richard Fortune

normative:
  RFC3986:
  RFC4648:
  RFC5234:
  RFC6234:
  RFC6455:
  RFC6716:
  RFC8030:
  RFC8032:
  RFC8259:
  RFC8291:
  RFC8292:
  RFC9110:

informative:
  RFC6562:
  RFC4918:
  RFC6585:
  RFC8446:
  CLIENT-BEHAVIOUR:
    title: "Overline client behaviour"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/client-behaviour.md
    date: false
  OVERLINE-RFC0003:
    title: "Overline RFC 0003: Radio keys and pairing"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0003-radio-keys-and-pairing.md
    date: 2026-12-05
  OVERLINE-RFC0004:
    title: "Overline RFC 0004: The Channel list and joining by reference"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0004-channel-list-and-join-by-reference.md
    date: 2026-12-05
  OVERLINE-RFC0005:
    title: "Overline RFC 0005: Waking a Radio for a Turn"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0005-waking-a-radio.md
    date: 2026-12-05
  OVERLINE-RFC0006:
    title: "Overline RFC 0006: A signed-in Person's Radio"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0006-signed-in-radio.md
    date: 2026-12-05
  OVERLINE-RFC0007:
    title: "Overline RFC 0007: Telling a Radio its Account's Transcripts are paused"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0007-transcripts-paused.md
    date: 2026-12-05
  OVERLINE-RFC0008:
    title: "Overline RFC 0008: Telling a Radio its Account is closed"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0008-account-closed.md
    date: 2026-12-06
  OVERLINE-RFC0009:
    title: "Overline RFC 0009: Notifications through the push path"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0009-notifications.md
    date: 2026-12-07
  OVERLINE-RFC0010:
    title: "Overline RFC 0010: Limits on Frames, text messages, seq and the Floor re-take"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0010-frame-and-floor-limits.md
    date: 2026-12-08
  OVERLINE-RFC0011:
    title: "Overline RFC 0011: Notes, typed words on a Channel"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0011-typed-messages.md
    date: 2026-12-08
  OVERLINE-RFC0012:
    title: "Overline RFC 0012: Open mode, hands-free Turns"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0012-open-mode.md
    date: 2026-12-08
  OVERLINE-RFC0013:
    title: "Overline RFC 0013: Taking turns, Break in or Line up, and the Turn's countdown"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0013-taking-turns.md
    date: 2026-12-08
  OVERLINE-RFC0014:
    title: "Overline RFC 0014: Tap to line up, your turn in 5 seconds, and hold 3 seconds to pause"
    target: https://github.com/cgbarlow/popsradio/blob/main/docs/rfcs/0014-tap-to-line-up.md
    date: 2026-12-09
  FCM-HTTP-V1:
    title: "Send a message using the HTTP v1 API"
    target: https://firebase.google.com/docs/cloud-messaging/send/v1-api
    author:
      - org: Google
    date: false
  FCM-MESSAGE:
    title: "Method: projects.messages"
    target: https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages
    author:
      - org: Google
    date: false
  FCM-ERRORS:
    title: "ErrorCode"
    target: https://firebase.google.com/docs/reference/fcm/rest/v1/ErrorCode
    author:
      - org: Google
    date: false
  FCM-PRIORITY:
    title: "Android message priority"
    target: https://firebase.google.com/docs/cloud-messaging/android/message-priority
    author:
      - org: Google
    date: false
  PUSH-API:
    title: "Push API"
    target: https://www.w3.org/TR/push-api/
    author:
      - org: W3C
    date: false
  USERSNOTIFICATIONS:
    title: "User Notifications"
    target: https://developer.apple.com/documentation/usernotifications
    author:
      - org: Apple Inc.
    date: false
  APNS-RESPONSES:
    title: "Handling notification responses from APNs"
    target: https://developer.apple.com/documentation/usernotifications/handling-notification-responses-from-apns
    author:
      - org: Apple Inc.
    date: false
  APNS:
    title: "Sending notification requests to APNs"
    target: https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns
    author:
      - org: Apple Inc.
    date: false
  APPLE-PTT:
    title: "Creating a Push to Talk app"
    target: https://developer.apple.com/documentation/pushtotalk/creating-a-push-to-talk-app
    author:
      - org: Apple Inc.
    date: false

--- abstract

Overline is a lightweight push-to-talk radio protocol. A person holds a button,
speaks, and every other Radio on the same Channel hears them. Each Radio keeps one
WebSocket to a Channel service, which grants the Floor to one Talker at a time and
passes that Talker's audio Frames to every other Member unchanged. This document
specifies the connection, the JSON control messages, the binary audio Frame, the
turn-taking rules, the Transcript and Private features, and how a Radio signs its
requests with its own key, is paired or signed in, learns its Channels, is
woken to hear a Turn from its start, is told about Turns on the Channels it is
not on, and is told when its Account is closed. It also specifies Notes: words
a Member types and sends to its Channel, and open mode, in which a Radio that
the person with it has switched to OPEN takes Turns by voice, with every Member
shown that it is open. Each Channel's Taking turns setting says whether a
pressed button breaks into an open Turn or waits in a Line, and every Radio is
told how long the current Turn has left.

--- middle

# Introduction

Overline is the wire protocol between every Radio and the Channel service. Any
Radio that follows it can talk to any other, whatever its hardware: a phone app, a
small embedded radio, or a web browser.

In outline:

- **One WebSocket per Radio per Channel,** over TLS on port 443, to the Channel
  service, with the subprotocol `overline.v1` naming the version.
- **JSON text messages for control, binary messages for audio.** The control
  messages `floor`, `granted`, `denied`, `talking` and `end` carry the
  turn-taking, and `joined` and `member` say who is on the Channel.
- **An 8-byte header on every audio Frame,** readable by the service, followed by
  the audio: one 20 ms Opus packet, or 20 ms of raw samples.
- **The service enforces the Floor:** one Talker at a time, and it drops audio
  from anyone else. It passes audio on byte for byte and never changes it.
- **Each Radio has its own key pair** and signs its requests with it. An Admin
  adds a Radio to an Account with the Pairing code it shows, or a Person signs
  in on it. The Radio then fetches its Channel list and joins each Channel by
  the Channel's reference.
- **Open mode** lets a Radio take Turns by voice, hands-free, when the person
  with it switches it on at the Radio. Every Member sees that it is open, and on a
  Break in Channel a pressed button still beats it ({{open-mode}}).
- **Taking turns** is a Channel's setting, chosen by an Owner or Admin: Break
  in, where a pressed button ends an open Turn, or Line up, where a tap while
  someone talks waits in the Line for the Floor ({{taking-turns}}). Every Radio
  is told how long a Turn has left, for a countdown.

This version carries some shortcuts taken for early testing: TLS only with no
end-to-end sealing, a shared test token alongside the Radio's own key, joining
by Channel name, and accepting a Radio that offers no subprotocol. Each is
listed in {{hack-day-shortcuts}} with what replaces it, and all must be replaced
before this document is submitted.

What a Radio shows on its screen and which sounds it plays are not part of this
specification. They are described in {{CLIENT-BEHAVIOUR}}.

## Requirements Language

{::boilerplate bcp14-tagged}

## Terminology

Radio:
: Any device a person talks and listens through, such as a phone app, an
  embedded radio or a web browser. The client side of this protocol.

Channel:
: A group of Radios that hear each other. A Channel is identified by its
  reference; its Channel name is only a label.

Reference:
: The opaque string the service gives a Channel. It never changes, whatever the
  Channel is called.

Channel name:
: The label people see and type for a Channel, such as `kitchen`. Unique within
  its Account, not on its own, and never the Channel's identity. An Admin may
  change it.

Account:
: What owns Channels and Radios. Channel names are unique within an Account.

Admin:
: A person who manages an Account: its Channels, and which Radios are Members of
  which Channels.

Person:
: Someone who signs in. A Person can be in several Accounts. A Person is not a
  Member: one Person's Radios are several Members.

Radio key:
: The Ed25519 key pair a Radio makes for itself ({{radio-keys}}). Its private half
  never leaves the Radio.

Pairing code:
: The six-character code a Radio that has not been added shows, so that an Admin
  can add it to an Account ({{pairing}}).

Paired:
: A Radio whose key is bound to an Account, with a name: added by an Admin with
  its Pairing code ({{pairing}}), or signed in by a Person ({{signing-in}}).

Signed in:
: A paired Radio that a Person bound to themselves by signing in on it
  ({{signing-in}}). Its Channels are that Person's Channels in the Account.

Member:
: A Radio linked to a Channel. A Member is **on the Channel** while it has an
  open connection to it.

Channel service (the service):
: The server side of this protocol. It runs the Floor and passes Frames between
  the Members of each Channel.

Floor:
: The right to talk on a Channel. Only one Member holds it at a time.

Talker:
: The Member that holds the Floor.

Turn:
: One hold of the talk button by the Talker, or one open Turn, from `granted` to
  `end`. Numbered on the wire by the `spurt` field. A Turn ends at its limit: 60
  seconds, or 30 for an open Turn ({{turn-taking}}).

Frame:
: 20 ms of audio in one binary WebSocket message, with its 8-byte header.

Talk button:
: The control a person holds to talk: a physical button, or one on a screen.

Pre-roll:
: The audio a Radio captures between the talk button going down and `granted`
  arriving, sent at the start of the Turn.

Transcript:
: The words of one Turn, made once from the Talker's recording and sent to every
  Member of the Channel.

Note:
: Words a Member types and sends to its Channel, instead of holding the talk
  button ({{notes}}). A Note is not a Turn: it needs no Floor, and has no audio,
  no `spurt` and no Transcript. Radios show it with the Transcripts, in time
  order.

Open:
: A Member whose Radio is switched to OPEN by the person with it, so that its
  microphone can hear without the talk button held. Its Turns start and end by
  voice ({{open-mode}}).

Open Turn:
: A Turn taken by an open Member, started when its Radio heard speech rather
  than by the talk button ({{open-turns}}).

Taking turns:
: A Channel's setting for how its Floor is shared when two want it: **Break in**
  (the default) or **Line up** ({{taking-turns}}). An Owner or Admin sets it;
  every Member is told.

Line:
: On a Line up Channel, the Members waiting for the Floor, in the order they
  asked, at most 5. A Member joins it with a tap of the talk button, open or
  not, and stays in it until it taps again or its turn comes; the first in it is
  granted the Floor the moment the Turn ends, and has 5 seconds to start
  ({{the-line}}).

Push token:
: A token a platform's push service gives a Radio, which the service uses to
  wake that Radio when a Turn starts, or to notify it
  ({{waking-and-notifying-a-radio}}).

Sender id:
: A small integer the service gives each connection, used in control messages
  (`id`, `who`, `you`) and in the Frame header (`sender`).

The ABNF in this document uses the notation of {{RFC5234}}.

# Connecting

A Radio opens one WebSocket {{RFC6455}}. A paired Radio joins a Channel by its
reference, taken from its Channel list ({{the-channel-list}}), and signs the
request ({{signing-a-request}}):

~~~
wss://<service host>/ref/<ref>/ws?token=<token>&key=<key>&ts=<ts>
                                 &nonce=<nonce>&sig=<sig>
~~~

A Radio that is not paired joins by Channel name:

~~~
wss://<service host>/channel/<channel>/ws?token=<token>&name=<name>
~~~

Each URL is one line; the first is folded above to fit the page. Joining by
Channel name is accepted only during the move to references
({{hack-day-shortcuts}}). A paired Radio MUST join by reference.

| Part | Rule |
|---|---|
| `ref` | The Channel's reference, exactly as the Channel list gave it ({{the-channel-list}}) |
| `channel` | The Channel name: 1 to 32 characters from `a-z`, `0-9` and `-`. The service resolves it within the one Account |
| `name` | By name only: the name others see and hear, 1 to 32 characters of plain text, percent-encoded {{RFC3986}}. Plain text has no control or format characters (Unicode's Cc and Cf, such as zero-width and bidi controls, except an emoji's own joiners) and no line or paragraph separators, so one Member cannot pass for another. By reference it is not sent: the service takes the Member's name from the Radio's record, the `radio` of its Channel list, and ignores a `name` sent anyway |
| `token` | The shared test token ({{hack-day-shortcuts}}). Sent in the query because browsers cannot set headers on a WebSocket |
| `replay` | By reference only, optional: `1` asks for the Channel's kept Turn from its start ({{hearing-a-turn-from-its-start}}). Inside the signed query like any other parameter. The join by name ignores it |
| `key`, `ts`, `nonce`, `sig` | By reference only: the signature ({{signing-a-request}}), with method `GET`, path `/ref/<ref>/ws` and no body |
{: title="Connection URL parts"}

~~~ abnf
ref     = 1*64( ALPHA / DIGIT / "-" / "_" )
channel = 1*32( %x61-7A / DIGIT / "-" )
~~~

A reference is opaque. A Radio MUST store and send it exactly as given and MUST
NOT read anything into it.

The service MUST answer before the upgrade with HTTP {{RFC9110}} status:

| Status | Body | When |
|---|---|---|
| 400 | | A bad Channel name or `name` |
| 400 | `No such Channel` | By name, no Channel of that name in the Account |
| 400 | `The Channel is archived` | By name, the Channel is archived |
| 400 | `Bad reference` | `ref` does not match the rule above |
| 400 | `No supported Overline version` | No supported Overline version ({{subprotocol}}) |
| 400 | | By reference, a signature parameter missing or malformed ({{signing-a-request}}), or `replay` with a value other than `1` |
| 401 | | A wrong token, or by name a request signed with a Radio's key; or, by reference, `Bad signature`, `Clock` or `Replayed` ({{signing-a-request}}) |
| 403 | `Not paired` | By reference, the key is not paired ({{unknown-and-removed-keys}}) |
| 404 | `No such Channel` | By reference, no Channel has this reference, it was deleted, or it is not on the Radio's Channel list |
| 404 | `The Channel is archived` | By reference, the Channel is archived |
| 409 | `Channel full` | Ten Members are already on the Channel |
| 410 | `Removed` | By reference, the key was removed ({{unknown-and-removed-keys}}) |
| 423 | `Account closed` | The Radio's Account is closed, or by name, the Channel is in a closed Account ({{closed-accounts}}). Carries `Retry-After` in seconds |
{: title="Answers before the upgrade"}

A browser cannot see these codes, only that the connection failed. On 404 a
Radio fetches its Channel list again ({{the-channel-list}}). On 423 it waits
`Retry-After` ({{closed-accounts}}).

A Radio that joins by reference and a Radio that joins by name land on the same
Channel when the name resolves to that reference, and hear each other. Nothing
on the connection says which way either came: the subprotocol, `joined`, the
control messages and the Frames are the same.

**One connection is one Channel.** To change Channel, a Radio closes its
connection and opens a new one. A Channel holds up to ten Members.

There is no client "join" message: the URL does that job, and `joined`
({{joined}}) is the answer.

**Archived and deleted Channels, and closed Accounts.** When an Admin archives or
deletes a Channel, the service closes every connection to it with status code
1000 and the reason `archived` or `deleted`. A paired Radio then fetches its
Channel list again. When an Admin takes a Radio off a Channel, the service sends
it `channels` ({{channels}}) and then closes its connections to that Channel the
same way, with the reason `deleted`: to that Radio the Channel is gone. When an
Account is closed ({{closed-accounts}}), the service
closes every connection on every one of its Channels with status code 1000 and
the reason `closed`.

A Radio MUST treat a close with a reason it does not know as a drop, and
reconnect with its usual backoff ({{reconnecting}}).

## Subprotocol

The WebSocket subprotocol {{RFC6455}} agrees the connection's Overline version
before either side sends anything. Version N of Overline is the subprotocol
`overline.v<N>` ({{versioning}}); this document is `overline.v1`.

**The Radio offers.** A Radio MUST send `Sec-WebSocket-Protocol: overline.v1` in
its opening handshake (Section 4.1 of {{RFC6455}}). A Radio that speaks several
versions lists them all, newest first, for example `overline.v2, overline.v1`.
The URL and its query are the same as without it. The token never goes in
`Sec-WebSocket-Protocol`.

**The service selects.** The service picks the highest version it speaks from
those offered and sends it back in the 101 response, as in
`Sec-WebSocket-Protocol: overline.v1` (Section 4.2.2 of {{RFC6455}}). It ignores
offered values it does not know.

**Nothing it knows.** If the Radio offered one or more subprotocols and none is an
`overline.v<N>` the service speaks, the service MUST refuse before the upgrade
with HTTP status **400** and the body `No supported Overline version`. It MUST NOT
accept the connection without a subprotocol: a browser fails that connection
anyway, and other Radios would connect speaking a version the service does not.

**Offered nothing.** If the Radio sends no `Sec-WebSocket-Protocol` header, the
service accepts it as `overline.v1`, sends no subprotocol back, and logs
`no subprotocol` with the Radio's reference and the Channel's, never a name.
This is a temporary fallback
({{hack-day-shortcuts}}).

~~~
GET /channel/kitchen/ws?token=...&name=Bob HTTP/1.1
Upgrade: websocket
Sec-WebSocket-Protocol: overline.v1

HTTP/1.1 101 Switching Protocols
Sec-WebSocket-Protocol: overline.v1
~~~
{: title="A Radio offers overline.v1 and the service selects it"}

~~~
GET /channel/kitchen/ws?token=...&name=Bob HTTP/1.1
Sec-WebSocket-Protocol: overline.v9

HTTP/1.1 400 Bad Request

No supported Overline version
~~~
{: title="A Radio offers only a version the service does not speak"}

**When they disagree.** If a Radio gets back a subprotocol it did not offer, it
fails the connection (Section 4.1 of {{RFC6455}}). If `joined`'s `v` ({{joined}})
is not the selected N, the Radio closes the connection with status code 1002
(protocol error), logs it, and reconnects with its usual backoff
({{reconnecting}}): it is a service fault, not something to work round. A Radio
that sent no subprotocol takes `joined`'s `v` as its version.

## Keeping the Connection Alive

A Radio MUST send the text message `{"t":"ping"}` every 30 seconds. The service
MUST answer `{"t":"pong"}`. If no `pong` arrives within 10 seconds, the Radio
MUST treat the link as down and reconnect.

The service answers `ping` without waking any per-Channel state, so that idle
Radios cost nothing. The 30-second interval keeps mobile network address
mappings open, which expire after a median of 65 seconds.

## Reconnecting

After any drop, a Radio MUST wait 1 second before reconnecting, doubling the wait
each time up to 30 seconds, and MUST add up to 1 second of random delay each
time, so that a service restart does not bring every Radio back at the same
instant.

# Radio Keys

Each Radio makes its own key pair and signs its requests to the service with it.
The reasons for the choices below are in {{OVERLINE-RFC0003}}, and for signing
in and out in {{OVERLINE-RFC0006}}.

## The Key Pair

A Radio's key pair is Ed25519 {{RFC8032}}. On the wire, a public key is its 32
raw bytes in base64url without padding (Section 5 of {{RFC4648}}), 43
characters, and a signature is its 64 bytes, also base64url without padding, 86
characters. Where a field names the algorithm, its value is `Ed25519`.

The private key MUST stay on the Radio and SHOULD be non-exportable: in the
platform's key store where there is one, otherwise in the Radio's encrypted
storage. It is never sent anywhere, backed up, or shared between Radios.

A Radio makes a key pair the first time it starts with none. It MUST make a new
one, and forget the old, when the service answers **410** to any request it
signs ({{unknown-and-removed-keys}}), when it signs out ({{signing-out}}), and when
a person resets the Radio to how it came, which loses the key anyway. A Radio
never reuses a removed key.

## Signing a Request

A signed request carries four query parameters, with `sig` last:

| Parameter | Value |
|---|---|
| `key` | The Radio's public key: 43 characters of base64url |
| `ts` | When the Radio signed it, in milliseconds since 1970-01-01T00:00:00Z, as a decimal integer |
| `nonce` | 16 random bytes, base64url without padding: 22 characters. New for every request |
| `sig` | The Ed25519 signature of the signed text below: 86 characters of base64url. MUST be the last parameter, and appear once |
{: title="Signature parameters"}

The **signed text** is these five lines, joined by a single line feed (`%x0A`),
with no line feed at the end, encoded as UTF-8:

| Line | Value |
|---|---|
| 1 | The literal `overline-v1` |
| 2 | The HTTP method in capitals: `GET` or `POST`. The WebSocket join is `GET` |
| 3 | The request path exactly as sent, percent-encoding and all, without the query, such as `/radio/channels` |
| 4 | The query exactly as sent, from after the `?` up to but not including `&sig=`. It includes `key`, `ts` and `nonce`, and any other parameters, such as `token` |
| 5 | The SHA-256 {{RFC6234}} of the request body, base64url without padding. For a request with no body (`GET`, the WebSocket join) it is the hash of no bytes: `47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU` |
{: title="The signed text"}

The service takes the raw query from the request line and cuts it at `&sig=`. A
Radio MUST NOT add parameters after `sig`. A test vector is in {{test-vectors}}.

The service checks, in this order, and answers the first that fails:

1. `key`, `ts`, `nonce` and `sig` are present and well formed, and `sig` is last
   and appears once: otherwise **400**.
2. The signature verifies over the signed text with `key`: otherwise **401**
   `Bad signature`.
3. `ts` is within **5 minutes** of the service's clock, either way: otherwise
   **401** `Clock`.
4. The key is paired: otherwise **403** or **410**
   ({{unknown-and-removed-keys}}). `POST /radio/pair` ({{pairing}}) registers an
   unknown key here instead, and `POST /radio/sign-in` ({{signing-in}}) accepts
   one.
5. This `nonce` has not been seen with this `key` before: otherwise **401**
   `Replayed`. The service remembers each nonce for 10 minutes, and only for keys
   it has registered.

**The shared test token.** While it lasts ({{hack-day-shortcuts}}), only the
requests that took it before keyed Radios take it now: the WebSocket join,
`/transcribe` and `/transcripts`. A signed request to one of those carries the
token as well, inside the signed query. The service checks the token as before
and the signature as above, and refuses a request whose signature fails even if
the token is right. `POST /radio/pair`, `POST /radio/sign-in`,
`POST /radio/sign-out`, `GET /radio/channels` and `POST /radio/push` take no
token: the signature is enough, with the Person's sign-in for `/radio/sign-in`.

**Clocks.** Every answer from the service MUST carry an HTTP `Date` header
(Section 6.6.1 of {{RFC9110}}). A Radio SHOULD keep the difference between its
own clock and the last `Date` it saw, and sign with its own clock plus that
difference. On **401** `Clock`, it MUST take the difference from that answer's
`Date` and retry once with a new `ts` and `nonce`.

**Which requests are signed.** A paired Radio signs every request it makes to the
service:

| Request | Defined in |
|---|---|
| `POST /radio/pair` | {{pairing}} |
| `POST /radio/sign-in` | {{signing-in}} |
| `POST /radio/sign-out` | {{signing-out}} |
| `GET /radio/channels` | {{the-channel-list}} |
| `POST /radio/push` and `GET /radio/push` | {{registering-a-push-token}} |
| The WebSocket join by reference, `/ref/<ref>/ws` | {{connecting}} |
| `POST /transcribe` and `GET /transcripts` with `ref` | {{transcripts}} |
{: title="Signed requests"}

## Unknown and Removed Keys

After the signature and clock checks pass, the service answers by the key's
state, before it checks the nonce. This applies to every signed request except
`POST /radio/pair`, which registers an unknown key instead, and
`POST /radio/sign-in`, which answers by the key's state itself ({{signing-in}}):

| Key | Status | Reason | What the Radio does |
|---|---|---|---|
| Unknown: never registered, or a waiting key forgotten | 403 | `Not paired` | Shows its pairing screen and registers ({{pairing}}) |
| Waiting: registered, not yet added | 403 | `Not paired` | The same |
| Paired | As the request | | |
| Removed | 410 | `Removed` | Forgets its key, makes a new one, and registers that |
{: title="Answers by the key's state"}

Every error body in this document is in sentence case, the same on every
endpoint: `Not paired`, `Removed`, `Bad signature`, `No such Channel`. On the
endpoints under `/radio/` and on `/transcribe` and `/transcripts`, an error
answer is JSON, as in `{"error":"Not paired"}`. On the WebSocket join it is a
plain-text line. Each is how that endpoint's other refusals already are.

**A closed Account comes after the key.** For a paired key whose Account is
closed, the service answers **423** `Account closed` with `Retry-After`
({{closed-accounts}}), after the checks above and before it looks at the
Channel or anything else the request asks for. A removed key still gets 410,
and an unknown one 403.

When an Admin removes a Radio, the service marks its key removed and keeps that
mark for good. It SHOULD close the Radio's open connections. A Radio that signs
out ({{signing-out}}), and every Radio of a Person removed from the Account
({{following-a-person}}), is removed the same way.

## Pairing

A Radio that is not paired, or is paired with no Channels, shows its pairing
screen. To fill it, it sends a signed request:

~~~
POST /radio/pair?key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
Content-Type: application/json

{"alg":"Ed25519","model":"R1"}
~~~

It carries no token.

| Field | Type | Meaning |
|---|---|---|
| `alg` | string | `Ed25519`. Anything else gets **400** |
| `model` | string, optional | What kind of Radio this is, 1 to 32 characters, such as `R1` or `puck`, shown to the Admin. Not trusted for anything |
{: title="/radio/pair request"}

The service registers a key it has not seen, and answers by the key's state.
While the key waits for an Admin, because it has not been added or is paired with
no Channels:

~~~ json
{"state":"waiting","code":"K7P2XM","expires":1764792600000,
 "qr":"https://popsradio.chrisbarlow.nz/portal/add?code=K7P2XM"}
~~~

Once it is paired with at least one Channel, or is signed in ({{signing-in}})
with or without Channels:

~~~ json
{"state":"paired","name":"Kitchen R1"}
~~~

| Field | Type | Meaning |
|---|---|---|
| `state` | string | `waiting` or `paired` |
| `code` | string | The Pairing code |
| `expires` | integer | When the code stops working, in milliseconds since 1970-01-01T00:00:00Z |
| `qr` | string | What the Radio's QR code carries. The Radio encodes it as given |
| `name` | string | The Radio's name, as the Admin chose it |
{: title="/radio/pair answer"}

| Status | Meaning |
|---|---|
| 200 | One of the answers above |
| 400 | Bad body, or a signature parameter missing or malformed |
| 401 | `Bad signature`, `Clock` or `Replayed` ({{signing-a-request}}) |
| 410 | `Removed`: this key was removed. Make a new one and register that |
| 429 | `Too many` (below). Carries `Retry-After` in seconds |
{: title="/radio/pair answers"}

`/radio/pair` answers the same while a key's Account is closed
({{closed-accounts}}): a paired key is still paired, and its Radio then gets
423 from its Channel list.

**The Pairing code** is six characters drawn uniformly at random from this
alphabet of 30:

~~~
2 3 4 5 6 7 8 9 A B C D E F G H J K M N P Q R S T V W X Y Z
~~~

~~~ abnf
pairing-code = 6code-char
code-char    = %x32-39 / %x41-48 / %x4A-4B / %x4D-4E
             / %x50-54 / %x56-5A
               ; 2-9, A-H, J, K, M, N, P-T, V-Z
~~~

No two live codes are the same. A Radio SHOULD show it as two groups of three,
`K7P 2XM`, and as a QR code carrying `qr`.

**One code at a time.** A code lasts 10 minutes. While a key's code is live,
asking again gives the same code and `expires`. Once it has expired, the next
request gives a new code. A code is used once: an Admin adding the Radio ends
it. A waiting key is forgotten an hour after its last code expired; a Radio that
comes back after that is registered again.

**Limits.** The service allows:

- at most 10 new keys an hour from one IP address;
- at most one `/radio/pair` every 2 seconds per key;
- at most 100 waiting keys at once. When they are full, a new key still
  registers, and the service forgets the waiting key registered longest ago.

Over the limit on new keys or on requests per key, the service answers **429**
with `Retry-After`.

**Adding the Radio.** An Admin enters the code in the Portal, or scans the QR
code, chooses the Radio's name (1 to 32 characters of plain text, as a Member name ({{connecting}})) and
its Channels in order. The service binds the key to the Admin's Account with that
name and those Channels. For a paired Radio with no Channels it updates that
Radio. How the Portal does this is not part of this protocol.

**Learning it was added.** While its pairing screen is up, a Radio sends
`POST /radio/pair` every **5 seconds**, signed afresh each time. When the answer
is `paired`, it fetches its Channel list ({{the-channel-list}}) and joins the
first Channel. A Radio SHOULD stop polling when the person leaves the pairing
screen and while its screen is off, and poll once as it comes back.

## Signing In

A Radio that a Person can sign in on, such as a web page or a phone app, has a
second way in beside the Pairing code. It sends one signed request, carrying
proof that the Person signed in, and the service binds the Radio's key to that
Person in one of their Accounts, with no Pairing code and no Admin. From then on
it is a paired Radio, and its Channels are the Person's ({{following-a-person}}).
A Radio with no way for a person to sign in, such as one with no keyboard or
browser, pairs by code only.

**The sign-in URL.** `POST /radio/sign-in` is sent to the sign-in URL, which a
Radio is configured with beside the service host, and which a sign-in provider
stands in front of. It may be on another host, routed to the same service: the
signed text covers the path and not the host ({{signing-a-request}}), so the
same rules apply. On the reference deployment it is on the host that serves the
web Radio, so that a browser Radio calls it from the same origin:

~~~
https://popsradio.chrisbarlow.nz/radio/sign-in
~~~

Every other request, `/radio/sign-out` included, stays on the service host.

**The sign-in proof.** The service learns the Person only from a signed token
issued by a sign-in provider it trusts, for the sign-in audience, naming the
Person by email. A token for any other audience, such as an Admin's sign-in to
the Portal, is refused. How a Radio gets the token is the provider's business,
not this protocol's. A Radio that holds the token itself, such as a phone app
after an OAuth 2.0 sign-in in the system's browser sheet, sends it as
`Authorization: Bearer <token>`. A browser Radio may instead carry the
provider's cookie, which a provider in front of the sign-in URL turns into the
token on the way to the service, so that the page's script never sees either.
A request that reaches the service with no token, such as one sent to the
service host directly, around the provider, is refused 401 `Not signed in`: the
service trusts only the token, never the path or the host.

~~~
POST /radio/sign-in?key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
Host: popsradio.chrisbarlow.nz
Origin: https://popsradio.chrisbarlow.nz
Content-Type: application/json

{"alg":"Ed25519","model":"browser","name":"Pat's laptop"}
~~~

The request is signed ({{signing-a-request}}) and carries no shared test token.
From a phone app, `Authorization: Bearer <token>` takes the place of `Origin`
and the cookie.

| Field | Type | Meaning |
|---|---|---|
| `alg` | string | `Ed25519`. Anything else gets **400** |
| `model` | string, optional | What kind of Radio this is, 1 to 32 characters, such as `browser`, `iPhone` or `Android`, shown to the Person and their Admins. Not trusted for anything |
| `name` | string, optional | The name the Radio asks for, which Members will see and hear: 1 to 32 characters of plain text, as a Member name ({{connecting}}). Absent, the service chooses one (below) |
| `account` | string, optional | The Account to sign in to, as a `choose` answer gave it. Absent, the service uses the Person's only Account, or answers `choose` |
{: title="/radio/sign-in request"}

**The key may be new.** Check 4 of {{signing-a-request}} does not apply: the
service accepts a key it has never seen, and a key waiting with a Pairing code,
whose code then ends. The nonce check covers the key from this request on. A key
that is already paired, or removed, is refused (below).

**Signed in.** The service binds the key to the Person in the Account, with its
name, and answers:

~~~ json
{"state":"signed-in","radio":"Pat's laptop",
 "person":"pat@example.com",
 "account":{"id":"a7c41f0e","name":"The Barlows"}}
~~~

Signing in again with the same key, for the same Person and Account, gives the
same answer and changes nothing, so a Radio that lost the answer asks again.

**Several Accounts.** If the Person is in more than one Account and `account` is
absent, the service binds nothing and answers:

~~~ json
{"state":"choose",
 "accounts":[{"id":"a7c41f0e","name":"The Barlows"},
             {"id":"5d02b9c3","name":"Harbour Running Club"}]}
~~~

The Radio shows the names and sends the request again, signed afresh, with the
chosen `id` in `account`. A Radio acts for exactly one Account. Moving a
signed-in Radio to another Account is signing out and signing in again.

| Field | Type | Meaning |
|---|---|---|
| `state` | string | `signed-in` or `choose` |
| `radio` | string | The Radio's name: the Member name it joins with, as `radio` in the Channel list ({{the-channel-list}}) |
| `person` | string | The Person the Radio now follows, by the email they signed in with, for the Radio to show |
| `account` | object | The Account the Radio is now in: its `id` and `name` |
| `accounts` | array of `{"id":string,"name":string}` | With `choose`: the Person's Accounts |
| `id` | string | An Account's id. Opaque: a Radio stores and sends it exactly as given |
{: title="/radio/sign-in answer"}

**Its name.** When the request carries `name`, the service uses it, or refuses it
if another Radio in the Account already has it. Without `name`, the service
chooses a free one from the Person's name in the Account and the `model`, such
as `Pat's iPhone`, adding ` 2`, ` 3` until it is free. It MUST NOT make a name
from the Person's email, since every Member on a Channel sees and hears it.

**Then** the Radio fetches its Channel list from the service host
({{the-channel-list}}) and joins the first Channel by reference.

| Status | Body | When | What the Radio does |
|---|---|---|---|
| 200 | `signed-in` or `choose` | Above | Above |
| 400 | | A bad body or `alg`, or a signature parameter missing or malformed | Its own fault: logs it |
| 400 | `Bad name` | `name` is empty, too long or not plain text | Asks the person for another name |
| 401 | `Bad signature`, `Clock`, `Replayed` | As in {{signing-a-request}} | As there |
| 401 | `Not signed in` | No token, or one that fails: wrong issuer or audience, expired, not yet valid, a bad signature, or issued more than 10 minutes ago | Starts the provider's sign-in again |
| 403 | `Not in an Account` | A good token, but the Person is in no Account | Asks the person to get an Admin to add them |
| 403 | `Bad origin` | An `Origin` header that is not the web Radio's own origin | Nothing: a Radio on that origin never gets it |
| 404 | `No such Account` | `account` names an Account the Person is not in, whether or not it exists | Signs in again without `account` |
| 409 | `Already paired` | The key is already in an Account: paired by code, signed in for another Person, or in another Account | Asks the person to get an Admin to link it to them |
| 409 | `Name taken` | `name` is another Radio's in the Account | Asks the person for another name |
| 410 | `Removed` | The key was removed, or signed out | Makes a new key and signs in with that, once |
| 415 | | `Content-Type` is not `application/json` | Its own fault: logs it |
| 423 | `Account closed` | `account` names a closed Account, or it is absent and the Person's only Account is closed ({{closed-accounts}}). Carries `Retry-After` in seconds | Shows that the Account is closed |
| 429 | `Too many` | Over the limits below. Carries `Retry-After` in seconds | Waits |
{: title="/radio/sign-in answers"}

Every answer is JSON, with a `Date` header, as on the other endpoints under
`/radio/` ({{unknown-and-removed-keys}}). A refusal binds nothing.

**A closed Account is refused.** A Person cannot sign a Radio in to an Account
while it is closed ({{closed-accounts}}): the service answers 423 and binds
nothing. A `choose` answer still lists a closed Account, since the Person knows
their Accounts anyway, and choosing it gets the 423.

**A key paired by code is refused.** A Radio already paired with a Pairing code
gets 409 `Already paired`, and is not linked to the Person by signing in. An
Admin links it to the Person instead, as they add a Radio, outside this
protocol. Signing in would change its Channels to the Person's without an Admin
confirming it.

**Not signed in at the provider.** With a provider in front of the sign-in URL,
a request with no sign-in may never reach the service: the provider answers it,
typically with a redirect to its sign-in page, or a 401. A Radio MUST treat any
answer from the sign-in URL that is not JSON from the table above as "not signed
in at the provider", and start the provider's sign-in. A browser Radio makes
the request without following redirects, so that it sees one.

**Limits.** `/radio/sign-in` counts with `/radio/pair` towards the limit of 10 new
keys an hour from one IP address ({{pairing}}), and a key may send it at most
once every 2 seconds. Over either, the service answers **429** with
`Retry-After`.

**Cross-origin requests.** The service MUST refuse with 403 `Bad origin` a
request whose `Origin` header is present and is not the web Radio's own origin,
and accepts one with no `Origin`, as a phone app sends. It MUST NOT send any
`Access-Control-Allow-*` header on `/radio/sign-in`, and answers its `OPTIONS`
with **405**. A browser Radio calls it from the same origin, so it needs none,
and a page on any other origin cannot then send a JSON body to it at all.

**The Radio never keeps the token.** A Radio holds the provider's token only for
the one `/radio/sign-in`, and MUST NOT store it or ask for a refresh token. A
browser Radio SHOULD end its session with the provider once it has signed in,
so that the next person on a shared browser does not sign in as the last one.
Once signed in, a Radio proves itself with its own key alone.

## Signing Out

A signed-in Radio signs out with a signed request to the service host, with an
empty JSON body. It carries no sign-in token and no shared test token: holding
the key is enough to give up the key.

~~~
POST /radio/sign-out?key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
Content-Type: application/json

{}
~~~

The service removes the Radio, as an Admin removing it does: it marks the key
removed for good and closes its open connections with status code 1000 and the
reason `removed`. It answers:

~~~ json
{"state":"signed-out"}
~~~

The Radio then forgets its key, makes a new one ({{the-key-pair}}), and shows
its pairing screen, as after a 410. A Radio may sign out while its Account is
closed ({{closed-accounts}}): giving up a key is always allowed.

| Status | Body | When |
|---|---|---|
| 200 | `signed-out` | Above |
| 400, 401 | | A signature problem ({{signing-a-request}}) |
| 403 | `Not paired` | The key is in no Account ({{unknown-and-removed-keys}}) |
| 409 | `Not signed in` | The Radio follows no Person: it was paired by code and not linked to one. Only an Admin removes it |
| 410 | `Removed` | Already removed or signed out. The Radio makes a new key ({{unknown-and-removed-keys}}) |
{: title="/radio/sign-out answers"}

A Radio that an Admin linked to a Person follows that Person too, and signs out
the same way. `/radio/sign-out` allows the same cross-origin requests as
`/radio/pair`, since a browser Radio calls the service host from another
origin. That is safe: no other page holds the Radio's private key, so no other
page can sign the request.

## Following a Person

A signed-in Radio is a paired Radio to every other part of this protocol. On a
Channel, nothing says how a Member came to be one.

- **Its Channel list** ({{the-channel-list}}) is the Person's Channels in the
  Account, in the Account's order, archived ones left out. `radio` is the
  Radio's own name. The `ETag` changes whenever the Person's Channels do.
- **`channels`** ({{channels}}) is sent on every connection the Person's Radios
  have open by reference whenever their list changes, which includes an Admin
  giving the Person a Channel or taking one away. Each of the Person's Radios
  then fetches its list again.
- **An empty list.** A signed-in Radio whose Person has no Channels yet gets an
  empty `list`. Unlike a Radio paired by code, it MUST NOT show a Pairing code
  or poll `/radio/pair`: a Pairing code would give this one Radio Channels of
  its own, which is not following the Person. It fetches its Channel list every
  15 seconds while that screen is up and the Radio is in use, and once when it
  comes back to it.
- **Removing the Person** from the Account removes all their Radios in that
  Account, as signing out does ({{signing-out}}): each key is marked removed,
  its connections are closed with status code 1000 and the reason `removed`,
  and its next signed request gets **410** `Removed`. Their Radios in other
  Accounts carry on.
- **After a 410, a Radio MUST NOT sign in again by itself,** even if it still
  could. A person has to choose to sign in again. Otherwise a Radio an Admin
  removed, such as a lost phone, would come straight back.

# The Channel List

A paired Radio fetches its Channels from the service. The reasons for the choices
below are in {{OVERLINE-RFC0004}}.

~~~
GET /radio/channels?key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
If-None-Match: "7"
~~~

The request is signed ({{signing-a-request}}) and carries no token: the signature
is enough. The service answers with the Radio's Channels and an `ETag`:

~~~ json
{"radio":"Kitchen R1",
 "list":[{"ref":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21","name":"kitchen"},
         {"ref":"a01b6c2d8e9f40718293a4b5c6d7e8f9","name":"family"}]}
~~~

| Field | Type | Meaning |
|---|---|---|
| `radio` | string | The Radio's name, as the Admin chose it. It is the Member name the Radio joins with |
| `list` | array of `{"ref":string,"name":string}` | The Radio's Channels, in the order the Radio uses them. The first is where it starts. Archived Channels are left out. Empty if it has none |
| `ref` | string | The Channel's reference ({{connecting}}) |
| `name` | string | The Channel name: a label to show, which an Admin may change |
{: title="/radio/channels answer"}

| Status | Meaning |
|---|---|
| 200 | The list, with an `ETag` |
| 304 | Unchanged since the `ETag` in `If-None-Match`; no body |
| 400, 401 | A signature problem ({{signing-a-request}}) |
| 403 | `Not paired`: show the pairing screen ({{unknown-and-removed-keys}}) |
| 410 | `Removed`: make a new key and show the pairing screen ({{unknown-and-removed-keys}}) |
| 423 | `Account closed`: the Radio's Account is closed ({{closed-accounts}}), in place of the list. Carries `Retry-After` in seconds |
| 429 | `Too many`: at most one a second per key. Carries `Retry-After` in seconds |
{: title="/radio/channels answers"}

**The `ETag`** is opaque and strong (Section 8.8.3 of {{RFC9110}}). It changes
whenever anything in the answer changes: a Channel added, removed, renamed,
archived or brought back, the order, or the Radio's name. A Radio SHOULD send the
last one it saw in `If-None-Match`; one that cannot send headers fetches the
whole list.

**An empty list** means the Radio is paired with no Channels. A Radio paired by
code shows its pairing screen ({{pairing}}), and the code it gets, once an Admin
uses it, updates this Radio. A signed-in Radio does not: it waits for its
Person's Channels ({{following-a-person}}).

**A Radio fetches its list:**

- when it starts, and when it comes back from its pairing screen;
- when it has signed in ({{signing-in}}), and every 15 seconds while a
  signed-in Radio's list is empty and that screen is up
  ({{following-a-person}});
- after a `channels` message ({{channels}});
- after a join by reference is refused with 404 ({{connecting}}), or a
  `/transcribe` or `/transcripts` by reference is ({{transcripts}}), or a
  `/radio/push` is ({{registering-a-push-token}});
- after the service closes its connection with the reason `archived` or
  `deleted` ({{connecting}});
- while its Account is closed, every `Retry-After`, as {{closed-accounts}}
  says;
- at least once an hour while it is running, with `If-None-Match`.

What a Radio does with a new list, such as staying on a renamed Channel, is
client behaviour and not part of this specification. It is in {{CLIENT-BEHAVIOUR}}.

# Waking and Notifying a Radio

A Radio that is not in use may hold no connection: a phone suspends an app soon
after it leaves the screen, and its WebSocket goes with it. Such a Radio hears
nothing. This section lets the service wake it when a Turn starts, lets it hear
that Turn from its first word once it is on the Channel, and lets it know about
Turns on the Channels it is not on. It has four parts: a paired Radio registers
a push token ({{registering-a-push-token}}); the service pushes to it when a Turn
starts, or when a Turn's Transcript is ready ({{when-the-service-pushes}}); the
woken Radio joins asking for the Turn from its start
({{hearing-a-turn-from-its-start}}); and a Radio that keeps a connection open is
told about its other Channels over that connection, with `elsewhere`
({{elsewhere}}). The reasons for the choices below are in {{OVERLINE-RFC0005}}
and {{OVERLINE-RFC0009}}.

A Radio that does none of this, such as one that stays on the Channel while in
use, never registers and never asks, and sees no change.

## Registering a Push Token

A paired Radio registers a token with a signed request ({{signing-a-request}})
to the service host. It carries no shared test token: the signature is enough,
as for `/radio/channels`.

~~~
POST /radio/push?key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
Content-Type: application/json

{"kind":"fcm","token":"dQw4w9WgXcQ:APA91bH...x7",
 "refs":["3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21",
         "a01b6c2d8e9f40718293a4b5c6d7e8f9"],
 "notify":"turns"}
~~~

| Kind | Family | What it is |
|---|---|---|
| `apns-ptt` | wake | An APNs token from Apple's Push to Talk framework {{APPLE-PTT}} |
| `apns-alert` | notify | An APNs device token for ordinary notifications {{USERSNOTIFICATIONS}} |
| `fcm` | notify | A Firebase Cloud Messaging registration token {{FCM-HTTP-V1}} |
| `webpush` | notify | A Web Push subscription {{RFC8030}} |
{: title="Push kinds"}

| Field | Type | Meaning |
|---|---|---|
| `kind` | string | One of the kinds above. A kind the service does not take is 400 `Bad push` |
| `token` | string, object or `null` | The token, as the platform gave it, in the shape below. `null` clears the Radio's token of `kind`'s family |
| `env` | string | `apns-ptt` and `apns-alert` only: `production` or `sandbox`, the APNs environment the app was signed for. A TestFlight or App Store build is `production`; a development build is `sandbox` |
| `ref` | string | `apns-ptt` only: the one Channel to be woken for, exactly as the Radio's Channel list gave it ({{the-channel-list}}). Absent when `token` is `null` |
| `refs` | array of strings | Notify kinds only: the Channels to be notified of, each exactly as the Radio's Channel list gave it. 1 to 100 entries, no repeats. A Radio sends its whole list unless its person has chosen otherwise |
| `notify` | string | Notify kinds only: `turns`, `words` or `off`, below. Absent means `turns` |
{: title="/radio/push request"}

A field that belongs to another kind, such as `ref` with `fcm` or `refs` with
`apns-ptt`, is 400 `Bad push`. With `"token":null` only `kind` is needed, and
any other field is ignored.

| Kind | Token |
|---|---|
| `apns-ptt`, `apns-alert` | The device token's bytes in lowercase hex, 2 to 400 characters |
| `fcm` | The registration token as the Firebase SDK gave it: 1 to 4,096 characters, none of them whitespace or control characters |
| `webpush` | An object, the subscription as `PushSubscription.toJSON()` gives it {{PUSH-API}}: `endpoint`, an `https:` URL of at most 2,048 characters whose host is one the service sends to (below); `keys.p256dh`, base64url of the browser's 65-octet uncompressed P-256 public key; and `keys.auth`, base64url of its 16-octet authentication secret ({{RFC8291}}, section 3). `expirationTime` and any other member are ignored |
{: title="Push tokens"}

~~~ json
{"kind":"webpush",
 "token":{"endpoint":"https://fcm.googleapis.com/fcm/send/eW1...Q",
          "keys":{"p256dh":"BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
                  "auth":"tBHItJI5svbpez7KI4CCXg"}},
 "refs":["3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21"],
 "notify":"words"}
~~~

~~~ json
{"kind":"apns-alert","token":"8a2e...41","env":"production",
 "refs":["3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21",
         "a01b6c2d8e9f40718293a4b5c6d7e8f9"]}
~~~

~~~ json
{"kind":"fcm","token":null}
~~~

**One token per family.** A Radio holds at most one `wake` token and at most one
`notify` token. A new registration replaces the Radio's token of the same
family, whatever its `kind`, `env`, `ref`, `refs` or `notify`. It leaves the
other family's token alone. So an iPhone may hold an `apns-ptt` token for the
Channel it is woken for and an `apns-alert` token for all of its Channels, and a
Radio that is woken for one Channel and notified of the rest keeps both.

**The `notify` setting.** Each notify token carries one:

| Setting | What the Radio gets |
|---|---|
| `turns` | The default. A `turn` push when a Turn starts on one of its `refs` |
| `words` | A `transcript` push when the Turn's words are ready, or it is clear there will be none ({{when-the-service-pushes}}). No `turn` push |
| `off` | Nothing. The token is kept, so the person can turn notifications back on without the platform's permission prompt again |
{: title="notify"}

The service keeps it with the token. A Radio changes it by registering again
with the same token. It has no effect on a `wake` token.

The service answers:

~~~ json
{"state":"registered"}
~~~

or, for `"token":null`, `{"state":"cleared"}`. Clearing a Radio that has no
token of that family is not an error.

| Status | Body | When |
|---|---|---|
| 200 | `registered` or `cleared` | Above |
| 400 | `Bad push` | The body is not JSON, a field is missing or breaks its rule, a field belongs to another kind, or `kind` is one the service does not know |
| 400, 401 | | A signature problem ({{signing-a-request}}) |
| 403 | `Not paired` | ({{unknown-and-removed-keys}}) |
| 404 | `No such Channel` | `ref`, or any entry of `refs`, is not on the Radio's Channel list. Nothing is registered. The Radio fetches its list again ({{the-channel-list}}) |
| 410 | `Removed` | ({{unknown-and-removed-keys}}) |
| 423 | `Account closed` | The Radio's Account is closed ({{closed-accounts}}). Carries `Retry-After` in seconds |
| 429 | `Too many` | More than 10 a minute from this key, across both families. Carries `Retry-After` in seconds |
{: title="/radio/push answers"}

**Which kinds the service takes.** A Radio asks with a signed `GET` to the same
path, with no body:

~~~
GET /radio/push?key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
~~~

~~~ json
{"kinds":["apns-ptt","apns-alert","fcm","webpush"],
 "vapid":"BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U"}
~~~

| Field | Type | Meaning |
|---|---|---|
| `kinds` | array of strings | The kinds this service sends to. A deployment without FCM credentials, say, leaves `fcm` out |
| `vapid` | string | Only when `kinds` has `webpush`: the service's VAPID public key, base64url of the uncompressed P-256 point ({{RFC8292}}, section 3.2). The browser subscribes with it as `applicationServerKey` |
{: title="GET /radio/push answer"}

It answers 200, or the signature, key and 423 answers of `POST`. A service that
predates this section answers 404 or 405, and the Radio takes that to mean
`apns-ptt` only. Were it to register anyway, the service answers 400 `Bad push`
for the unknown `kind`.

**When a Radio registers.** A Radio SHOULD register each time the platform
gives it a new token, each time it comes to the foreground with a token, each
time its Channel list changes, with its new `refs`, and each time its person
changes `notify`. A `webpush` Radio also registers on the service worker's
`pushsubscriptionchange` event. It clears its token when its person turns
notifications off at the platform, or signs out, and a push-to-talk Radio clears
its `apns-ptt` token when it stops being woken, such as on leaving the Push to
Talk channel. On a **410** it makes a new key, as always ({{the-key-pair}}), and
needs to clear nothing: the service has already forgotten the token.

**When the service forgets a token,** without being asked:

- the Radio is removed, signs out, or is removed with its Person
  ({{unknown-and-removed-keys}});
- the Account is erased;
- for `apns-ptt`, `ref` leaves the Radio's Channel list: unlinked, archived or
  deleted;
- for a notify kind, a Channel leaves the Radio's list: it leaves `refs`, and a
  token whose `refs` are then empty is forgotten;
- for `apns-ptt` and `apns-alert`, APNs answers `410`, or `400` with
  `BadDeviceToken` or `DeviceTokenNotForTopic` {{APNS-RESPONSES}};
- for `fcm`, FCM answers `404` `UNREGISTERED` or `403` `SENDER_ID_MISMATCH`
  {{FCM-ERRORS}}. Not `400` `INVALID_ARGUMENT`, which more often means the
  service's own message is wrong; that is logged;
- for `webpush`, the push service answers `404`, which {{RFC8030}} uses for an
  expired subscription (section 7.3), or `410`, which push services also send for
  one the browser has dropped.

Any other failure is logged, and the push is lost.

Only paired Radios register. A Radio that joins by name has no key and no
Channel list, and cannot be woken or notified.

## When the Service Pushes

The service pushes a `turn` or a `transcript` to the tokens the rules below
name. These rules stand for every push, of either family. The service never
pushes:

- to the Talker's Radio;
- to a Radio on the Channel now, joined by reference;
- more than 20 times to one Radio in any minute, across both families and
  counted with `elsewhere` messages ({{elsewhere}}). Anything past that is
  dropped, not queued;
- while the Account is closed ({{closed-accounts}}).

A push MUST NOT delay `granted`, `talking` or `transcript`. It is sent once: the
service does not retry a failed push.

**A `turn` push** goes when the service sends `granted`, or, for a Turn from
the Line ({{the-line}}), when it gets that Turn's first Frame, to:

- every `wake` token registered for the Channel, as before; and
- every notify token whose `refs` hold the Channel and whose `notify` is
  `turns`, except a Radio that has a `wake` token for this same Channel. That
  Radio is being woken, and a banner as well would be twice.

A Turn from the Line that is missed, ending with no Frame, pushes nothing.

**A `transcript` push** goes to every notify token whose `refs` hold the Channel
and whose `notify` is `words`, once per Turn, at the first of:

- the Turn's Transcript is sent to the Channel ({{transcript}});
- the Turn's `end`, when the Channel is Private ({{private}}) or the Account's
  Transcripts are paused ({{transcripts-paused}}), since no Transcript will come;
- 30 seconds after `end` with no Transcript by then: the Talker's Radio did not
  send it, or transcription failed ({{sending-a-turn-for-transcription}}). A
  Transcript that arrives later sends nothing more.

**A Note** ({{notes}}) sends a `transcript` push at once, carrying the Note's id
as `turn` and `"note":true`, to every notify token whose `refs` hold the Channel
and whose `notify` is `turns` or `words`. It never goes to a `wake` token: there
is nothing to hear. There is no `turn` push for a Note. Every other rule
applies: never to the sender's Radio, nor a Radio on the Channel now, at most 20
a minute to one Radio, never while the Account is closed, and quiet within 60
seconds of the last alerting push or `elsewhere` for the same Radio and Channel.

"On the Channel now" is judged when the push goes: a Radio that was on the
Channel for the Turn but has since left is pushed to.

So one Radio may get two pushes for a Turn: a Radio woken for the Channel gets
the `wake` token's `turn` push, and still gets the `transcript` push if its
notify token's `notify` is `words`.

**Quiet by default.** For each Radio and Channel, the service remembers when it
last sent an alerting push. A push for the same Radio and Channel within **60
seconds** of that is a **quiet update**: it carries `"quiet":true`, and each
kind's request below makes it replace the Channel's notification without a
sound, vibration or lit screen. So a busy Channel alerts a person at most once a
minute, and the one notification on their screen still shows the latest Turn. A
`wake` push is never quiet.

### The Push Payload

The payload is the same for every kind:

~~~ json
{"ref":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21","event":"turn",
 "turn":"9b2e4c1d7a3f5e60"}
~~~

~~~ json
{"ref":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21","event":"transcript",
 "turn":"9b2e4c1d7a3f5e60","quiet":true}
~~~

| Field | Type | Meaning |
|---|---|---|
| `ref` | string | The Channel a Turn has started on, or whose Turn's words are ready |
| `event` | string | `turn`: a Turn has started. `transcript`: the Turn's words are ready, or there will be none |
| `turn` | string | The Turn's id: 16 lowercase hex characters the service makes at random at `granted`, or a Note's id ({{notes}}). It means nothing outside this Channel and is never reused |
| `quiet` | boolean | Present, and `true`, only on a quiet update |
| `note` | boolean | Present, and `true`, only when `turn` is a Note's id ({{notes}}) |
{: title="Push payload"}

That is all it carries: no Talker's name, no sender id, no `spurt`, no Channel
name, no words, and never audio. `note` tells a Radio whose lookup fails to say
that someone wrote rather than spoke; it is the one thing a push service learns
of a Note. A Radio MUST ignore payload fields it does not
know, so that later RFCs can add to them. A `wake` push carries `event` `turn`
and the `turn` id too; a Radio that predates them ignores them.

### Each Kind's Request

**For `apns-ptt`,** the push is an APNs request {{APNS}} to
`api.push.apple.com`, or `api.sandbox.push.apple.com` for `env` `sandbox`, with
token-based authentication:

| Header | Value |
|---|---|
| `apns-push-type` | `pushtotalk` |
| `apns-topic` | The app's bundle id with `.voip-ptt` added, such as `nz.chrisbarlow.popsradio.voip-ptt`. The service's setting, not the Radio's |
| `apns-priority` | `10` |
| `apns-expiration` | `0` |
{: title="APNs headers for a Push to Talk push"}

**For `fcm`,** an FCM HTTP v1 send {{FCM-HTTP-V1}}, authorised with an OAuth 2.0
access token for the scope `https://www.googleapis.com/auth/firebase.messaging`,
made from the service account, and reused until it expires:

~~~
POST https://fcm.googleapis.com/v1/projects/<project>/messages:send
Authorization: Bearer <access token>
Content-Type: application/json

{"message":{
  "token":"dQw4w9WgXcQ:APA91bH...x7",
  "data":{"overline":"{\"ref\":\"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21\",\"event\":\"turn\",\"turn\":\"9b2e4c1d7a3f5e60\"}"},
  "android":{"priority":"HIGH","ttl":"3600s",
             "collapse_key":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21"}}}
~~~

- **Data-only:** no `notification` block, so the app's message service gets every
  push and builds the notification itself, after its lookup
  ({{looking-up-a-turn}}).
- **`data` holds one key, `overline`,** whose value is the payload as a JSON
  string, since FCM's `data` values must be strings {{FCM-MESSAGE}}.
- **`priority`** is `HIGH`, so a dozing phone gets it at once, and `NORMAL` for a
  quiet update. A high-priority message must end in a notification the person can
  see, or FCM deprioritises the app {{FCM-PRIORITY}}; every one of these does.
- **`collapse_key`** is the Channel's `ref`, so a phone that was offline gets the
  latest push for each Channel, not a backlog. FCM keeps at most 4 collapse keys
  per device at once {{FCM-MESSAGE}}; a Radio with more Channels may lose an
  update while offline, which only means its notification is a Turn behind.
- **`ttl`** is one hour.

**For `webpush`,** a push message to the subscription's `endpoint`
({{RFC8030}}, section 5), with VAPID ({{RFC8292}}) and the payload encrypted to
the subscription's keys ({{RFC8291}}):

~~~
POST <endpoint>
TTL: 3600
Urgency: high
Topic: 3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21
Content-Encoding: aes128gcm
Content-Type: application/octet-stream
Authorization: vapid t=<JWT>, k=<VAPID public key>

<the payload JSON, encrypted as one aes128gcm record>
~~~

| Header | Value |
|---|---|
| `TTL` | `3600`. {{RFC8030}} requires it |
| `Urgency` | `high`, or `normal` for a quiet update ({{RFC8030}}, section 5.3) |
| `Topic` | The Channel's `ref`. A push with the same `Topic` replaces one the push service is still holding ({{RFC8030}}, section 5.4). A `ref`, 32 hex characters, fits the 32-character limit and the base64url alphabet |
| `Content-Encoding` | `aes128gcm`, the only encoding {{RFC8291}} allows |
| `Authorization` | `vapid`, with `t` a JWT signed ES256 whose `aud` is the endpoint's origin, `exp` at most 24 hours ahead, and `sub` a `mailto:` or `https:` contact that is the service's setting; and `k` the VAPID public key ({{RFC8292}}, sections 2 and 3) |
{: title="Web Push headers"}

The payload is under 200 bytes, far inside the 3,993 octets {{RFC8291}} allows.
A push service answers 201 when it has taken the message.

**Push services the service sends to.** A Web Push endpoint is a URL the Radio
chose, so the service sends only to hosts on its own list, a setting that starts
with `fcm.googleapis.com` (Chrome), `updates.push.services.mozilla.com`
(Firefox), `web.push.apple.com` (Safari) and hosts ending `.notify.windows.com`
(Edge). A registration with any other host, an IP address, a port, or a scheme
other than `https` is 400 `Bad push`.

**For `apns-alert`,** an APNs request {{APNS}} to `api.push.apple.com`, or
`api.sandbox.push.apple.com` for `env` `sandbox`:

| Header | Value |
|---|---|
| `apns-push-type` | `alert` |
| `apns-topic` | The app's bundle id, such as `nz.chrisbarlow.popsradio`, with no suffix. The service's setting |
| `apns-priority` | `10`, or `5` for a quiet update |
| `apns-expiration` | One hour from now, in seconds since 1970 |
| `apns-collapse-id` | The Channel's `ref`: 32 bytes, inside APNs' 64 |
{: title="APNs headers for a notification"}

~~~ json
{"aps":{"alert":{"title":"Pop's Radio","body":"Someone is talking"},
        "mutable-content":1,
        "thread-id":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21",
        "sound":"default"},
 "ref":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21","event":"turn",
 "turn":"9b2e4c1d7a3f5e60"}
~~~

- **`mutable-content` 1** hands the push to the app's notification service
  extension before it is shown {{USERSNOTIFICATIONS}}. The extension does the
  lookup and replaces the title and body with the words
  {{CLIENT-BEHAVIOUR}} gives.
- **The `alert` is a fallback** that says nothing private: "Pop's Radio" and
  "Someone is talking", or "Someone spoke" for a `transcript` push. If the
  extension runs out of time, the system shows it as it is.
- **The payload's fields sit beside `aps`,** as Apple asks for custom keys, and as
  `apns-ptt`'s do.
- **`thread-id`** groups a Channel's notifications.
- **A quiet update** has no `sound`, and has `"interruption-level":"passive"` in
  `aps`, so it goes into the list without lighting the screen.

**The woken Radio.** Apple's framework requires the app to answer an
`apns-ptt` push at once, without the network, with the participant to show
{{APPLE-PTT}}. The Radio shows the Channel name from its own Channel list as the
participant. It then joins `ref` with `replay=1`
({{hearing-a-turn-from-its-start}}), and once `replay` names the Talker it shows
their name instead. A Radio answers a payload whose `ref` is not on its list, or
that it cannot read, by leaving the Push to Talk channel. What it shows is in
{{CLIENT-BEHAVIOUR}}.

## Hearing a Turn from Its Start

**The service keeps one Turn per Channel.** From `granted`, it keeps a copy of
each Frame it forwards for the Turn, in order, exactly as forwarded. It keeps
them while the Turn goes on and for **10 seconds after its `end`**, then drops
them. A new `granted` drops the last Turn's Frames at once, so it never holds
more than one Turn. It keeps at most **3,000 Frames** (60 seconds, the Turn
limit, {{turn-taking}}), and none past that. The copy is kept in memory only,
never written to storage, and a service restart loses it. This applies on a
Private Channel too ({{private}}).

**A Radio asks by joining with `replay=1`** ({{connecting}}):

~~~
wss://<service host>/ref/<ref>/ws?token=<token>&replay=1&key=<key>
                                 &ts=<ts>&nonce=<nonce>&sig=<sig>
~~~

**What the asking Radio gets.** Straight after `joined`, `transcripts` and,
while the Account's Transcripts are paused, `paused`, the service sends
`replay` ({{replay}}), then the kept Frames from `seq` 0, all at once, then
carries on as for any Member: the live Frames, `end`, and the rest. Nothing goes
between `joined` and the last kept Frame, so no Frame is doubled or skipped at
the join. With no Turn kept, `replay` says `frames: 0` and no kept Frame
follows. A Radio that does not ask gets no `replay` and no kept Frames.

**How the Radio plays it.** The Radio plays the kept Frames from `seq` 0 at
normal speed, starting as for any Turn ({{CLIENT-BEHAVIOUR}}), then the live
Frames straight after them. It hears the whole Turn, behind the other Members by
as long as it took to come on the Channel. Its playout MUST be able to hold
`frames` and every live Frame behind them, up to 3,000, and MUST NOT drop a kept
Frame as late. For a Turn in progress it has caught up when `end` comes and its
playout runs dry; for an ended Turn, after the last kept Frame.

**The Floor does not change.** The late Member is a listener. `joined`'s
`talking` names the Talker while the Turn goes on, and `floor` is answered as
for any Member ({{turn-taking}}). The Floor can be free while the Radio is still
playing what it was sent; what it does if its person presses then is in
{{CLIENT-BEHAVIOUR}}. The Turn's `transcript` comes to every Member on the
Channel, the late one included.

**An older service.** A service that does not know `replay=1` may accept the
join as a plain one ({{versioning}}). A Radio that asked treats a Frame, or any control message other
than `transcripts` and `paused`, arriving after `joined` with no `replay` before
it as "not replayed", and hears the live Frames only. A service that does not
know `/radio/push` answers it 404, and the Radio cannot be woken.

At most one Turn of at most 3,000 Frames is kept per Channel: about 200 KB at
codec 1, 1.9 MB at codec 0, and 4.5 MB in the worst case of 1,500-byte Frames.
The burst to the late Radio is the same size, once.

# Closed Accounts

An Account may be closed for a time, by those who run the service or by its own
Owners. It is opened again, or erased. Why it is closed is not part of this
protocol, and the wire has one word for it, `closed`, whatever the reason. The
reasons for the choices below are in {{OVERLINE-RFC0008}}.

**While it is closed,** the service closes every connection on its Channels with
1000 `closed` ({{connecting}}), and answers every request for it with **423**
`Account closed` (Section 11.3 of {{RFC4918}}) and `Retry-After`, as each
endpoint's answers table says: the Channel list, the joins by reference and by
name, `/transcribe` with or without a Channel, `/transcripts`, `/radio/push`
and `/radio/sign-in`. On the endpoints under `/radio/` and on `/transcribe` and
`/transcripts` the body is JSON. On the WebSocket join it is a plain-text line,
as every other refusal there is:

~~~
HTTP/1.1 423 Locked
Content-Type: application/json
Retry-After: 60

{"error":"Account closed"}
~~~
{: title="A signed request while the Account is closed"}

~~~
HTTP/1.1 423 Locked
Retry-After: 60

Account closed
~~~
{: title="A join while the Account is closed"}

`Retry-After` is in whole seconds (Section 10.2.3 of {{RFC9110}}). It is the
soonest the Radio should try again. The service sends 60 for now, and may send
more to slow Radios down. It is a pace, not a promise of when the Account
reopens. No answer says why the Account is closed, or when it might be erased.

`POST /radio/pair` ({{pairing}}) and `POST /radio/sign-out` ({{signing-out}})
answer as before. A signed request's signature, clock and key are checked first
({{unknown-and-removed-keys}}), so a removed key still gets 410 and an unknown
one 403. Nothing is sent to say the Account has opened again: it has no
connections to send on.

**A Radio that gets 423, or is closed with the reason `closed`:**

- keeps its key, its Channel list and the Channel it was on, and MUST NOT show
  its pairing screen or make a new key;
- MUST NOT try again sooner than `Retry-After`. After a close, which carries
  none, it waits 60 seconds;
- tries again with the request that answers first in its own flow: a paired
  Radio fetches its Channel list ({{the-channel-list}}), and a Radio joined by
  name joins;
- tries again every `Retry-After` while it is in use, and once when it comes
  back into use. It need not try while it sleeps;
- when an answer is not 423, carries on as that answer says. A 200 list takes
  it back to its Channel, and a 403 `Not paired` (the Account was erased and its
  keys with it) takes it to its pairing screen.

A Radio that cannot see a refusal's status, such as a browser on a WebSocket
join, learns that the Account is closed only from the `closed` reason. It
reconnects with its usual backoff ({{reconnecting}}).

**Once the Account is erased,** its Radio keys are gone, and every signed request
is answered as for an unknown key: **403** `Not paired`
({{unknown-and-removed-keys}}).

What a Radio shows while its Account is closed is in {{CLIENT-BEHAVIOUR}}.

# Control Messages

Every control message is a JSON {{RFC8259}} object in a WebSocket text message,
with its type in the field `t`. Radios and the service MUST ignore fields they
do not know, and MUST ignore messages with a `t` they do not know, so that later
versions can add to them.

A Radio MUST NOT send a text message over **4,096 bytes** (as UTF-8). The
service MUST close a connection that does, with status code 1009 (Message Too
Big, Section 7.4.1 of {{RFC6455}}) and the reason `too big`, without acting on
the message. If the Radio held the Floor, its Turn ends with reason `left`.
This applies only to messages from a Radio; the service's own messages, such as
`transcripts` and `elsewhere`, can be longer. A Radio that gets `too big` treats
it as a drop and reconnects, as for any close reason it does not know
({{connecting}}).

In the tables below, a "field" is a member of the JSON object, and "integer" is
a JSON number with no fraction. A sender id is the same number that appears in
the Frame's 2-byte `sender` field ({{audio-frames}}).

## From the Service

### joined

Sent to the new Radio straight after it connects.

~~~ json
{"t":"joined","v":1,"you":3,
 "members":[{"id":1,"name":"Alice"},{"id":3,"name":"Bob"}],
 "talking":null,"private":false,"turns":"break-in"}
~~~

On a Line up Channel, during Alice's Turn, with Cat waiting in the Line:

~~~ json
{"t":"joined","v":1,"you":3,
 "members":[{"id":1,"name":"Alice"},{"id":3,"name":"Bob"},
  {"id":5,"name":"Cat"}],
 "talking":1,"limit":21400,"private":false,
 "turns":"line-up","line":[5]}
~~~

| Field | Type | Meaning |
|---|---|---|
| `v` | integer | The connection's version N, which MUST equal the N of the selected subprotocol `overline.v<N>` ({{subprotocol}}): 1 for this document |
| `you` | integer | This Radio's sender id |
| `members` | array of `{"id":integer,"name":string,"open":boolean}` | The Members on the Channel now, this Radio included. `open` is present, and `true`, only for a Member that is open ({{open-mode}}) |
| `talking` | integer or `null` | The sender id of whoever holds the Floor, or `null` |
| `limit` | integer | Present only when `talking` is not `null`: milliseconds from now until that Turn ends at its limit ({{the-countdown}}) |
| `private` | boolean | The Channel's mode: `true` for Private, `false` for Transcribe ({{private}}) |
| `turns` | string | The Channel's Taking turns: `"break-in"` or `"line-up"` ({{taking-turns}}). A Radio treats any other value as `"break-in"` |
| `line` | array of integer | Present only on a Line up Channel: the sender ids in the Line, first first. Empty when no one waits ({{the-line}}) |
{: title="joined"}

### member

Sent to every other Member when a Member comes on the Channel or goes off it.

~~~ json
{"t":"member","id":3,"name":"Bob","present":true}
~~~

| Field | Type | Meaning |
|---|---|---|
| `id` | integer | The Member's sender id |
| `name` | string | The Member's name |
| `present` | boolean | `true` when it comes on the Channel, `false` when it goes off |
{: title="member"}

A Member that comes on the Channel is never open yet, and one that goes off
stops being open ({{open-mode}}).

### granted

Sent to the requester: the Floor is now theirs.

~~~ json
{"t":"granted","limit":60000}
~~~

A Turn from the Line ({{the-line}}):

~~~ json
{"t":"granted","limit":60000,"within":5000}
~~~

| Field | Type | Meaning |
|---|---|---|
| `limit` | integer | Milliseconds from now until this Turn ends at its limit (reason `limit`): 60000, or 30000 for an open Turn ({{the-countdown}}) |
| `within` | integer | Present only on a Turn from the Line ({{the-line}}): milliseconds from now in which the service must get this Turn's first Frame, or it ends with `silence`. 5000 |
{: title="granted"}

`talking` is the same for a Turn from the Line as for any Turn: the other
Members learn the Turn has started, and hear it from its first Frame.

### denied

Sent to the requester: someone else holds the Floor, and the requester is not
put in the Line ({{the-line}}).

~~~ json
{"t":"denied","who":1}
~~~

| Field | Type | Meaning |
|---|---|---|
| `who` | integer | The sender id of the Member holding the Floor |
{: title="denied"}

### talking

Sent to everyone except the Talker: a Turn has started.

~~~ json
{"t":"talking","who":1,"limit":30000}
~~~

| Field | Type | Meaning |
|---|---|---|
| `who` | integer | The Talker's sender id |
| `limit` | integer | Milliseconds from now until this Turn ends at its limit (reason `limit`): 60000, or 30000 for an open Turn ({{the-countdown}}) |
{: title="talking"}

### end (from the service)

Sent to everyone, the Talker included: a Turn has ended.

~~~ json
{"t":"end","who":1,"reason":"end"}
~~~

| Field | Type | Meaning |
|---|---|---|
| `who` | integer | The Talker's sender id |
| `reason` | string | One of `end`, `silence`, `limit`, `left`, `yield` ({{turn-taking}}, {{open-turns}}) |
{: title="end"}

### transcript

Sent to everyone, the Talker included, a few seconds after a Turn ended: the
words of `who`'s Turn `spurt`. See {{transcripts}}.

~~~ json
{"t":"transcript","who":1,"name":"Alice","spurt":12,
 "text":"Lunch is at noon","at":1764792000000}
~~~

| Field | Type | Meaning |
|---|---|---|
| `who` | integer | The Talker's sender id |
| `name` | string | The Talker's name at the time |
| `spurt` | integer | The Turn's `spurt` |
| `text` | string | The words |
| `at` | integer | When the Turn ended, in milliseconds since 1970-01-01T00:00:00Z. Unique within a Channel |
{: title="transcript"}

### transcripts (list)

Sent to the new Radio straight after `joined`: the Channel's last 20
Transcripts and Notes, oldest first. See {{transcripts}} and {{notes}}.

~~~ json
{"t":"transcripts","list":[
 {"who":1,"name":"Alice","spurt":12,
  "text":"Lunch is at noon","at":1764792000000}]}
~~~

| Field | Type | Meaning |
|---|---|---|
| `list` | array | Up to 20 Transcripts and Notes, oldest first, each a Transcript, shaped like a `transcript` message without its `t`, or a Note ({{notes}}). An empty array if there are none |
{: title="transcripts"}

### note

Sent to everyone on the Channel, the sender included, as soon as the service
has a Member's Note. See {{notes}}.

~~~ json
{"t":"note","who":3,"name":"Bob","text":"On my way",
 "at":1764792060000}
~~~

| Field | Type | Meaning |
|---|---|---|
| `who` | integer | The sender's sender id |
| `name` | string | The sender's name at the time |
| `text` | string | The words, as the service keeps them |
| `at` | integer | When the service got it, in milliseconds since 1970-01-01T00:00:00Z. Unique within a Channel, among Transcripts and Notes together |
{: title="note"}

It has the fields of `transcript` but `spurt`, so a Radio can show it with the
same code.

### private (from the service)

Sent to everyone, the Member who flipped it included: the Channel's mode changed.
See {{private}}.

~~~ json
{"t":"private","on":true,"who":3,"name":"Bob"}
~~~

| Field | Type | Meaning |
|---|---|---|
| `on` | boolean | `true` for Private, `false` for Transcribe |
| `who` | integer | The sender id of the Member who flipped it |
| `name` | string | That Member's name |
{: title="private (from the service)"}

### open

Sent to everyone on the Channel, the sender included, when a Member goes open
or stops being open. See {{open-mode}}.

~~~ json
{"t":"open","who":3,"on":true}
~~~

| Field | Type | Meaning |
|---|---|---|
| `who` | integer | The Member's sender id |
| `on` | boolean | `true` when it is open now, `false` when it is not |
{: title="open"}

### turns

Sent to everyone on the Channel when an Owner or Admin changes the Channel's
Taking turns. See {{taking-turns}}.

~~~ json
{"t":"turns","mode":"line-up"}
~~~

| Field | Type | Meaning |
|---|---|---|
| `mode` | string | `"break-in"` or `"line-up"`. A Radio treats any other value as `"break-in"` |
{: title="turns"}

### line

Sent to everyone on the Channel whenever the Line changes: a Member joins it,
leaves it, or is granted the Floor from it. See {{the-line}}.

~~~ json
{"t":"line","order":[5,2]}
~~~

| Field | Type | Meaning |
|---|---|---|
| `order` | array of integer | The sender ids in the Line now, first first. Empty when it has emptied |
{: title="line"}

### channels

Sent when anything in a paired Radio's Channel list changes, on every connection
that Radio has open by reference with its key, the Channel it was just removed
from included. It carries nothing more: the Radio fetches its list again
({{the-channel-list}}). A connection joined by name never gets it. On a Channel
the Radio was removed from, the service then closes the connection with status
code 1000 and the reason `deleted` ({{connecting}}).

~~~ json
{"t":"channels"}
~~~

### paused

Sent on every connection on every Channel of an Account, joined by reference or
by name: the Account's Transcripts are paused, or have resumed early. See
{{transcripts-paused}}.

~~~ json
{"t":"paused","on":true,"resumes":1796515200000}
~~~

~~~ json
{"t":"paused","on":false}
~~~

| Field | Type | Meaning |
|---|---|---|
| `on` | boolean | `true`: the Account's Transcripts are paused. `false`: they have resumed early |
| `resumes` | integer | With `on: true` only: when they resume, in milliseconds since 1970-01-01T00:00:00Z. Absent with `on: false` |
{: title="paused"}

### replay

Sent only to a Radio that joined with `replay=1`, after `joined`, `transcripts`
and any `paused`: how many kept Frames of the Channel's last Turn follow
straight after it. See {{hearing-a-turn-from-its-start}}.

~~~ json
{"t":"replay","who":1,"name":"Pop","spurt":7,"frames":96}
~~~

~~~ json
{"t":"replay","who":1,"name":"Pop","spurt":7,"frames":61,
 "ended":"end"}
~~~

~~~ json
{"t":"replay","frames":0}
~~~

| Field | Type | Meaning |
|---|---|---|
| `frames` | integer | How many kept Frames follow straight after this message. `0` when no Turn is kept, and then no other field is sent |
| `who` | integer | The Talker's sender id, as in the Frames' `sender` |
| `name` | string | The Talker's name. For an ended Turn the Talker may be off the Channel and their sender id given to someone else, so the Radio shows this name for this Turn |
| `spurt` | integer | The Turn's `spurt`, as in the Frames |
| `ended` | string | Only for a Turn that has already ended: its `end` reason ({{end-from-the-service}}). No `end` follows for it: the last kept Frame is the end of the Turn |
{: title="replay"}

### elsewhere

Tells a Radio that keeps a connection open, such as the R1 and the puck, about
a Turn on one of its other Channels, without a push. The notifier treats an open
connection as one more way to reach a Radio, beside the push kinds, with the
same rules ({{when-the-service-pushes}}). A Radio that does not know it ignores
it.

~~~ json
{"t":"elsewhere","ref":"a01b6c2d8e9f40718293a4b5c6d7e8f9","event":"turn",
 "turn":"9b2e4c1d7a3f5e60","name":"Pat"}
~~~

~~~ json
{"t":"elsewhere","ref":"a01b6c2d8e9f40718293a4b5c6d7e8f9",
 "event":"transcript","turn":"9b2e4c1d7a3f5e60","name":"Pat",
 "at":1764792000000,"text":"Dinner's ready","quiet":true}
~~~

| Field | Type | Meaning |
|---|---|---|
| `ref` | string | The other Channel, as the Radio's Channel list gave it. The Radio shows that list's name for it |
| `event` | string | `turn` or `transcript`, as in the push payload |
| `turn` | string | The Turn's id, as in the push payload |
| `name` | string | The Talker's name, as in `talking` |
| `at` | integer | `transcript` only: when the Turn ended, or the Transcript's own `at` when it has one |
| `text` | string | `transcript` only, and only when the Turn has a Transcript: its words. Never on a Private Channel |
| `quiet` | boolean | Present, and `true`, only on a quiet update |
| `note` | boolean | Present, and `true`, only for a Note ({{notes}}). Then `turn` is the Note's id, `name` its sender's and `at` its own |
{: title="elsewhere"}

**Which Radios.** The service sends `elsewhere` on each connection a Radio has
open **by reference with its key**, when that Radio:

- has **no** notify token, since a Radio with one is pushed to instead, so it
  is not told twice; and
- has the Turn's Channel on its Channel list, and is not on that Channel now.

A connection joined by name never gets it. Every rule of When the Service Pushes
applies as to a push: never to the Talker's Radio, at most 20 a minute to one
Radio (counted with its pushes), dropped not queued, and never delaying
`granted`, `talking` or `transcript` on the Channel the Turn is on.

**When.** Both events, for every Radio it goes to; there is no `notify` setting
for it:

- `turn` when the service sends `granted` on the other Channel;
- `transcript` at the first of the three moments a `transcript` push goes: the
  Transcript is sent; `end`, when the Channel is Private or the Account's
  Transcripts are paused; or 30 seconds after `end`
  ({{when-the-service-pushes}});
- `transcript`, with `note`, at once for a Note ({{notes}}), to every Radio it
  would go to for a Turn on that Channel. `text` is left out on a Private
  Channel, as for a Turn.

**Quiet** is the notifier's one rule, so `elsewhere` and the pushes share it: an
`elsewhere` within 60 seconds of the last alerting `elsewhere`, or alerting
push, to the same Radio for the same Channel carries `"quiet":true`.

What a Radio shows for it is {{CLIENT-BEHAVIOUR}}.

It carries `name`, and `text` where a push carries neither, because it goes only
on the Radio's own TLS connection to the service, as `talking` and `transcript`
do, and never through a push service. That gives a Radio only what it could get
by joining that Channel: the name `talking` gives, and the words
`/transcripts` gives ({{looking-up-a-turn}}).

### pong

Sent to the Radio that pinged, in reply to `ping`.

~~~ json
{"t":"pong"}
~~~

## From a Radio

| Message | When |
|---|---|
| `{"t":"floor"}` | The talk button went down, or an open Radio heard speech ({{open-mode}}) |
| `{"t":"floor","line":true}` | As `floor`, from a Radio that can wait in the Line: its person pressed or tapped the talk button, open or not, never its voice. It shows its place, and captures nothing while it waits ({{the-line}}). A Radio that does not send `line:true` is never put in the Line |
| `{"t":"end"}` | The talk button came up, or an open Radio stopped hearing speech, after the last audio Frame has been sent; or, from a Member in the Line, its person tapped to leave the Line |
| `{"t":"private","on":true}` | The Member flipped the Channel's Private control. `on` is a boolean: `true` for Private, `false` for Transcribe |
| `{"t":"ping"}` | Every 30 seconds ({{keeping-the-connection-alive}}) |
| `{"t":"note","text":"On my way"}` | The Member sent a Note ({{notes}}) |
| `{"t":"open","on":true}` | The Radio's person switched it to OPEN, or resumed it from a pause. `on` is a boolean: `false` when they switch back to PUSH, it pauses, or it can no longer hear ({{open-mode}}) |
{: title="Messages from a Radio"}

# Audio Frames

Each audio Frame is one binary WebSocket message: an 8-byte header, then the
audio. All header fields are unsigned integers in network byte order
(big-endian).

~~~
 0                   1                   2                   3
 0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0 1
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|    version    |     codec     |            sender             |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|             spurt             |              seq              |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                         audio (payload) ...
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
~~~
{: title="Audio Frame"}

| Offset | Size | Field | Meaning |
|---|---|---|---|
| 0 | 1 | `version` | The connection's version N ({{subprotocol}}): 1 for this document. Every Frame on a connection, in both directions, MUST carry it |
| 1 | 1 | `codec` | 0 = raw PCM ({{codec-0}}). 1 = Opus ({{codec-1}}) |
| 2 | 2 | `sender` | The sender's id from `joined` |
| 4 | 2 | `spurt` | The sender's Turn number. The Radio adds one each time it sends `floor`. Wraps from 65535 to 0 |
| 6 | 2 | `seq` | Frame number within the Turn, from 0, one per Frame |
{: title="Audio Frame header"}

A Frame MUST NOT be larger than 1,500 bytes.

## Codecs

Every Radio MUST decode codec 0 and codec 1, and SHOULD send codec 1. A Radio MAY
send codec 0. There is no codec negotiation on the wire: since every Radio decodes
both, a sender need not know what each Member decodes.

## Codec 0

Codec 0 is mono, 16,000 samples a second, signed 16-bit little-endian, 20 ms per
Frame. That is 320 samples, a 640-byte payload and a 648-byte message, 50 a
second: about 260 kbit/s each way while talking.

## Codec 1

A codec 1 Frame is the 8-byte header with `codec` = 1, then exactly one Opus
packet (Section 3 of {{RFC6716}}) holding 20 ms of audio. There is no Ogg or
other container and no length prefix: the WebSocket message length is the packet
length. At 24 kbit/s that is a 60-byte payload and a 68-byte message, 50 a
second: about 27 kbit/s each way while talking.

| Setting | Rule |
|---|---|
| Channels | Mono. A receiver MAY drop a stereo packet |
| Duration | Each packet MUST hold 20 ms of audio, so that `seq` stays one per 20 ms and 50 Frames a second, as for codec 0. A receiver MAY drop a packet of any other duration |
| Payload | 1 to 1,275 bytes, the largest Opus packet for one 20 ms frame. The 1,500-byte Frame limit is never reached |
| Encoder input rate | 16 kHz SHOULD be used, which caps the audio at wideband (8 kHz audio bandwidth). Opus packets carry no sample rate, so a decoder MAY output any rate, such as 48 kHz |
| Bitrate | 24 kbit/s constant bitrate (CBR) SHOULD be used. A sender MAY go down to 16 kbit/s, a 48-byte message |
| Application | The encoder's VoIP application (`OPUS_APPLICATION_VOIP` in libopus) SHOULD be used. The audio application is allowed |
| Complexity | The sender's choice. It changes nothing on the wire |
| In-band FEC | SHOULD be off, with expected packet loss 0% |
| DTX | MUST be off: a Frame every 20 ms while the talk button is held ({{the-silence-rule-counts-frames}}) |
{: title="Codec 1 settings"}

**Each Turn is its own Opus stream.** A Talker starts a fresh encoder (or resets
its encoder) at each press of the talk button, and encodes as it captures. A
receiver resets its decoder whenever `sender` or `spurt` changes.

**Decoders parse other Members' bytes.** A Radio MUST use a maintained Opus
decoder, and MUST drop a Frame its decoder rejects.

## What the Service Does with a Frame

The service MUST drop a Frame, without telling anyone, if the header is short or
a `version` other than the connection's N ({{versioning}}), if the Frame is over
1,500 bytes, if `sender` is not the connection's own sender id, if the sender
does not hold the Floor, if it is over the Talker's Frame rate ({{frame-rate}}),
or if its `seq` runs ahead ({{when-seq-runs-ahead}}). Otherwise it MUST forward
the exact bytes to every other Member on the Channel, in the order received, and
keep a copy for a Radio that comes on the Channel late
({{hearing-a-turn-from-its-start}}). The Talker never gets their own audio back.

A dropped Frame is not forwarded, not kept for a late Radio, and does not count
as audio for the silence rule ({{turn-taking}}).

### Frame Rate

Each Turn has a budget of Frames: **100** at `granted`, and **100 more a
second** after it, never more than 100 at once. Each Frame the Talker sends in
the Turn, forwarded or dropped, takes one from the budget. A Frame that finds the
budget empty is dropped.

A Radio uses 50 at the grant for its Pre-roll ({{pre-roll}}), then 50 a second,
so it never meets the limit. Listeners hear a dropped Frame as a gap, filled as
for any lost Frame ({{receiving-frames}}), and the Transcript lacks it.

### When seq Runs Ahead

A Frame's `seq` runs ahead when it is more than **50** greater than the number
of Frames the service has forwarded in the Turn before it. So the first Frame of
a Turn may carry `seq` 0 to 50, and after n Frames are forwarded the next may
carry up to n + 50. Every Radio numbers its Frames from 0, one per Frame sent,
and the service forwards all of them, so a Radio's own Frames never run ahead.

The count is of Frames forwarded, not sent, so Frames dropped for the Frame rate
do not raise it. However a Talker numbers its Frames, the Frames forwarded in a
Turn skip at most 50 `seq` values in all, so a listener fills in at most one
second of silence a Turn. A jump does not start a new Turn, and the service
drops nothing for a `seq` that goes back or repeats.

## Receiving Frames

A receiver knows a new Turn has started when `sender` or `spurt` changes. Gaps in
`seq` mean lost or dropped Frames. For codec 0 the receiver plays silence for
them. For codec 1 it SHOULD run its decoder's packet loss concealment for 20 ms
for each missing `seq`, and MAY play silence instead where its decoder offers no
concealment.

# Turn-Taking

- **One Talker per Channel.** When the Floor is free, `floor` MUST be answered
  with `granted`. When someone else holds it, `floor` MUST be answered with
  `denied` carrying their sender id, except where Open Turns ({{open-turns}})
  and the Line ({{the-line}}) say otherwise. When the requester already holds
  it, `floor` MUST be answered with `granted` again.
- **A Turn ends** when the Talker sends `end` (reason `end`), when **1.5 seconds**
  pass with no audio from the Talker, counted from the grant or the last Frame,
  or, for a Turn from the Line, **5 seconds** from the grant until its first
  Frame ({{the-line}}) (reason `silence`), after **60 seconds** in total from the grant (reason
  `limit`; 30 seconds for an open Turn, {{open-turns}}), or when the Talker's
  connection closes (reason `left`).
- **The Floor is free as soon as a Turn ends,** except to the Member whose
  Turn it was. For **500 ms** after a Turn ends, for any reason, that Member's
  `floor` waits, and so does the `floor` of any other connection of the same
  Radio key (a join by reference, {{connecting}}). If another Member sends
  `floor` while it waits, that Member is granted the Floor and the waiting one
  is answered `denied`. If no one else does, the waiting one is answered
  `granted` when the 500 ms are up. There is no other queue or priority: a
  Line up Channel's Line ({{the-line}}) is the only queue, and a pressed
  button's over an open Turn on a Break in Channel ({{open-turns}}) the only
  pre-emption.
- **Order is guaranteed.** The service MUST send `granted` before it accepts any
  of that Turn's Frames, MUST forward Frames in order, and MUST send `end` after
  the last Frame it forwarded for the Turn. Frames arriving after the end MUST be
  dropped.

A Radio that lets go and presses again at once waits up to 500 ms longer for
`granted`, and its Pre-roll keeps the words. For example, Pat's Turn ends; 120 ms
later Pat's `floor` arrives and waits; at 400 ms Sam's `floor` arrives. Sam gets
`granted` and the Channel gets `talking`, then Pat gets `denied` with Sam's
sender id. Had Sam not pressed, Pat would have got `granted` at 500 ms.

## The Countdown

`limit` in `granted`, `talking` and `joined` says how long the Turn has left
before it ends with `limit`, counted when the service sent it. A Radio may
count it down by its own clock; it is a guide, off by the message's time in
flight, and the service's own deadline is what ends the Turn. What a Radio
shows for it is in {{CLIENT-BEHAVIOUR}}.

## Pre-roll

A Radio starts capturing the moment the talk button goes down, before `granted`
arrives, so that the first word is never clipped. It keeps up to 1 second (50
Frames, as encoded Frames in the codec it sends) and, once granted, sends them in
order from `seq` 0 and carries on live. If denied, it MUST discard them, and with
codec 1 its encoder state too. If the button comes up before `granted` arrives,
it still sends what it captured, then `end`.

## Open Turns

A Turn is an **open Turn** when the Member that sent its `floor` was open
({{open-mode}}) when the service got it. For an open Turn:

- **A pressed button beats an open microphone, on a Break in Channel only**
  ({{taking-turns}}). While an open Turn holds the Floor on a Break in Channel,
  a `floor` from a Member that is not open MUST end the open Turn, with
  `end` reason `yield` to everyone, and then be answered `granted`, with
  `talking` to the others, as if the Floor had been free. The open Turn's Frames
  still in flight after its `end` are dropped. The Member whose open Turn
  yielded cannot take the Floor until the Turn that pre-empted it has ended and
  its retake hold (below) has passed. This is the only pre-emption in this
  version: a `floor` from an open Member, during any Turn, is answered `denied`
  as today, except that on a Line up Channel one with `line:true` joins the
  Line ({{the-line}}), and so is a `floor` from a Member that is not open during a Turn
  that is not open. On a Line up Channel nobody's Turn is ended by another's
  `floor` ({{the-line}}).
- **An open Turn lasts at most 30 seconds** from the grant (reason `limit`), in
  place of 60.
- **After its own open Turn ends, for any reason, an open Member's `floor` waits
  2 seconds**, in place of 500 ms, and is answered as the 500 ms rule says once
  the 2 seconds are up. Another Member's `floor` in that time is granted.
- The 1.5-second silence rule and the rule for `left` are unchanged.

A Turn's openness is fixed at its `floor`. A Member that goes open or stops
being open during its own Turn does not change that Turn, except as
{{open-mode}} says for `open` with `on:false`.

## The Line

On a **Line up** Channel ({{taking-turns}}):

- **Joining.** A `floor` with `line:true`, from a Member open or not, while
  another Member holds the Floor, MUST put the sender at the back of the Line,
  and the service sends `line` to everyone. The sender gets no `denied`: its
  own id in `line` is its answer. A `floor` from a Member already in the Line
  changes nothing and is not answered. A Radio sends `line:true` only for its
  person's press or tap, never because its microphone heard speech.
- **Not joining.** A `floor` without `line:true`, an open Radio's voice among
  them, and a `floor` when the Line already holds **5** Members, are answered
  `denied`, as on a Break in Channel. No `floor` ends another's Turn: there is
  no `yield` on a Line up Channel.
- **Staying.** A Member stays in the Line until it sends `end`, its `open`
  changes, its connection closes, or its turn comes. Nothing else from the
  Radio is needed to stay: its person may let go of the button, or never have
  held it.
- **Leaving.** A Member in the Line leaves it when it sends `end` (its person
  tapped to leave), when the service records an `open` from it, either way, or
  when its connection closes. The service sends `line` to everyone; for an
  `open`, it sends the `open` first, then `line`.
- **Passing the Floor.** When a Turn ends, for any reason, and the Line is not
  empty, the service sends `end` as usual, then grants the first in the Line at
  once, as if the Floor had been free (`granted` with `within`, to it;
  `talking` to the others), then sends `line` with the rest. The retake hold
  does not hold back the Line: it applies only to `floor`s that are not in it.
  The ended Talker that asks again while others hold the Floor joins the back
  of the Line.
- **A Turn from the Line** is a Turn like any other, with the same limit,
  counted from the grant, except that the service waits up to **5 seconds**
  from the grant for its first Frame, in place of 1.5, and says so in
  `granted`'s `within`. After its first Frame the 1.5-second silence rule
  applies as to any Turn. With no Frame in the 5 seconds, the Turn ends with
  `end` reason `silence`, the next in the Line is granted, and the Member that
  missed its turn is out of the Line. Its openness is fixed at its `floor`, as
  for any Turn: a waiter whose `open` changed has left the Line.
- **A tap that crosses the Turn's end.** A `floor` with `line:true` from an
  **open** Member, when the Floor is free (at once, or when a retake hold lets
  it through), is granted as a Turn from the Line, with `within`: it came from
  a tap, so its person may not yet be talking. One from a Member that is not
  open is granted as any `floor`, without `within`: its person is holding the
  button.
- **Changing the setting.** When the Channel becomes Break in, each Member in
  the Line is answered `denied` with the Talker's id, the service sends `line`
  with an empty `order`, then `turns`. When it becomes Line up, the service
  sends `turns`; the Line starts empty.

A Radio that sends `line:true` shows its place in the Line and does not
capture while it waits. On `granted` with `within` it starts afresh: a PUSH
Radio captures from the moment its button is down, which may be already; an
open Radio listens for speech and sends its kept audio and Frames once it
hears it, as for any open Turn ({{open-mode}}). How it cues its person is in
{{CLIENT-BEHAVIOUR}}.

On a **Break in** Channel, `line:true` is ignored: the `floor` is answered as
if it had no `line`.

## The Silence Rule Counts Frames

The 1.5-second silence rule counts Frames, not speech. A Radio MUST send Frames
for as long as the button is held, quiet or not, so that a pause does not end the
Turn. The rule only catches a Radio that has stopped sending.

# Transcripts

Every Member sees every Turn's words, its own included. One Transcript is made
per Turn, from the Talker's own recording. The service sends it to every Member
on the Channel, and keeps it, so that Members coming on later see what they
missed.

## Sending a Turn for Transcription

When a Turn ends, the **Talker's** Radio POSTs its own recording of the Turn to
the service, unless the Channel is Private ({{private}}) or the Account's
Transcripts are paused ({{transcripts-paused}}):

~~~
POST https://<service host>/transcribe?token=<token>&ref=<ref>
                    &who=<sender id>&spurt=<spurt>
                    &key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
Content-Type: audio/wav
~~~

The request target is one line; it is folded above to fit the page. A Radio that
is not paired sends `channel=<channel>` in place of `ref` and does not sign
({{hack-day-shortcuts}}). A paired Radio MUST send `ref` and sign the request,
with the WAV as the body it hashes ({{signing-a-request}}).

| Parameter | Meaning |
|---|---|
| `token` | The shared test token ({{hack-day-shortcuts}}) |
| `ref` | The reference of the Channel the Turn was on ({{connecting}}) |
| `channel` | Not paired only: the Channel name of the Channel the Turn was on |
| `who` | The Talker's sender id |
| `spurt` | The Turn's `spurt` |
| `key`, `ts`, `nonce`, `sig` | Paired only: the signature ({{signing-a-request}}) |
{: title="/transcribe parameters"}

The body is a WAV of the Turn's audio as captured, at 16 kHz: mono 16-bit, the
Pre-roll included, at most 62 seconds. With codec 1 it is made from the audio the
Talker fed its encoder.

The service transcribes it once. If `who` is the caller's own connection on the
Channel (by reference, joined with the same key; by name, joined by name), and
`spurt` is one of that Member's Turns that has ended and has no Transcript yet,
the service stores the Transcript and sends a `transcript` message
({{transcript}}) to every Member on the Channel, the Talker included. Otherwise
it only answers with the words, and sends and keeps nothing. `name` is the Talker's name at the time; `at`
is when the Turn ended. Only one Turn happens at a time, so `at` is unique within
a Channel. The service answers the POST with `{"text":...}`, the words as a JSON
string.

Without `ref` or `channel`, `/transcribe` only answers with the words and sends
nothing.

| Status | Meaning |
|---|---|
| 200 | Transcribed |
| 401 | Wrong token, or with `channel` a request signed with a Radio's key; or `Bad signature`, `Clock` or `Replayed` ({{signing-a-request}}) |
| 400 | Not a WAV, or bad parameters, such as both `ref` and `channel` or a signature parameter missing or malformed. With `channel`: `No such Channel` if the Account has no Channel of that name, `The Channel is archived` if it is archived |
| 403 | `Not paired` ({{unknown-and-removed-keys}}) |
| 404 | `No such Channel`: no Channel has this `ref`, it was deleted, or it is not on the Radio's Channel list. `The Channel is archived`: it is archived. The Radio fetches its Channel list again ({{the-channel-list}}) |
| 409 | The Channel is Private ({{private}}) |
| 410 | `Removed` ({{unknown-and-removed-keys}}) |
| 413 | Too long |
| 423 | `Account closed`: the Account is closed ({{closed-accounts}}), with or without `ref` or `channel`. Carries `Retry-After` in seconds. The Turn has no Transcript |
| 429 | `Transcripts paused`: the Account's quota of transcribed minutes for today is used up. The body carries `resumes`, and `Retry-After` the seconds to it. The Turn has no Transcript, and the Radio MUST NOT send it again ({{transcripts-paused}}) |
| 502 | Transcription failed |
{: title="/transcribe answers"}

The service checks a request in this order, and answers the first that fails:
a body over the limit (413), by its `Content-Length` before anything is read,
or for a signed Turn once read; the token or the signature and the key (401,
403, 410); the Account (423); the parameters and the Channel (400, 404); the Channel's mode (409);
the Account's quota (429); the body (413, 400); then transcription (200, 502). The service reads the body only to check a signature
before the quota check.

A Radio MUST treat an answer from `/transcribe` that it does not know as a
failure for that Turn: the Turn has no Transcript, and the Radio does not send
it again.

The Channel's mode ({{private}}) decides whether Turns are transcribed at all,
and the Account's quota whether they are transcribed today
({{transcripts-paused}}). How a Radio shows them is in {{CLIENT-BEHAVIOUR}}.

## Coming on the Channel

A Radio coming on the Channel gets a `transcripts` message
({{transcripts-list}}) straight after `joined`: the last 20 Transcripts and Notes
({{notes}}), oldest first. It replaces whatever Transcripts and Notes the Radio
was showing. A Radio that does not know
the message ignores it ({{control-messages}}). While the Account's Transcripts
are paused, a `paused` message follows straight after `transcripts`
({{transcripts-paused}}). A Radio that joined with `replay=1` then gets `replay`
and the kept Frames ({{hearing-a-turn-from-its-start}}).

## Older Transcripts

A Radio with room to scroll back fetches older Transcripts over HTTP:

~~~
GET https://<service host>/transcripts?token=<token>&ref=<ref>
                    &before=<at>
                    &key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
~~~

The request target is one line; it is folded above to fit the page. As for
`/transcribe`, a paired Radio MUST send `ref` and sign the request, and a Radio
that is not paired sends `channel=<channel>` in place of `ref` and does not sign.

The service answers `{"list":[...]}`: up to 20 Transcripts and Notes whose `at`
is before `before`, oldest first, each shaped as in the `transcripts` message,
Notes among them ({{notes}}). An empty list means there are no more.

| Status | Meaning |
|---|---|
| 200 | The list |
| 401 | Wrong token, or with `channel` a request signed with a Radio's key; or `Bad signature`, `Clock` or `Replayed` ({{signing-a-request}}) |
| 400 | Bad parameters, such as both `ref` and `channel` or a signature parameter missing or malformed. With `channel`: `No such Channel` or `The Channel is archived`, as for `/transcribe` |
| 403 | `Not paired` ({{unknown-and-removed-keys}}) |
| 404 | `No such Channel` or `The Channel is archived`, as for `/transcribe` |
| 410 | `Removed` ({{unknown-and-removed-keys}}) |
| 423 | `Account closed`, as for `/transcribe` ({{closed-accounts}}) |
{: title="/transcripts answers"}

## Looking Up a Turn

A Radio that has been pushed a `turn` or a `transcript` ({{when-the-service-pushes}})
finds out who spoke, and what they said, with its signed `/transcripts` request
and the query parameter `turn`. The same request finds a Note by its id
({{notes}}):

~~~
GET https://<service host>/transcripts?token=<token>&ref=<ref>
                    &turn=9b2e4c1d7a3f5e60
                    &key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
~~~

`turn` is by reference only, so the request MUST be signed and carry `ref`.
`turn` with `channel`, or with `before`, is 400. The answers are those of Older
Transcripts, and the 200 body is:

~~~ json
{"turn":{"name":"Pat","state":"ended","at":1764792000000,
         "text":"Dinner's ready"}}
~~~

~~~ json
{"turn":{"name":"Pat","state":"talking"}}
~~~

~~~ json
{"turn":{"name":"Bob","state":"ended","at":1764792060000,
         "text":"On my way","note":true}}
~~~

~~~ json
{"turn":null}
~~~

| Field | Type | Meaning |
|---|---|---|
| `turn` | object or `null` | The Turn, or `null` when the service does not know it on this Channel, or has forgotten it |
| `name` | string | The Talker's name at the time, as in `transcript` |
| `state` | string | `talking` while the Turn goes on, `ended` after |
| `at` | integer | `ended` only: when it ended, as in `transcript`. The Transcript's own `at` when it has one |
| `text` | string | Only when the Turn has a Transcript: its words. Never for a Private Turn, or one with no Transcript yet. For a kept Note, its words |
| `note` | boolean | Present, and `true`, only for a Note. Its `state` is always `ended`, and `name` and `at` are the Note's |
{: title="/transcripts?turn answer"}

A Radio that sent `turn` and got no `turn` member treats it as a failed lookup;
a service that predates this parameter ignores it and answers with a list.

**What the service keeps to answer it.** A stored Transcript keeps its Turn's id
with it, so a Turn with a Transcript is found for as long as the Transcript is
kept ({{keeping-transcripts}}). Besides that, the service keeps in memory only
the id, the Talker's name and the end time of the last 20 Turns of each Channel,
for 10 minutes after each one's `end`. That is what answers for a Turn in
progress, a Private Turn, or one whose Transcript is not ready. It applies on a
Private Channel too: a name and a time, never words. A service restart loses it,
and the answer is then `null`.

A Note is found the same way: a kept Note for as long as it is kept, by the id
kept with it. A Note on a Private Channel joins that memory, with its sender's
name and `at` and no words, so the memory is of the last 20 Turns and Notes.
The query parameter keeps its name, `turn`: it finds the thing a push or
`elsewhere` named, whichever it is.

## Keeping Transcripts

The service keeps every Transcript of a Channel, words only, never audio, until
a way to clear them is specified ({{hack-day-shortcuts}}). An entry is at most
about 1 KB, since a Turn is at most 62 seconds.

The service already hears the audio (TLS only, {{hack-day-shortcuts}}), so
transcription changes nothing about who can hear a Turn. When end-to-end sealing
arrives, transcription moves to a Member's device.

## Transcripts Paused

Each Account has a daily quota of transcribed minutes, counted per UTC day. It is
used up once today's use reaches it, and then the Account's Transcripts are
paused until the next 00:00 UTC. A quota of 0 is always used up.
Turns do not change: the Floor, Frames and Turns work exactly as before, and a
Radio never goes quiet because Transcripts are paused. How the quota is set is
not part of this protocol. The reasons for the choices below are in
{{OVERLINE-RFC0007}}.

**Past the quota, `/transcribe` answers 429** ({{RFC6585}}):

~~~
HTTP/1.1 429 Too Many Requests
Content-Type: application/json
Retry-After: 9960
Date: Sat, 05 Dec 2026 21:14:00 GMT

{"error":"Transcripts paused","resumes":1796515200000}
~~~

| Field | Type | Meaning |
|---|---|---|
| `error` | string | `Transcripts paused` |
| `resumes` | integer | When the Account's Transcripts resume, in milliseconds since 1970-01-01T00:00:00Z: the next 00:00 UTC |
{: title="/transcribe paused answer"}

`Retry-After` is the whole seconds to `resumes`, rounded up (Section 10.2.3 of
{{RFC9110}}). It is there for anything generic that reads it; a Radio reads
`resumes`. The service transcribes, sends, keeps and counts nothing for a
refused Turn, and reads its body only to check a signature. Every `/transcribe`
that would run transcription counts against the Account it resolves to, with
`ref` or `channel` or without either, signed or with the token.

**The Turn that crosses the line is transcribed in full.** The service decides
by the Account's use when the POST arrives. A Turn that starts inside the quota
is transcribed and sent, even if its minutes take the Account past it; the next
one is refused. `/transcripts`, `transcript`, `transcripts` and `joined` are not
limited by the quota.

**The service sends `paused`** ({{paused}}) only to the connections on the
Account's own Channels:

- `on: true` to every connection as soon as the quota is used up: when the
  Turn that crosses the line has been transcribed, and when the quota is
  lowered to today's use or below;
- `on: true` to a Radio coming on a Channel while the Account is paused,
  straight after `joined` and `transcripts`. Nothing is sent on joining when it
  is not;
- `on: false` to every connection only when Transcripts resume before
  `resumes`, because the quota was raised above today's use. The service does
  not send it at 00:00 UTC.

**A Radio keeps one piece of state** for the Account: paused until `resumes`, or
not paused.

- `paused` with `on: true` sets it, with that `resumes`; `on: false` clears it.
- A 429 `Transcripts paused` from `/transcribe` sets it too, with the answer's
  `resumes`.
- At `resumes` the Radio clears it by itself, reading the time by the service's
  clock: its own clock plus the difference from the last `Date` it saw
  ({{signing-a-request}}).
- On every `joined`, a Radio clears it first. If the Account is still paused,
  a `paused` follows straight after `transcripts`.
- While it is set, a Radio SHOULD NOT POST its Turns to `/transcribe`. The
  service refuses them by its own count either way.
- A Radio MUST NOT send a refused Turn again, at `resumes` or ever. Sent later,
  it would land in the Channel late, out of order, and on the next day's
  minutes.
- A Radio MUST NOT stop, delay or refuse a Turn because Transcripts are paused.

How a Radio shows that Transcripts are paused is in {{CLIENT-BEHAVIOUR}}.

# Notes

A Member sends a **Note** by sending `{"t":"note","text":...}` on its connection
to the Channel. A Note does not need the Floor and does not touch it: the
service handles it at once, whether or not someone holds the Floor, and it MUST
NOT delay `granted`, `talking`, a Frame or `end`. A Talker may send one too. The
reasons for the choices below are in {{OVERLINE-RFC0011}}.

**What the service does with it.** The service first makes `text` one line: it
replaces each run of white space, line breaks included, with one space, and
trims both ends. It then drops the Note, without telling anyone, if:

- `text` is not a string, or is empty once trimmed;
- `text` is over **500 characters**, counted as Unicode code points, once
  trimmed;
- the sender has sent **20** Notes in the last minute on this connection;
  anything past that is dropped, not queued;
- the Channel is archived or deleted.

Otherwise it sets `at` to the time it got the Note, moved on by a millisecond
while a Transcript or Note of this Channel already has that `at`, gives the Note
an id made as a Turn's is (16 lowercase hex characters at random, never
reused), and sends a `note` message ({{note}}) to every Member on the Channel,
the sender included. A Radio MUST NOT send a `text` over 500 characters; the
4,096-byte limit on a Radio's text messages ({{control-messages}}) applies as to
any message.

**The sender's own `note` is its receipt.** A Radio knows its Note was sent when
a `note` comes back with its own sender id and its `text` made one line as the
service makes it. A Radio that sees none within 5 seconds treats the Note as not
sent. A service that predates Notes ignores `note`, so a Radio sees no receipt
and says so.

**Keeping Notes.** Unless the Channel is Private, the service keeps each Note
with the Channel's Transcripts, words only, for as long as it keeps them
({{keeping-transcripts}}). A Note is in the Channel's `transcripts` list on
joining ({{transcripts-list}}) and in `/transcripts` answers
({{older-transcripts}}), among the Transcripts in order of `at`, shaped like a
`note` message without its `t` and with `"note":true`:

~~~ json
{"t":"transcripts","list":[
 {"who":1,"name":"Alice","spurt":12,
  "text":"Lunch is at noon","at":1764792000000},
 {"who":3,"name":"Bob","text":"On my way",
  "at":1764792060000,"note":true}]}
~~~

The last 20 counts Notes and Transcripts together. A Note is about 0.5 to 2 KB
kept. A kept Note is found by its id ({{looking-up-a-turn}}).

**Pushes and `elsewhere`.** A Note sends a `transcript` push at once, with
`"note":true`, to `turns` and `words` tokens, and never a `turn` push or a
`wake` ({{when-the-service-pushes}}). It sends one `elsewhere`, with `event`
`transcript`, at once, to every Radio it would go to for a Turn ({{elsewhere}}):

~~~ json
{"t":"elsewhere","ref":"a01b6c2d8e9f40718293a4b5c6d7e8f9",
 "event":"transcript","turn":"5c0d9e8f7a6b4c3d","name":"Bob",
 "at":1764792060000,"text":"On my way","note":true}
~~~

**On a Private Channel** ({{private}}) a Note is still sent to every Member on
the Channel, as a Turn is still heard, but the service keeps nothing of it
beyond what it keeps of a Private Turn ({{looking-up-a-turn}}): no words. Its
push and `elsewhere` carry no words.

**Transcripts paused** ({{transcripts-paused}}) does not touch Notes: they use
no transcription, and count nothing against the quota.

**Order.** A Transcript's `at` is when its Turn ended; a Note's is when the
service got it. So a Note sent while a Turn's Transcript is still being made
arrives first but sorts after it. A Radio SHOULD place each Transcript and Note
it gets by `at`, so the list it shows live is the list it gets on joining again.

Every Radio MUST show a Note's `text` as plain text, never as markup. How a
Radio shows Notes is in {{CLIENT-BEHAVIOUR}}.

# Open Mode

A Radio is **open** while the person with it has switched it to OPEN and it has
not paused. An open Radio's microphone can hear without the talk button held,
so this section is about who can turn that on, who knows, and what the Radio
sends. The reasons for the choices below are in {{OVERLINE-RFC0012}}.

**Only the Radio turns itself open.** A Radio MUST go open only by a control on
the Radio itself, worked by the person with it: a physical switch, or a control
on its own screen. It MUST NOT go open, or resume, because of anything it
receives: a control message, a push, a Note, an HTTP answer or anything else.
The service has no message that asks a Radio to open, and a later version of
this protocol MUST NOT add one. The service MUST NOT send `open` for a Member
other than in answer to that Member's own `open`, and never with `on:true` for
a Member that did not send it.

**Saying so.** A Radio sends `{"t":"open","on":true}` when it goes open, and
`{"t":"open","on":false}` when it stops: the person switches back, it pauses
({{CLIENT-BEHAVIOUR}}), or it can no longer hear. A Radio MUST show that it is
open, on itself, for as long as it is: a steady red light or a red OPEN band, as
{{CLIENT-BEHAVIOUR}} sets out. A Radio MUST NOT send `open` with `on:true`
while it does not show it.

**The service's part.** On an `open` from a Member, the service records whether
that Member is open and sends `{"t":"open","who":<its sender id>,"on":<on>}` to
every Member on the Channel, the sender included. It drops the message, telling
no one, if `on` is not a boolean, if the Member is already as `on` says, if the
Member has sent 10 `open` messages in the last minute on this connection, or if
the Channel is archived or deleted. A Member stops being open when its
connection closes; the service sends no `open` then, since `member` with
`present:false` says it. A Member is never open when it comes on the Channel,
so on a reconnect a Radio that is still open sends `open` again.

When a Member that holds an open Turn sends `open` with `on:false`, the service
ends that Turn with reason `end`, as if it had sent `end`, then sends the
`open`.

**The receipt.** The sender's own `open` back is its receipt. A Radio MUST NOT
treat itself as open, and MUST NOT start an open Turn, until it has its
receipt. A Radio that sees none within 5 seconds stays closed and says so: a
service that predates open mode ignores `open`, and no other Member could see
it.

**What an open Radio sends.** An open Radio listens for speech itself, on the
Radio. While it hears none, it sends no Frames and no `floor`. It MAY keep up to
300 ms of the most recent audio in memory, overwritten as it goes and never sent
unless speech follows. When it hears speech and the Floor is free, it sends
`floor`, and its Pre-roll ({{pre-roll}}) is that kept audio and what it
captures until `granted`. Once granted, it sends Frames every 20 ms for as long
as the Turn lasts, quiet or not ({{the-silence-rule-counts-frames}}), and sends
`end` when it has heard no speech for a while ({{CLIENT-BEHAVIOUR}}), or before
the open Turn's 30-second limit. If denied, it discards its Pre-roll quietly and
listens again. While it plays another Member's Turn, and briefly after, it MUST
NOT treat what its microphone hears as speech, so that it never sends what its
own speaker played. Granted a Turn from the Line ({{the-line}}), it sends
nothing until it hears speech, then its kept audio and Frames as for any open
Turn, within `granted`'s `within`. While it waits in the Line it sends no
`floor` for speech.

**The talk button while open** is the Radio's own business
({{CLIENT-BEHAVIOUR}}). A Radio that lets its person talk by the button while
open sends that Turn as an open Turn, since the Member is open. On a Line up
Channel, a tap of it joins and leaves the Line ({{the-line}}). Whatever else it
does, it MUST NOT send `floor` or Frames for what the microphone hears outside
the rules above.

**Pushes and Transcripts.** An open Turn is a Turn: it is pushed
({{when-the-service-pushes}}), kept for replay
({{hearing-a-turn-from-its-start}}) and transcribed unless the Channel is
Private or Transcripts are paused, exactly as any other Turn.

# Taking Turns

Each Channel has one Taking turns setting, kept by the service: **Break in**,
the default, or **Line up**. It stays until changed, through archiving and
moving the Channel to another region. On a Break in Channel a pressed button
ends an open Turn ({{open-turns}}); on a Line up Channel a tap while someone
else holds the Floor waits in the Line ({{the-line}}). The reasons for the
choices below are in {{OVERLINE-RFC0013}}, and for the tap and the 5-second
wait in {{OVERLINE-RFC0014}}.

- **Only an Owner or Admin changes it,** in the Portal, through the Account's
  admin API, which is the service's own and not this protocol's. No message
  from a Radio changes it.
- **The service tells every Member on the Channel** with `turns`
  ({{turns}}), and gives it in `joined`'s `turns`.

How a Radio shows the setting and the Line is in {{CLIENT-BEHAVIOUR}}.

# Private

Each Channel has one mode, kept by the service: **Transcribe** (the default) or
**Private**. While it is Private, no Turn on the Channel is transcribed or kept,
for anyone. Transcripts from before stay listed; Private Turns leave no
Transcript.

- **Any Member flips it** by sending `{"t":"private","on":true}` or
  `{"t":"private","on":false}`. The mode stays until a Member flips it back, even
  after every Member goes off the Channel.
- **The service tells every Member on the Channel** with a `private` message
  ({{private-from-the-service}}), and gives the current mode in `joined`'s `private`.
- **Both ends enforce it.** While the Channel is Private, Radios MUST NOT POST
  their Turns to `/transcribe`, and the service MUST answer **409** to any that
  arrive (from an older Radio, or one sent just as the mode flipped) and store and
  send nothing.
- **A Turn is Private if the Channel was Private at any moment from the press to
  the Turn's end.** The Radio MUST NOT POST such a Turn, even if the Channel is
  back in Transcribe when it ends. The service does not track this: it refuses by
  the mode at the moment the POST arrives.

How a Radio shows the mode and the change is in {{CLIENT-BEHAVIOUR}}.

# Example Turn

Alice (sender id 1) and Bob (sender id 2) are on Channel `kitchen`. Alice holds
the button for one second.

| # | Direction | Message |
|---|---|---|
| 1 | Alice → service | `{"t":"floor"}` |
| 2 | service → Alice | `{"t":"granted"}` |
| 3 | service → Bob | `{"t":"talking","who":1}` |
| 4 | Alice → service → Bob | 50 binary Frames, `spurt` 0, `seq` 0 to 49 |
| 5 | Alice → service | `{"t":"end"}` |
| 6 | service → both | `{"t":"end","who":1,"reason":"end"}` |
{: title="Example Turn"}

If Bob presses while Alice is talking, he gets `{"t":"denied","who":1}`.

On a Line up Channel, Alice (sender id 1) holds the Floor, and Bob (2) and Cat
(3) press while she talks. Their Radios can wait in the Line.

| # | Direction | Message |
|---|---|---|
| 1 | Bob → service | `{"t":"floor","line":true}` |
| 2 | service → all | `{"t":"line","order":[2]}` |
| 3 | Cat → service | `{"t":"floor","line":true}` |
| 4 | service → all | `{"t":"line","order":[2,3]}` |
| 5 | Alice → service | `{"t":"end"}` |
| 6 | service → all | `{"t":"end","who":1,"reason":"end"}` |
| 7 | service → Bob | `{"t":"granted","limit":60000}` |
| 8 | service → Alice, Cat | `{"t":"talking","who":2,"limit":60000}` |
| 9 | service → all | `{"t":"line","order":[3]}` |
{: title="Example Turn from the Line"}

On a Line up Channel, Ann (1) is talking. Bob (2) taps his talk button, and Pop
(3), whose Radio is open, taps his. Neither keeps the button held.

| # | Direction | Message |
|---|---|---|
| 1 | Bob → service | `{"t":"floor","line":true}` |
| 2 | service → all | `{"t":"line","order":[2]}` |
| 3 | Pop → service | `{"t":"floor","line":true}` |
| 4 | service → all | `{"t":"line","order":[2,3]}` |
| 5 | Ann → service | `{"t":"end"}` |
| 6 | service → all | `{"t":"end","who":1,"reason":"end"}` |
| 7 | service → Bob | `{"t":"granted","limit":60000,"within":5000}` |
| 8 | service → Ann, Pop | `{"t":"talking","who":2,"limit":60000}` |
| 9 | service → all | `{"t":"line","order":[3]}` |
| 10 | service → all | 5 seconds later: `{"t":"end","who":2,"reason":"silence"}` |
| 11 | service → Pop | `{"t":"granted","limit":30000,"within":5000}` |
| 12 | service → Ann, Bob | `{"t":"talking","who":3,"limit":30000}` |
| 13 | service → all | `{"t":"line","order":[]}` |
| 14 | Pop → service → Ann, Bob | 1.4 s later: binary Frames, his kept audio first |
{: title="Example of a missed turn and an open Turn from the Line"}

Bob's Radio chirped twice and showed "Your turn: hold to talk", but Bob had left
the room, so the service ended his Turn at 5 seconds and he is out of the Line.
Pop's Radio chirped twice; he said "Is that Bob gone?", and his Radio's voice
detection started the open Turn. The `turn` push for Pop's Turn goes with his
first Frame; Bob's missed Turn pushes nothing ({{when-the-service-pushes}}).

# Test Vectors

Every implementation's tests check these exact bytes, so that separately built
Radios cannot drift apart.

| Header | Bytes (hex) |
|---|---|
| codec 0, sender 1, spurt 0, seq 0 | `01 00 00 01 00 00 00 00` |
| codec 0, sender 3, spurt 65535, seq 49 | `01 00 00 03 ff ff 00 31` |
| codec 1, sender 2, spurt 7, seq 0 | `01 01 00 02 00 07 00 00` |
{: title="Frame header test vectors"}

A full codec 0 Frame is those 8 bytes followed by 640 bytes of audio, 648 bytes
in all. A decoder MUST reject 7 bytes, 1,501 bytes, and any Frame whose first
byte is not `01`.

A signed request ({{signing-a-request}}) with the key of test 1 in Section 7.1 of
{{RFC8032}} (secret key `9d61b19d...7f60`), so that the signature can be
reproduced:

~~~
key   = 11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo
ts    = 1764792000000
nonce = AAECAwQFBgcICQoLDA0ODw     (bytes 00 01 ... 0f)
~~~

The signed text, with each line feed shown as a line break and the fourth line
folded to fit the page:

~~~
overline-v1
GET
/radio/channels
key=11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo&ts=1764792000000
  &nonce=AAECAwQFBgcICQoLDA0ODw
47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU
~~~

The signature, one string folded to fit the page:

~~~
sig = w-YQNopQEVxXJKB3DLP3U9W2cR7Ll32t8K_AAQn3HxX4G9cTpc20Tc4K
      EoBzcZhDcFivNT5S72M35ywTzh8OAA
~~~

The request is `GET /radio/channels?`, then the fourth line of the signed text,
then `&sig=` and the signature.

Some Ed25519 signers add randomness to each signature, as Apple's CryptoKit
does, so their signature of this text differs from `sig` above, and from one
signing to the next, while still verifying with `key`. Such a Radio checks its
signed text byte for byte against the vector, that `sig` verifies with `key`,
and that its own signature verifies. The service only verifies.

# Versioning

Version N of Overline is the WebSocket subprotocol `overline.v<N>`, with N a
decimal integer and no leading zeros:

~~~ abnf
overline-subprotocol = "overline.v" %x31-39 *DIGIT
~~~

The subprotocol the service selected ({{subprotocol}}) is the connection's
version. `joined`'s `v` MUST equal N, and every Frame on that connection, in both
directions, MUST carry `version` = N. The subprotocol wins because it is agreed
first, before either side sends anything. The service drops a Frame whose
`version` is not its connection's N ({{what-the-service-does-with-a-frame}}).

Any change to the wire format MUST bump the version: the subprotocol, the
`version` byte and the `v` in `joined`. Three changes are exceptions:

- **A new control message or close reason.** Radios ignore messages they do not
  know, and treat a close with a reason they do not know as a drop
  ({{reconnecting}}), so adding either does not bump the version (`transcript`,
  `transcripts`, `private`, `channels`, `paused`, `replay`, `elsewhere`,
  `note`, `open`, `turns` and `line` were added this way, and the close reasons
  `removed`, `closed` and `too big`). A Note in the `transcripts` list, with no `spurt`,
  came with `note`: a Radio that predates it shows the entry as a Transcript or
  skips it. `open` in `joined`'s `members`, and the `end` reason `yield`, came
  with `open`: a Radio that predates them ignores the field, and ends the Turn
  on any `end`, whatever its reason. A service that predates `open` ignores it,
  so the Radio gets no receipt and stays closed ({{open-mode}}). `limit` in
  `granted`, `talking` and `joined`, `turns` and `line` in `joined`, and
  `line` in `floor` came with `line`: a Radio that predates them ignores the
  fields and shows no countdown. A service that predates them ignores `line`
  in `floor` and answers `denied` as before, and never sends `turns`, so the
  Radio treats the Channel as Break in. A Radio that does not send `line:true`
  is never put in the Line ({{the-line}}). `within` in `granted` came later
  the same way: a Radio that predates it ignores it, and its Turn from the Line
  still has the 5 seconds. A `floor` with `line:true` from an open Member,
  which was answered `denied`, now joins the Line; no Radio that predates this
  sends one while open, so none is put in the Line by it. A Radio that holds
  the button to wait, as before, still leaves the Line by `end` when its person
  lets go, and talks at once when granted.
- **A new codec value.** A codec value added by an RFC does not bump the version,
  provided every conforming Radio is required to decode it (codec 1 was added
  this way).
- **A new endpoint, query parameter or refusal.** A new path or query
  parameter, or a new error answer from an HTTP endpoint, does not bump the
  version, provided nothing sent on the open connection of a Radio that does
  not use it changes, and any other request a Radio could already send gets
  the same answer as before. A Radio that does not know a new path or
  parameter never uses it, and a service that does not know it refuses it
  before any upgrade or, for a query parameter, ignores it. A Radio that does
  not know a new error answer treats it as the endpoint's failure. A new query
  parameter may change what its own sender gets on its connection, as
  `replay=1` does, provided no other Radio's connection changes. Signed
  requests, pairing, the Channel list, joining by reference, signing in and
  out, the quota's 429 on `/transcribe`, `/radio/push` with its new kinds and
  its signed `GET`, `turn` on `/transcripts`, `replay=1`, 423
  `Account closed`, and a Note's id answered by `turn` were added this way.

The service MUST accept every version that has shipped, so a Radio that missed an
update keeps talking. How Radios of different versions share one Channel is for
the version that brings `overline.v2` to settle.

# Changing This Specification

This section is to be removed before publication.

Wire changes go through a numbered RFC in `docs/rfcs/` of the repository, accepted
by both authors (issue #146). Wording fixes, and the client behaviour in
{{CLIENT-BEHAVIOUR}}, may be changed by either author.

This version folds in fourteen accepted RFCs: RFC 0001 from issue #149, the
`overline.v1` subprotocol; RFC 0002 from issue #54, Opus as codec 1; RFC 0003
from issue #201, Radio keys and pairing {{OVERLINE-RFC0003}}; RFC 0004 from
issue #202, the Channel list and joining by reference {{OVERLINE-RFC0004}};
RFC 0005 from issue #296, waking a Radio for a Turn {{OVERLINE-RFC0005}};
RFC 0006 from issue #317, a signed-in Person's Radio {{OVERLINE-RFC0006}};
RFC 0007 from issue #341, telling a Radio its Account's Transcripts are paused
{{OVERLINE-RFC0007}}; RFC 0008 from issue #390, telling a Radio its Account
is closed {{OVERLINE-RFC0008}}; RFC 0009 from issue #474, notifications
through the push path {{OVERLINE-RFC0009}}; RFC 0010 from issue #580,
limits on Frames, text messages, `seq` and the Floor re-take
{{OVERLINE-RFC0010}}; RFC 0011 from issue #598, Notes, typed words on a
Channel {{OVERLINE-RFC0011}}; RFC 0012 from issue #641, open mode,
hands-free Turns {{OVERLINE-RFC0012}}; RFC 0013 from issue #682, Taking
turns, Break in or Line up, and the Turn's countdown {{OVERLINE-RFC0013}}; and
RFC 0014 from issue #718, tap to line up, your turn in 5 seconds, and hold 3
seconds to pause {{OVERLINE-RFC0014}}, which amends parts of RFC 0012 and RFC
0013.

# Security Considerations

To be written (issue #157). This version relies on TLS {{RFC8446}} alone, and on
a shared token alongside each Radio's own key ({{hack-day-shortcuts}}).

Points already decided:

- **The subprotocol carries no secret.** It names the protocol and version,
  nothing about the Member. Refusing an unknown version before the upgrade costs
  the service no Member slot. The token is never put in
  `Sec-WebSocket-Protocol`, since subprotocol values are logged as ordinary
  headers.
- **Constant bitrate hides the shape of speech.** With variable bitrate, packet
  sizes follow the speech, and phrases have been recovered from packet lengths
  alone, even through encryption {{RFC6562}}. Codec 1's constant bitrate
  ({{codec-1}}) keeps every Frame the same size.
- **A decoder parses bytes from other Members.** Radios use a maintained Opus
  decoder and drop a Frame it rejects ({{codec-1}}). The service never parses
  audio.
- **The private key never leaves the Radio** ({{the-key-pair}}). The service
  holds only public keys, so a copy of its storage lets no one pose as a Radio.
- **A signed request cannot be replayed** after 5 minutes (`ts`) or within them
  (`nonce`), and cannot be moved to another request, since the signed text
  covers the method, path, query and body ({{signing-a-request}}). It does not
  cover the host: a key is registered with one service only, and the first line,
  `overline-v1`, keeps a signature from being used for anything but Overline.
- **The signature is in the URL,** as the token is, so it may be logged. A
  logged signature is useless after 5 minutes and already used within them.
- **A Pairing code is not a secret.** Only an Admin signed in to the Portal can
  use one to add a Radio. The code needs to be hard to mistype, not hard to
  guess. Registering needs no secret, so the service limits it ({{pairing}}).
- **A removed key is refused for good** ({{unknown-and-removed-keys}}), so a lost
  Radio, once removed, cannot come back with its old key. A Radio that has not
  been removed is still that Radio.
- **A reference is not a secret.** It grants nothing: a signed Radio reaches
  only the Channels on its own list, and by name, while the shared token lasts,
  the token is the gate. A Radio taken off a Channel is disconnected from it.
  The `channels` message carries no data and goes only to the Radio whose list
  changed.
- **A Transcript is the Talker's own.** `/transcribe` gives words only to the
  caller's own Turn, once ({{sending-a-turn-for-transcription}}).
- **Signing in binds a key to a Person** ({{signing-in}}). The signature proves
  the Radio holds the key, and the provider's token proves the Person signed
  in. The token is not inside the signature, because a browser's script cannot
  read the provider's cookie. The main threat is another page getting a
  Person's browser to sign in a key of its own. The `Origin` check, the JSON
  body, no cross-origin headers on `/radio/sign-in`, and a provider cookie that
  is `SameSite=Lax` or stricter each stop it. A phone app sends no cookie, so it
  cannot be ridden this way.
- **A sign-in is always fresh.** The service refuses a token issued more than
  10 minutes ago, and the sign-in provider's session for Radios SHOULD be short,
  such as 15 minutes, and separate from the Portal's. A Radio never keeps the
  token ({{signing-in}}).
- **Removal sticks.** A Radio removed, signed out, or removed with its Person
  gets 410 for good, and MUST NOT sign in again by itself
  ({{following-a-person}}).
- **A refused Turn's audio is not used** ({{transcripts-paused}}): the service
  refuses on the quota before it reads the body, except to check a signed Turn's
  signature, which covers the body. That audio is not transcribed, kept or
  counted.
- **A Radio can only be woken or notified for its own Channels.** The service
  checks `ref`, and every entry of `refs`, against the Radio's Channel list when
  it registers a push token, and forgets the token, or the Channel from `refs`,
  when the Channel leaves it ({{registering-a-push-token}}).
- **Pushes cannot be used to pester.** They come only from Turns and Notes,
  which only a Member on the Channel can start or send; one push per Turn or
  Note for each token; at most 20
  a minute to one Radio; and only one alert a minute for each Radio and Channel
  ({{when-the-service-pushes}}).
- **What the Radio fetches, it already could.** The lookup is signed and needs
  `ref` on the Radio's list, so it gives a Radio only what a Member gets: the
  Talker's name, which a Member on the Channel sees in `talking`, and the
  Transcript, which `/transcripts` already gives. The Turn id is random, 64
  bits, and means nothing on another Channel ({{looking-up-a-turn}}).
- **The service does not fetch URLs a Radio chose.** A `webpush` endpoint is
  sent to only on the service's list of push services, by `https`, on the
  default port, so a Radio cannot make the service send requests into someone
  else's network ({{when-the-service-pushes}}).
- **Only paired Radios are notified.** A Radio that joins by name has no key and
  cannot register, and `elsewhere` goes only on a connection joined by reference
  with a key ({{elsewhere}}).
- **Audio is held a little longer.** The service already passes every Frame
  through its memory. It now holds one Turn per Channel for as long as the Turn
  plus 10 seconds, in memory only, never in storage or a log, on a Private
  Channel too ({{hearing-a-turn-from-its-start}}). With end-to-end sealing, the
  kept Frames are sealed bytes like any others.
- **The push services' credentials** are service secrets, never sent to a Radio
  and never in the repository: the APNs key, the FCM service account's key and
  the VAPID private key, each set by a person. The VAPID public key is not
  secret, and is given to any paired Radio ({{registering-a-push-token}}).
- **Only a closed Account's own Radios learn it is closed.** The 423 comes after
  the signature and key checks ({{unknown-and-removed-keys}}), so it says
  nothing to a stranger. `/transcribe` refuses before it reads the body, so no
  audio of a closed Account is read, transcribed or kept, and its Radios check
  once a `Retry-After` rather than looping ({{closed-accounts}}).
- **Erasure stays erasure.** Once an Account is erased its keys are gone, and
  the 403 is an unknown key's answer. The service keeps no mark that a key was
  ever in that Account, which a 410 or an answer of its own would need.
- **One Member cannot flood the others.** The Frame rate caps what one Talker
  can make the service send each listener at 100 Frames a second, 150 KB/s at
  the 1,500-byte cap ({{frame-rate}}). A text message over 4,096 bytes closes
  its connection ({{control-messages}}). A `seq` that runs ahead is dropped, so
  a listener fills in at most one second of silence a Turn
  ({{when-seq-runs-ahead}}). The re-take hold-off follows the Radio key on a
  join by reference, so a Radio cannot dodge it by joining again; a join by
  name has no key, and the hold-off follows only its connection
  ({{turn-taking}}). The service keeps in memory a count of the Turn's Frames
  until it ends, and whose Turn it was for 500 ms after; nothing new is logged.
- **Notes are bounded, and never markup.** A Note is at most 500 characters,
  and a Member may send at most 20 a minute; with the 20 pushes a minute to one
  Radio, that bounds what one Member can do to the others ({{notes}}). A Member
  is already a Radio of the same Account, so this is a nuisance within a
  family. The service never renders a Note as HTML, and every Radio shows
  `text` as plain text. A Note is said by the connection it comes on, so it adds
  no new identity.
- **Only the Radio opens itself.** It goes open only by a control worked by
  the person with it, and no message can ask it to: not from the service, the
  Portal, a push, a Note or another Member. No later version may add one
  ({{open-mode}}). The Portal may later show that a Radio is open; it can never
  set it. That keeps the promise: the microphone hears only while the talk
  button is held, or while the person with the Radio has switched it to OPEN,
  with the red light on and every other Radio on the Channel showing it.
  Nothing can switch it on from anywhere else.
- **The other end always knows.** A Radio does not go open without its receipt,
  so it is open only where every Member that knows `open` sees it
  ({{open-mode}}).
- **A stuck or noisy open Radio cannot hold a Channel.** On a Break in
  Channel a pressed button ends its Turn at once; it cannot hold the Floor past
  30 seconds, and it waits 2 seconds between its Turns ({{open-turns}}). An
  `open` is dropped past 10 a minute on one connection.
- **Only an Owner or Admin changes Taking turns,** in the Portal, behind its
  sign-in and the admin API's role check. No Radio message changes it, so a
  Member can't turn the Line on to stop others breaking into an open Turn, nor
  off to cut someone off. The wire carries no role ({{taking-turns}}).
- **The Line never opens a microphone that wasn't open.** Nothing in Taking
  turns opens a Radio or changes what an open Radio sends. An open Radio in the
  Line is an open Radio as {{open-mode}} has it: shown open to every Member,
  and sending nothing until it hears speech in its own Turn. Its voice never
  joins the Line: only its person's tap does. A PUSH Radio captures only while
  its button is held; a tap to line up captures nothing ({{the-line}}).
- **The 5-second wait sends nothing by itself.** A Radio granted a Turn from
  the Line sends no Frame until its person holds the button or, when open, its
  voice detection hears speech. Silence still never leaves the Radio.
- **A stuck Line can't hold a Channel.** At most 5 wait. Each waiter whose
  person has gone costs the Channel at most 5 seconds before the next is
  granted, and is then out of the Line: at most 25 seconds for a full Line,
  once. A waiter leaves when it sends `end`, its `open` changes, or its
  connection closes; once its Turn has its first Frame, the silence rule and
  the limit end it as any other ({{the-line}}).
- **A tap is easier than a hold, so a Line is easier to join by accident,** a
  knock in a pocket. The cost is a missed turn of at most 5 seconds, and the
  Radio is then out of the Line.
- **On a Line up Channel a pressed button no longer ends an open Turn at
  once,** but the open Turn still ends at 30 seconds, the first in the Line is
  granted before the open Radio's 2-second hold ends, and the open Radio can be
  paused. A Channel with a noisy room keeps Break in.

# Privacy Considerations

To be written (issue #158).

Points already decided:

- **A public key is a stable identifier for a Radio.** It is sent only to the
  service and shown to no Member: Members still see each other only by name.
- **At registration** ({{pairing}}) the service learns a public key, a `model`
  string, the IP address (for the limit, kept only as a keyed hash, for an
  hour), and the time. A waiting key
  is forgotten an hour after its last code expired.
- **The Channel list** ({{the-channel-list}}) tells a Radio only its own Channels
  and its own name, and only to the holder of its key. A renamed Channel keeps
  its reference, so only Radios with it on their list learn the new name.
- **A Person's email** reaches the Radio they sign in on, in the `signed-in`
  answer, and only the holder of the key with a good token for that Person
  gets it. Members never do: a Member is known only by the Radio's name, which
  the service never makes from the email ({{signing-in}}). A `choose` answer
  lists only the Person's own Accounts, and `No such Account` does not say
  whether an Account exists.
- **A Push token** is kept with the Radio's record, never logged, never shown
  to any Member, and never sent back on the wire. It is forgotten with the
  Radio and with the Account ({{registering-a-push-token}}). A Web Push
  subscription's keys are as secret as a token.
- **What the push service learns:** Google (FCM, and Chrome's push service),
  Mozilla, Apple and Microsoft learn the token, the Channel's reference, the
  event, the Turn's id, the times Turns started or were transcribed, and
  whether a push was quiet. Not who is talking, not their name, not the
  Channel name, and no audio or words ({{when-the-service-pushes}}). FCM and APNs
  payloads are readable by Google and Apple; Web Push payloads are encrypted to
  the browser {{RFC8291}}, but carry the same payload anyway, so one rule covers
  every kind. The reference is opaque, but it is stable, and it also sits in
  Web Push's `Topic` and the FCM and APNs collapse ids, so the push service
  could tell that pushes to several Radios are for the same Channel.
- **Private keeps a little more, for a little while.** For a Private Turn the
  service keeps the Talker's name and end time in memory for 10 minutes, so a
  notification can say "Pat spoke". Never words, never storage, never a log
  ({{looking-up-a-turn}}).
- **Words on a lock screen.** "Pat: Dinner's ready" may show on a locked phone,
  and is the person's choice with `words`, or their platform's lock-screen
  setting. A Private Turn never shows words ({{CLIENT-BEHAVIOUR}}).
- **`elsewhere` carries names and words, on the Radio's own connection.** It is
  the one message with a notification's words, and it goes only over TLS
  between the service and the Radio, as `transcript` does, never through a push
  service. A Private Turn's `elsewhere` has the name and never `text`. A Radio
  learns nothing about a Channel it does not have on its list. On the R1 and the
  puck the words show on a screen on the bench, as Transcripts already do
  ({{elsewhere}}).
- **Replay lets a late Member hear a Turn from before it came,** and no more
  than it would have heard on the Channel. Only a Member that joins by
  reference, with its own key, can ask, and every Member sees it arrive with
  `member`. It cannot ask for an older Turn than the last, or one more than 10
  seconds over ({{hearing-a-turn-from-its-start}}).
- **A Note is seen by exactly who sees a Transcript:** the Members on the
  Channel, and later Members through the list; nobody else, and never a
  Steward. It is kept as long as Transcripts, words only, and a Private Channel
  keeps no words of it. A push service learns only that a push is a Note, from
  `note` in the payload, never its words or its sender's name ({{notes}}).
- **`paused`** ({{paused}}) goes only to the Account's own Channels and carries
  no counts. Every Account resumes at the same 00:00 UTC, so `resumes` says
  nothing about the Account.
- **Why an Account is closed is not on the wire** ({{closed-accounts}}). A Radio
  is often held by someone who is not a Person of the Account, such as a child
  or a grandparent. Whether those running the service suspended it or an Owner
  is deleting it, and when it might be erased, is told to its Persons in the
  Portal, not to everyone within earshot of a Radio. One word, `closed`, tells
  the Radio all it needs.
- **Silence never leaves an open Radio.** Voice detection runs on the Radio.
  The up to 300 ms it keeps is memory only and overwritten, and nothing is sent
  between open Turns ({{open-mode}}). What the service learns of an open Turn
  is what it learns of any Turn.
- **Bystanders.** An open microphone hears whoever is in the room, not only the
  person who switched it on. That is why the light is red and steady, the Radio
  says it is open as it opens, and it pauses after 10 quiet minutes
  ({{CLIENT-BEHAVIOUR}}). An open Turn is transcribed like any Turn unless the
  Channel is Private; a family that wants no written record of a room uses
  Private.
- **What `open` exposes:** to the Members of the Channel, which of them is open,
  and when that changed. To the service, the same. The service holds it in
  memory for the connection only and never logs or keeps it. Push services
  learn nothing new ({{open-mode}}).
- **What the Line exposes:** to the Members of the Channel, who is waiting to
  talk, open Members included, until they leave the Line or their turn comes. The service holds it in memory
  for the connection only and never logs or keeps it. Push services learn
  nothing new ({{the-line}}).

# IANA Considerations

This document asks IANA to register the following in the WebSocket
Subprotocol Name Registry established by {{RFC6455}}:

Subprotocol Identifier:
: `overline.v1`

Subprotocol Common Name:
: Overline, version 1

Subprotocol Definition:
: This document

Reference:
: This document

Change Controller:
: The authors, Chris Barlow and Richard Fortune

Later versions of Overline register their own names (`overline.v2` and so on) in
the documents that define them.

--- back

# Hack Day Shortcuts

This version carries the shortcuts below, taken for early testing. Each must be
replaced before this document is submitted. The Issue column names the
issue in the authors' repository where the replacement is decided.

| Shortcut | Replaced by | Issue |
|---|---|---|
| The service accepts a Radio that offers no subprotocol, as `overline.v1` ({{subprotocol}}) | The `Sec-WebSocket-Protocol` header is required: a Radio without it gets HTTP 400 `No supported Overline version`. This happens once every Radio offers it and the service's `no subprotocol` log has been empty for 7 days | #149 |
| TLS only; the service can hear audio | End-to-end sealing with XChaCha20-Poly1305 and the Channel key. The header stays readable and becomes the associated data, with the Channel bound in | #156 |
| Shared test token in the URL | Each Radio signs its requests with its own key pair ({{radio-keys}}); only a Member of a Channel may join it | #153 |
| A Radio may join, and send Transcripts, by Channel name, resolved within the one Account ({{connecting}}) | Joining by reference only ({{OVERLINE-RFC0004}}). The name URL and `channel` go once both R1s and the puck are paired and join by reference, talk.html joins by reference (which waits for browsers to sign in, {{signing-in}}, so this document is not submitted before then), and the service's `joined by name` log has been empty for 7 days; the service then answers them 404. The service logs `joined by name`, with the Channel's reference and never a name, for each join by name | #202 |
| The service hands out sender ids from 1 and reuses them after someone leaves | Ids fixed to each device's key, because the sealing nonce includes the sender | #156 |
| Kept Transcripts are readable with the shared token, and nothing clears them | Decided access to kept Transcripts, and a way to clear them | #154 |
| No missed-message replay | The service keeps the last Turn for 24 hours | |
{: title="Hack day shortcuts"}

# Design Rationale

These choices were made for the first version and can still change through an
RFC ({{changing-this-specification}}).

1. **No Channel field in the header.** One connection carries one Channel, so the
   service already knows the Channel without it. When sealing arrives, the Channel
   is bound into the associated data, which gives the same protection without
   spending header bytes on every Frame.
2. **Joining is in the URL, not a message.** The service has to know the Channel
   before it can hand the connection to the right per-Channel state, so the
   Channel must be in the URL anyway. Putting the rest there too means the
   connection is usable as soon as it opens, one round trip sooner.
3. **A `spurt` field.** Added so receivers can tell Turns apart, and because the
   planned sealing nonce is (sender, spurt, Frame).
4. **The service assigns sender ids,** until sealing fixes them to a Radio's
   key.
5. **Beyond the core turn-taking messages:** `joined`, `member`, the `reason` on
   `end`, `ping` and `pong`, `transcript`, `transcripts` and `private`.
6. **The version is in the subprotocol.** The handshake says "this is Overline"
   and which version, so the service can refuse a version it cannot serve before
   the connection takes a Member slot, and several versions can be offered side
   by side. One name, `overline`, with the version only in `joined` and the
   Frame, would leave the service learning the version too late. An unknown
   version gets HTTP 400 rather than 426, which asks for a different protocol
   rather than a different version.
7. **Opus at 16 kHz, 20 ms, 24 kbit/s CBR.** Wideband is enough for speech at this
   bitrate and matches capture, Pre-roll and transcription, all at 16 kHz.
   20 ms Frames keep `seq` at one per 20 ms and the header overhead at 8 bytes in
   68. Constant bitrate does not leak the shape of speech
   ({{security-considerations}}).
8. **No in-band FEC.** In-band FEC puts a low-bitrate copy of Frame N inside Frame
   N+1. Overline runs over one WebSocket on TCP, which delivers in order or not at
   all, so whenever N+1 arrives, N has already arrived, and the copy is never
   used. If Overline ever runs over a lossy transport, a later RFC can turn it
   on; decoders that ignore FEC still play such packets.
9. **No DTX.** The service ends a Turn after 1.5 seconds without a Frame. With DTX
   an encoder may skip Frames in pauses, leaving `seq` gaps that look like loss
   and, in a long pause, risking the silence rule.
10. **No codec negotiation.** Every Radio decodes both codecs, so a Talker never
    needs to know what each Member decodes.
11. **Radio keys, pairing, the Channel list and joining by reference.** Ed25519,
    a timestamp and nonce rather than a challenge, polling to learn a Radio was
    added, the `channels` message, the `/ref/<ref>/ws` path, and staying
    `overline.v1`: the reasons and the alternatives are in {{OVERLINE-RFC0003}}
    and {{OVERLINE-RFC0004}}.
12. **Signing in, and pausing Transcripts.** The sign-in URL on the web Radio's
    own host, the `choose` answer, refusing a key paired by code, removing a
    Radio on sign-out, the 429 with `resumes`, the `paused` message, and
    rewording the third Versioning exception rather than moving to
    `overline.v2`: the reasons and the alternatives are in {{OVERLINE-RFC0006}}
    and {{OVERLINE-RFC0007}}.
13. **Waking a Radio.** One `wake` token per Radio for one Channel, a payload
    with only the Channel's reference (to which RFC 0009 adds the event, the
    Turn's id and `quiet`), keeping the last Turn 10 seconds past its `end`, the
    `replay` message with `frames: 0`, and staying `overline.v1`: the reasons
    and the alternatives are in {{OVERLINE-RFC0005}}.
14. **Closed Accounts.** One word, `closed`, for a suspension and a deletion,
    423 on every request in place of the list, checking every `Retry-After`
    rather than a message on reopening, no reason or date on the wire, 403
    after erasure, and staying `overline.v1`: the reasons and the alternatives
    are in {{OVERLINE-RFC0008}}.
15. **Notifications.** Three notify kinds in a family beside `wake`, one token
    of each family per Radio, an explicit `refs`, the `notify` setting with
    `turns` by default, a random Turn id looked up with `/transcripts?turn`
    rather than names or words in the payload, quiet updates decided by the
    service, Web Push only to a list of push services, `elsewhere` with names
    and words on the Radio's own connection and only to a Radio with no notify
    token, and staying `overline.v1`: the reasons and the alternatives are in
    {{OVERLINE-RFC0009}}.
16. **Limits on Frames, text messages, `seq` and the re-take.** A token bucket
    of Frames rather than a byte budget or a rate since `granted`, closing on an
    oversized text message rather than ignoring it, measuring `seq` against the
    Frames forwarded rather than the last `seq`, making a re-taker wait rather
    than denying it or keeping a queue, 500 ms for any end reason, and staying
    `overline.v1`: the reasons and the alternatives are in {{OVERLINE-RFC0010}}.
17. **Notes.** A new `note` message rather than a `transcript` with no `spurt`,
    one list with the Transcripts in order of `at` rather than a store of their
    own, sending on the open connection rather than an HTTP endpoint, no Floor
    and no text to speech, 500 characters on one line, 20 a minute, nothing kept
    on a Private Channel, pushes to `turns` and `words` tokens, and staying
    `overline.v1`: the reasons and the alternatives are in {{OVERLINE-RFC0011}}.
18. **Open mode.** An `open` message and Member state rather than open mode as
    client behaviour only, a field on `floor` or a field on `member`; voice
    detection on the Radio rather than the service; a pressed button
    pre-empting an open Turn rather than a deny or a queue; 30 seconds and 2
    seconds for open Turns; a receipt before going open; no message that can
    open a Radio, now or later; and staying `overline.v1`: the reasons and the
    alternatives are in {{OVERLINE-RFC0012}}.
19. **Taking turns.** One setting for each Channel rather than the Line only
    during open Turns; set by an Owner or Admin in the Portal rather than by a
    Member over the wire; holding the button to stay in the Line rather than a
    tap and a prompt; `line:true` on `floor` rather than queueing every
    `floor`, so an older Radio is never left waiting; open Members never in the
    Line; at most 5; `limit` as milliseconds left rather than an end time or
    Radios counting by themselves; and staying `overline.v1`: the reasons and
    the alternatives are in {{OVERLINE-RFC0013}}. Holding to stay in the Line
    and keeping open Members out of it were changed by item 20.
20. **Tap to line up.** A tap to join and leave the Line rather than a hold;
    open Members in the Line by a tap, never by their voice; `within` on
    `granted` rather than a boolean, so the Radio is told the number; the
    service waiting 5 seconds for a Turn from the Line's first Frame rather than
    the Radio sending `end` when its own window runs out; `silence` for a
    missed turn rather than a new reason; `end` to leave rather than a new
    message; the limit still counted from the grant; and staying `overline.v1`:
    the reasons and the alternatives are in {{OVERLINE-RFC0014}}.

# Implementation Notes
{: removeInRFC="true"}

The reference service runs on Cloudflare Workers with one Durable Object per
Channel, and transcribes with Workers AI Whisper. The reference Radios are an
Android app, a web page, and a shared C core for embedded builds. All live at
<https://github.com/cgbarlow/popsradio>.

Some WebSocket client libraries do not check the subprotocol in the server's
answer (OkHttp and Espressif's `esp_websocket_client` among them). A Radio built
on one checks it itself, or relies on `joined`'s `v` ({{subprotocol}}).

The reference deployment's sign-in provider is Cloudflare Access, with an
application for Radio sign-in of its own, separate from the Portal's. Access
hands the service its `Cf-Access-Jwt-Assertion` header, an RS256 JWT whose `iss`
is the team domain and whose `aud` is that application's audience tag. A
browser Radio gets Access's `CF_Authorization` cookie by visiting a sign-in page
on the site, top level; a phone app runs Access's Managed OAuth in the system's
browser sheet and sends the access token it gets as `Authorization: Bearer`.
When Access is replaced, the Radio sends the new provider's token the same way,
and the endpoint does not change ({{signing-in}}).

The reference service sends APNs pushes with token-based authentication: a
`.p8` key kept as a service secret, never in the repository, and a JWT made
from it reused for up to an hour, as Apple asks. APNs takes HTTP/2 only;
whether a Cloudflare Worker's `fetch` reaches it over HTTP/2 is proved in the
service's own tests before anything depends on it. If it cannot, a small relay
inside the Channel service that speaks HTTP/2 sends the push, and nothing on
the wire changes ({{when-the-service-pushes}}).
